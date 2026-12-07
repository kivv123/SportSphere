import express, { type Request, type Response, type NextFunction } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { runInTransaction, writeAuditLog } from './db';
import {
  clearSessionCookie,
  escapeCsvCell,
  generateToken,
  hashPassword,
  parseCookies,
  setSessionCookie,
  verifyPassword,
} from './security';
import {
  calculateMembershipDiscount,
  canCustomerCancelBooking,
  canEnrolInClass,
  computeUtilisationPct,
  generateDailyHours,
  intervalsOverlap,
  isBookingInPast,
  pad2,
} from '../src/domain/bookingRules';
import {
  calculateCombinedBookingCost,
  calculateLoanFee,
  calculateWindowAvailability,
  computeOutstandingRentalQty,
  computeStockCountAdjustment,
  computeStockWriteOff,
  computeUsableStock,
  determinePostReturnStatus,
  EQUIPMENT_RENTAL_STATUSES,
  validateLoanAgainstRules,
  validateReturnQuantities,
  type EquipmentFeeMode,
  type EquipmentRentalStatus,
} from '../src/domain/equipmentRules';
import type {
  EquipmentMaintenanceRecord,
  EquipmentRental,
  EquipmentRules,
  RentalItem,
  User,
  UserRole,
} from '../src/types';

interface AuthedRequest extends Request {
  user?: Omit<User, 'password_hash'>;
  csrfToken?: string;
  sessionToken?: string;
}

function nowSqlString(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  const hh = pad2(d.getHours());
  const mm = pad2(d.getMinutes());
  const ss = pad2(d.getSeconds());
  return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

function todaySqlDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  return `${y}-${m}-${day}`;
}

function addDaysSqlDate(startDateStr: string, days: number): string {
  const d = new Date(`${startDateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  return todaySqlDate(d);
}

/**
 * Checks if a court has any conflicting non-cancelled booking or scheduled class
 * overlapping [startTime, endTime). Back-to-back intervals do not overlap.
 */
function findCourtClash(
  db: DatabaseSync,
  courtId: number,
  startTime: string,
  endTime: string,
  excludeBookingId?: number,
  excludeClassId?: number
): string | null {
  const bookings = db
    .prepare(
      `SELECT id, start_time, end_time FROM bookings
       WHERE court_id = ? AND status NOT IN ('cancelled', 'no_show')
       AND start_time < ? AND end_time > ?`
    )
    .all(courtId, endTime, startTime) as Array<{ id: number; start_time: string; end_time: string }>;

  for (const b of bookings) {
    if (excludeBookingId && b.id === excludeBookingId) continue;
    if (intervalsOverlap(startTime, endTime, b.start_time, b.end_time)) {
      return `Court is already booked from ${b.start_time.slice(11, 16)} to ${b.end_time.slice(11, 16)}.`;
    }
  }

  const classes = db
    .prepare(
      `SELECT id, title, start_time, end_time FROM classes
       WHERE court_id = ? AND status = 'scheduled'
       AND start_time < ? AND end_time > ?`
    )
    .all(courtId, endTime, startTime) as Array<{
    id: number;
    title: string;
    start_time: string;
    end_time: string;
  }>;

  for (const c of classes) {
    if (excludeClassId && c.id === excludeClassId) continue;
    if (intervalsOverlap(startTime, endTime, c.start_time, c.end_time)) {
      return `Court is reserved for class "${c.title}" (${c.start_time.slice(11, 16)}–${c.end_time.slice(11, 16)}).`;
    }
  }

  return null;
}

/**
 * Look up the customer's active membership valid on referenceDate.
 */
function getActiveMembershipForUser(db: DatabaseSync, userId: number, refDate: string) {
  return db
    .prepare(
      `SELECT m.*, mp.name as plan_name, mp.discount_pct
       FROM memberships m
       JOIN membership_plans mp ON mp.id = m.plan_id
       WHERE m.user_id = ? AND m.status = 'active' AND m.start_date <= ? AND m.expiry_date >= ?
       ORDER BY mp.discount_pct DESC, m.expiry_date DESC
       LIMIT 1`
    )
    .get(userId, refDate, refDate) as
    | {
        id: number;
        user_id: number;
        plan_id: number;
        plan_name: string;
        discount_pct: number;
        start_date: string;
        expiry_date: string;
        status: 'active' | 'expired' | 'cancelled';
      }
    | undefined;
}

/**
 * Auto-transition Issued or Partially Returned equipment rentals past end_time to 'Overdue'.
 */
function syncEquipmentAndOverdue(db: DatabaseSync): void {
  const nowStr = nowSqlString();
  db.prepare(
    `UPDATE equipment_rentals
     SET status = 'Overdue'
     WHERE status IN ('Issued', 'Partially Returned') AND end_time < ?`
  ).run(nowStr);
}

function getEquipmentRules(db: DatabaseSync): EquipmentRules {
  const row = db
    .prepare(
      `SELECT er.*, u.full_name as updated_by_name
       FROM equipment_rules er
       LEFT JOIN users u ON u.id = er.updated_by
       WHERE er.id = 1`
    )
    .get() as EquipmentRules | undefined;
  if (row) return row;
  return {
    id: 1,
    fee_mode: 'per_hour',
    fee_amount: 2000,
    max_loan_hours: 4,
    max_items_per_customer: 5,
    updated_by: null,
    updated_by_name: 'System Default',
    updated_at: nowSqlString(),
  };
}

function getCustomerActiveLoanUnits(
  db: DatabaseSync,
  userId: number | null,
  customerName: string,
  customerPhone: string
): number {
  let rows: Array<{ qty: number; returned_qty: number; damaged_qty: number; missing_qty: number }> = [];
  if (userId !== null) {
    rows = db
      .prepare(
        `SELECT ri.qty, ri.returned_qty, ri.damaged_qty, ri.missing_qty
         FROM rental_items ri
         JOIN equipment_rentals r ON r.id = ri.rental_id
         WHERE r.user_id = ? AND r.status IN ('Issued', 'Partially Returned', 'Overdue')`
      )
      .all(userId) as typeof rows;
  } else {
    const cleanPhone = customerPhone.trim();
    const cleanName = customerName.trim().toLowerCase();
    if (cleanPhone.length >= 5) {
      rows = db
        .prepare(
          `SELECT ri.qty, ri.returned_qty, ri.damaged_qty, ri.missing_qty
           FROM rental_items ri
           JOIN equipment_rentals r ON r.id = ri.rental_id
           WHERE r.user_id IS NULL AND r.customer_phone = ? AND r.status IN ('Issued', 'Partially Returned', 'Overdue')`
        )
        .all(cleanPhone) as typeof rows;
    } else if (cleanName.length >= 2) {
      rows = db
        .prepare(
          `SELECT ri.qty, ri.returned_qty, ri.damaged_qty, ri.missing_qty
           FROM rental_items ri
           JOIN equipment_rentals r ON r.id = ri.rental_id
           WHERE r.user_id IS NULL AND LOWER(r.customer_name) = ? AND r.status IN ('Issued', 'Partially Returned', 'Overdue')`
        )
        .all(cleanName) as typeof rows;
    }
  }
  return rows.reduce((sum, r) => sum + computeOutstandingRentalQty(r), 0);
}

interface EquipmentDbRow {
  id: number;
  category_id: number | null;
  name: string;
  category: string;
  sport_type: 'badminton' | 'futsal' | 'basketball' | 'tennis' | 'padel' | 'general';
  total_qty: number;
  available_qty: number;
  damaged_qty: number;
  maintenance_qty: number;
  missing_qty: number;
  hourly_price: number;
  item_condition: 'excellent' | 'good' | 'fair' | 'damaged';
  notes: string;
  image_url: string;
  is_active: number;
  created_at?: string;
}

function getEquipmentAllocations(
  db: DatabaseSync,
  equipmentId: number,
  excludeRentalId?: number
) {
  const sql = excludeRentalId
    ? `SELECT r.status, r.start_time, r.end_time, ri.qty, ri.returned_qty, ri.damaged_qty, ri.missing_qty
       FROM rental_items ri
       JOIN equipment_rentals r ON r.id = ri.rental_id
       WHERE ri.equipment_id = ? AND r.id <> ? AND r.status NOT IN ('Returned', 'Lost', 'Cancelled')`
    : `SELECT r.status, r.start_time, r.end_time, ri.qty, ri.returned_qty, ri.damaged_qty, ri.missing_qty
       FROM rental_items ri
       JOIN equipment_rentals r ON r.id = ri.rental_id
       WHERE ri.equipment_id = ? AND r.status NOT IN ('Returned', 'Lost', 'Cancelled')`;
  const rows = excludeRentalId
    ? db.prepare(sql).all(equipmentId, excludeRentalId)
    : db.prepare(sql).all(equipmentId);

  return rows as Array<{
    status: EquipmentRentalStatus;
    start_time: string;
    end_time: string;
    qty: number;
    returned_qty: number;
    damaged_qty: number;
    missing_qty: number;
  }>;
}

/**
 * Recompute physical reception-desk available_qty for an equipment item:
 * usableStock minus unreturned units currently in Issued, Partially Returned, or Overdue rentals.
 * Future 'Requested' bookings never reduce current physical shelf stock.
 */
function recomputeEquipmentAvailableQty(db: DatabaseSync, equipmentId: number): number {
  const eq = db.prepare('SELECT * FROM equipment WHERE id = ?').get(equipmentId) as
    | EquipmentDbRow
    | undefined;
  if (!eq) return 0;

  const usable = computeUsableStock(eq);
  const activeRows = db
    .prepare(
      `SELECT ri.qty, ri.returned_qty, ri.damaged_qty, ri.missing_qty
       FROM rental_items ri
       JOIN equipment_rentals r ON r.id = ri.rental_id
       WHERE ri.equipment_id = ? AND r.status IN ('Issued', 'Partially Returned', 'Overdue')`
    )
    .all(equipmentId) as Array<{
    qty: number;
    returned_qty: number;
    damaged_qty: number;
    missing_qty: number;
  }>;

  const issuedOutstanding = activeRows.reduce(
    (sum, row) => sum + computeOutstandingRentalQty(row),
    0
  );
  const nextAvail = Math.max(0, usable - issuedOutstanding);
  db.prepare('UPDATE equipment SET available_qty = ? WHERE id = ?').run(nextAvail, equipmentId);
  return nextAvail;
}

function enrichEquipmentRow(
  db: DatabaseSync,
  eq: EquipmentDbRow,
  startTime?: string,
  endTime?: string
) {
  const allocations = getEquipmentAllocations(db, eq.id);
  const usableQty = computeUsableStock(eq);
  let requestedQty = 0;
  let issuedQty = 0;
  let overdueQty = 0;

  for (const a of allocations) {
    const out = computeOutstandingRentalQty(a);
    if (out <= 0) continue;
    if (a.status === 'Requested') requestedQty += out;
    else if (a.status === 'Overdue') overdueQty += out;
    else if (a.status === 'Issued' || a.status === 'Partially Returned') issuedQty += out;
  }

  const physicalAvail = Math.max(0, usableQty - issuedQty - overdueQty);
  const windowAvail =
    startTime && endTime
      ? calculateWindowAvailability(eq, allocations, startTime, endTime).availableQty
      : physicalAvail;

  return {
    ...eq,
    available_qty: physicalAvail,
    usable_qty: usableQty,
    requested_qty: requestedQty,
    reserved_qty: requestedQty,
    issued_qty: issuedQty,
    overdue_qty: overdueQty,
    window_available_qty: windowAvail,
  };
}

function hydrateRentals(
  db: DatabaseSync,
  rows: Array<Record<string, unknown>>
): EquipmentRental[] {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => Number(r.id));
  const placeholders = ids.map(() => '?').join(',');
  const itemRows = db
    .prepare(
      `SELECT ri.*, e.name as equipment_name, e.category as equipment_category,
              e.sport_type as equipment_sport_type, e.image_url as equipment_image_url
       FROM rental_items ri
       JOIN equipment e ON e.id = ri.equipment_id
       WHERE ri.rental_id IN (${placeholders})
       ORDER BY ri.id ASC`
    )
    .all(...ids) as unknown as RentalItem[];

  const itemsByRental = new Map<number, RentalItem[]>();
  for (const item of itemRows) {
    const list = itemsByRental.get(item.rental_id) ?? [];
    list.push(item);
    itemsByRental.set(item.rental_id, list);
  }

  return rows.map((r) => ({
    ...(r as unknown as EquipmentRental),
    items: itemsByRental.get(Number(r.id)) ?? [],
  }));
}

function fetchHydratedRentalById(db: DatabaseSync, rentalId: number): EquipmentRental | null {
  const row = db
    .prepare(
      `SELECT r.*,
              COALESCE(NULLIF(r.customer_name, ''), u.full_name, 'Walk-In Guest') as customer_name,
              COALESCE(NULLIF(r.customer_phone, ''), u.phone, '') as customer_phone,
              COALESCE(u.email, '') as customer_email,
              c.name as booking_court_name,
              b.start_time as booking_start_time,
              b.end_time as booking_end_time,
              iu.full_name as issued_by_name
       FROM equipment_rentals r
       LEFT JOIN users u ON u.id = r.user_id
       LEFT JOIN bookings b ON b.id = r.booking_id
       LEFT JOIN courts c ON c.id = b.court_id
       LEFT JOIN users iu ON iu.id = r.issued_by
       WHERE r.id = ?`
    )
    .get(rentalId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return hydrateRentals(db, [row])[0] ?? null;
}

/**
 * Creates an equipment rental + rental_items inside an active DB transaction,
 * enforcing overlap-safe window availability and preserving historical unit_price.
 */
function createRentalWithinTx(
  db: DatabaseSync,
  params: {
    actorId: number;
    actorName: string;
    userId: number | null;
    customerName: string;
    customerPhone: string;
    bookingId: number | null;
    startTime: string;
    endTime: string;
    issueImmediately: boolean;
    paymentStatus: 'paid' | 'unpaid';
    notes: string;
    items: Array<{ equipment_id: number; qty: number }>;
  }
): EquipmentRental {
  syncEquipmentAndOverdue(db);

  const startMs = Date.parse(params.startTime.replace(' ', 'T'));
  const endMs = Date.parse(params.endTime.replace(' ', 'T'));
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    throw { status: 400, message: 'Equipment rental end time must be after start time.' };
  }
  const hours = Math.max(1, Math.round((endMs - startMs) / (1000 * 60 * 60)));

  // Aggregate quantities if duplicate equipment_ids are sent
  const qtyByEquip = new Map<number, number>();
  let totalRequestedUnits = 0;
  for (const raw of params.items) {
    const eqId = Number(raw.equipment_id);
    const qty = Math.round(Number(raw.qty));
    if (!eqId || Number.isNaN(qty) || qty <= 0) {
      throw { status: 400, message: 'Each selected equipment item must have a positive quantity.' };
    }
    qtyByEquip.set(eqId, (qtyByEquip.get(eqId) ?? 0) + qty);
    totalRequestedUnits += qty;
  }
  if (qtyByEquip.size === 0) {
    throw { status: 400, message: 'Select at least one equipment item to rent.' };
  }

  const rules = getEquipmentRules(db);
  const customerActiveUnits = getCustomerActiveLoanUnits(
    db,
    params.userId,
    params.customerName,
    params.customerPhone
  );
  const ruleCheck = validateLoanAgainstRules({
    requestedHours: hours,
    customerActiveUnits,
    requestedQty: totalRequestedUnits,
    rules,
  });
  if (!ruleCheck.valid) {
    throw { status: 400, message: ruleCheck.reason };
  }

  const resolvedLines: Array<{
    equipment_id: number;
    name: string;
    qty: number;
    unit_price: number;
    subtotal: number;
  }> = [];

  for (const [eqId, reqQty] of qtyByEquip.entries()) {
    const eq = db.prepare('SELECT * FROM equipment WHERE id = ?').get(eqId) as
      | EquipmentDbRow
      | undefined;
    if (!eq) {
      throw { status: 404, message: `Equipment item #${eqId} was not found.` };
    }
    if (eq.is_active !== 1) {
      throw { status: 400, message: `${eq.name} is currently retired and unavailable for loan.` };
    }

    const allocations = getEquipmentAllocations(db, eqId);
    const windowCheck = calculateWindowAvailability(eq, allocations, params.startTime, params.endTime);

    if (params.issueImmediately) {
      // Physical stock currently at reception must satisfy immediate issue
      const physicalOut = allocations
        .filter((a) => a.status === 'Issued' || a.status === 'Partially Returned' || a.status === 'Overdue')
        .reduce((sum, a) => sum + computeOutstandingRentalQty(a), 0);
      const physicalAvail = Math.max(0, windowCheck.usableStock - physicalOut);
      if (physicalAvail < reqQty) {
        throw {
          status: 409,
          message: `Only ${physicalAvail} unit(s) of ${eq.name} are in stock at reception to issue right now.`,
        };
      }
    } else if (windowCheck.availableQty < reqQty) {
      throw {
        status: 409,
        message: `Only ${windowCheck.availableQty} unit(s) of ${eq.name} are available during that loan period.`,
      };
    }

    const feeCalc = calculateLoanFee(rules, eq.hourly_price, reqQty, hours);
    resolvedLines.push({
      equipment_id: eqId,
      name: eq.name,
      qty: reqQty,
      unit_price: feeCalc.unitPrice,
      subtotal: feeCalc.subtotal,
    });
  }

  const totalPrice = resolvedLines.reduce((sum, l) => sum + l.subtotal, 0);
  const status: EquipmentRentalStatus = params.issueImmediately ? 'Issued' : 'Requested';
  const payStatus = totalPrice === 0 ? 'paid' : params.paymentStatus;
  const nowStr = nowSqlString();

  const insRental = db
    .prepare(
      `INSERT INTO equipment_rentals (
        user_id, customer_name, customer_phone, booking_id, start_time, end_time,
        hours, total_price, status, payment_status, issued_by, issued_at, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.userId,
      params.customerName,
      params.customerPhone,
      params.bookingId,
      params.startTime,
      params.endTime,
      hours,
      totalPrice,
      status,
      payStatus,
      params.issueImmediately ? params.actorId : null,
      params.issueImmediately ? nowStr : null,
      params.notes
    );

  const rentalId = Number(insRental.lastInsertRowid);
  const insItem = db.prepare(
    `INSERT INTO rental_items (
      rental_id, equipment_id, qty, unit_price, hours, subtotal,
      returned_qty, damaged_qty, missing_qty, return_condition, condition_notes
    ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, '', '')`
  );

  for (const line of resolvedLines) {
    insItem.run(rentalId, line.equipment_id, line.qty, line.unit_price, hours, line.subtotal);
    recomputeEquipmentAvailableQty(db, line.equipment_id);
  }

  const summary = resolvedLines.map((l) => `${l.qty}x ${l.name}`).join(', ');
  writeAuditLog(
    db,
    params.actorId,
    params.actorName,
    params.issueImmediately ? 'EQUIPMENT_ISSUE' : 'EQUIPMENT_REQUEST',
    'equipment_rental',
    rentalId,
    `${status} loan #R${rentalId} (${summary}) for ${params.customerName}${
      params.bookingId ? ` linked to booking #B${params.bookingId}` : ''
    } (${totalPrice} MMK).`
  );

  return fetchHydratedRentalById(db, rentalId)!;
}

/**
 * Build the Express application with all SportSphere API endpoints.
 */
export function createApp(db: DatabaseSync) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // Attach authenticated session if present (via HttpOnly cookie or Bearer header for iframe contexts)
  app.use((req: AuthedRequest, _res: Response, next: NextFunction) => {
    const cookies = parseCookies(req);
    const authHeader = String(req.headers.authorization ?? '');
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const token = cookies.ss_session || bearerToken;
    if (!token) return next();

    const row = db
      .prepare(
        `SELECT s.token, s.csrf_token, s.expires_at,
                u.id, u.full_name, u.email, u.phone, u.role, u.is_active, u.created_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ?`
      )
      .get(token) as
      | (User & { token: string; csrf_token: string; expires_at: string })
      | undefined;

    if (row && row.is_active === 1 && Date.parse(row.expires_at) > Date.now()) {
      req.user = {
        id: row.id,
        full_name: row.full_name,
        email: row.email,
        phone: row.phone,
        role: row.role,
        is_active: row.is_active,
        created_at: row.created_at,
      };
      req.csrfToken = row.csrf_token;
      req.sessionToken = row.token;
    }
    next();
  });

  // Reusable authentication & role-check guards
  function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required. Please log in.' });
      return;
    }
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const sentCsrf = req.headers['x-csrf-token'];
      if (!sentCsrf || sentCsrf !== req.csrfToken) {
        res.status(403).json({ error: 'Invalid or missing CSRF security token.' });
        return;
      }
    }
    next();
  }

  function requireRole(...allowedRoles: UserRole[]) {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (!allowedRoles.includes(req.user.role)) {
        res.status(403).json({ error: 'Access denied. Insufficient role permissions.' });
        return;
      }
      next();
    };
  }

  // ==========================================
  // 1. AUTHENTICATION & PROFILE ROUTES
  // ==========================================

  app.get('/api/auth/me', (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.json({ user: null, csrfToken: null, sessionToken: null, membership: null });
      return;
    }
    const today = todaySqlDate();
    const membership = getActiveMembershipForUser(db, req.user.id, today) ?? null;
    res.json({
      user: req.user,
      csrfToken: req.csrfToken,
      sessionToken: req.sessionToken,
      membership,
    });
  });

  app.post('/api/auth/register', (req: Request, res: Response) => {
    const { full_name, email, phone, password } = req.body ?? {};
    const nameStr = String(full_name ?? '').trim();
    const emailStr = String(email ?? '').trim().toLowerCase();
    const phoneStr = String(phone ?? '').trim();
    const passStr = String(password ?? '');

    if (nameStr.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailStr)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (phoneStr.length < 7) {
      res.status(400).json({ error: 'Please provide a valid Myanmar phone number.' });
      return;
    }
    if (passStr.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(emailStr);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const passHash = hashPassword(passStr);
    const result = db
      .prepare(
        `INSERT INTO users (full_name, email, phone, password_hash, role, is_active)
         VALUES (?, ?, ?, ?, 'customer', 1)`
      )
      .run(nameStr, emailStr, phoneStr, passHash);

    const userId = Number(result.lastInsertRowid);
    const sessionToken = generateToken(32);
    const csrfToken = generateToken(24);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    db.prepare(`INSERT INTO sessions (token, user_id, csrf_token, expires_at) VALUES (?, ?, ?, ?)`).run(
      sessionToken,
      userId,
      csrfToken,
      expiresAt
    );

    writeAuditLog(db, userId, nameStr, 'USER_REGISTER', 'user', userId, `New customer registered (${emailStr}).`);

    setSessionCookie(res, sessionToken, req);
    const user = db
      .prepare('SELECT id, full_name, email, phone, role, is_active, created_at FROM users WHERE id = ?')
      .get(userId);
    res.status(201).json({ user, csrfToken, sessionToken, membership: null });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const { email, password } = req.body ?? {};
    const emailStr = String(email ?? '').trim().toLowerCase();
    const passStr = String(password ?? '');

    if (!emailStr || !passStr) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    // Check rate limiter (5 failed attempts -> 5 minute lock)
    const attempt = db
      .prepare('SELECT failed_count, locked_until FROM login_attempts WHERE email = ?')
      .get(emailStr) as { failed_count: number; locked_until: string | null } | undefined;

    if (attempt?.locked_until) {
      const lockedMs = Date.parse(attempt.locked_until);
      if (lockedMs > Date.now()) {
        const secsLeft = Math.ceil((lockedMs - Date.now()) / 1000);
        res.status(429).json({
          error: `Too many failed login attempts. Account temporarily locked for ${secsLeft} seconds.`,
          retryAfterSeconds: secsLeft,
        });
        return;
      }
    }

    const userRow = db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(emailStr) as (User & { password_hash: string }) | undefined;

    if (!userRow || !verifyPassword(passStr, userRow.password_hash)) {
      const prevCount =
        attempt?.locked_until && Date.parse(attempt.locked_until) <= Date.now()
          ? 0
          : attempt?.failed_count ?? 0;
      const newCount = prevCount + 1;
      const lockedUntil =
        newCount >= 5 ? new Date(Date.now() + 5 * 60 * 1000).toISOString() : null;

      db.prepare(
        `INSERT INTO login_attempts (email, failed_count, locked_until, last_attempt_at)
         VALUES (?, ?, ?, datetime('now'))
         ON CONFLICT(email) DO UPDATE SET
           failed_count = excluded.failed_count,
           locked_until = excluded.locked_until,
           last_attempt_at = datetime('now')`
      ).run(emailStr, newCount, lockedUntil);

      if (lockedUntil) {
        res.status(429).json({
          error: '5 failed login attempts. Login locked for 5 minutes.',
          retryAfterSeconds: 300,
        });
        return;
      }

      res.status(401).json({
        error: `Invalid email or password (${5 - newCount} attempts remaining before 5-min lock).`,
      });
      return;
    }

    if (userRow.is_active !== 1) {
      res.status(403).json({ error: 'This account has been deactivated. Contact reception.' });
      return;
    }

    // Clear failed login attempts and create a fresh session (session regeneration)
    db.prepare('DELETE FROM login_attempts WHERE email = ?').run(emailStr);

    const sessionToken = generateToken(32);
    const csrfToken = generateToken(24);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    db.prepare(`INSERT INTO sessions (token, user_id, csrf_token, expires_at) VALUES (?, ?, ?, ?)`).run(
      sessionToken,
      userRow.id,
      csrfToken,
      expiresAt
    );

    setSessionCookie(res, sessionToken, req);

    const membership = getActiveMembershipForUser(db, userRow.id, todaySqlDate()) ?? null;
    res.json({
      user: {
        id: userRow.id,
        full_name: userRow.full_name,
        email: userRow.email,
        phone: userRow.phone,
        role: userRow.role,
        is_active: userRow.is_active,
        created_at: userRow.created_at,
      },
      csrfToken,
      sessionToken,
      membership,
    });
  });

  app.post('/api/auth/logout', (req: AuthedRequest, res: Response) => {
    if (req.sessionToken) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sessionToken);
    }
    clearSessionCookie(res, req);
    res.json({ ok: true });
  });

  app.patch('/api/profile', requireAuth, (req: AuthedRequest, res: Response) => {
    const userId = req.user!.id;
    const { full_name, phone, current_password, new_password } = req.body ?? {};
    const nameStr = String(full_name ?? req.user!.full_name).trim();
    const phoneStr = String(phone ?? req.user!.phone).trim();

    if (nameStr.length < 2 || phoneStr.length < 7) {
      res.status(400).json({ error: 'Valid full name and phone number are required.' });
      return;
    }

    if (new_password) {
      if (String(new_password).length < 6) {
        res.status(400).json({ error: 'New password must be at least 6 characters.' });
        return;
      }
      const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as {
        password_hash: string;
      };
      if (!current_password || !verifyPassword(String(current_password), row.password_hash)) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }
      db.prepare('UPDATE users SET full_name = ?, phone = ?, password_hash = ? WHERE id = ?').run(
        nameStr,
        phoneStr,
        hashPassword(String(new_password)),
        userId
      );
    } else {
      db.prepare('UPDATE users SET full_name = ?, phone = ? WHERE id = ?').run(
        nameStr,
        phoneStr,
        userId
      );
    }

    const updated = db
      .prepare('SELECT id, full_name, email, phone, role, is_active, created_at FROM users WHERE id = ?')
      .get(userId);
    res.json({ user: updated });
  });

  // ==========================================
  // 2. PUBLIC OVERVIEW & AVAILABILITY GRID
  // ==========================================

  app.get('/api/public/overview', (req: AuthedRequest, res: Response) => {
    const courts = db.prepare('SELECT * FROM courts ORDER BY sport_type, id').all();
    const plans = db.prepare('SELECT * FROM membership_plans WHERE is_active = 1 ORDER BY price ASC').all();
    const userId = req.user?.id ?? -1;

    const classes = db
      .prepare(
        `SELECT c.*, ct.name as court_name,
                (SELECT COUNT(*) FROM class_enrolments ce WHERE ce.class_id = c.id AND ce.status = 'enrolled') as enrolled_count,
                (SELECT COUNT(*) FROM class_enrolments ce WHERE ce.class_id = c.id AND ce.user_id = ? AND ce.status = 'enrolled') as my_enrolled
         FROM classes c
         JOIN courts ct ON ct.id = c.court_id
         WHERE c.status = 'scheduled'
         ORDER BY c.start_time ASC`
      )
      .all(userId)
      .map((c: Record<string, unknown>) => ({
        ...c,
        is_enrolled: Number(c.my_enrolled) > 0,
      }));

    const todayDateStr = todaySqlDate();
    const todayStart = `${todayDateStr} 00:00:00`;
    const todayEnd = `${todayDateStr} 23:59:59`;
    const todayBookings = db
      .prepare(
        `SELECT court_id, start_time, end_time
         FROM bookings
         WHERE status NOT IN ('cancelled', 'no_show')
           AND start_time <= ? AND end_time >= ?`
      )
      .all(todayEnd, todayStart) as Array<{ court_id: number; start_time: string; end_time: string }>;
    const todayClasses = db
      .prepare(
        `SELECT court_id, start_time, end_time
         FROM classes
         WHERE status = 'scheduled'
           AND start_time <= ? AND end_time >= ?`
      )
      .all(todayEnd, todayStart) as Array<{ court_id: number; start_time: string; end_time: string }>;

    const nowForOverview = new Date();
    const freeSlotsTodayBySport: Record<string, number> = {};
    for (const ct of courts as Array<{
      id: number;
      sport_type: string;
      open_time: string;
      close_time: string;
      status: string;
    }>) {
      if (!freeSlotsTodayBySport[ct.sport_type]) {
        freeSlotsTodayBySport[ct.sport_type] = 0;
      }
      if (ct.status !== 'active') continue;
      const hours = generateDailyHours(ct.open_time, ct.close_time);
      const cBookings = todayBookings.filter((b) => b.court_id === ct.id);
      const cClasses = todayClasses.filter((c) => c.court_id === ct.id);
      for (const hr of hours) {
        const slotStart = `${todayDateStr} ${pad2(hr)}:00:00`;
        const slotEnd = `${todayDateStr} ${pad2(hr + 1)}:00:00`;
        if (isBookingInPast(slotStart, nowForOverview)) continue;
        if (cClasses.some((c) => intervalsOverlap(slotStart, slotEnd, c.start_time, c.end_time))) continue;
        if (cBookings.some((b) => intervalsOverlap(slotStart, slotEnd, b.start_time, b.end_time))) continue;
        freeSlotsTodayBySport[ct.sport_type] += 1;
      }
    }

    res.json({
      courts,
      plans,
      classes,
      freeSlotsTodayBySport,
      complexInfo: {
        name: 'SportSphere Yangon',
        address: 'No. 48 Kabar Aye Pagoda Road, Bahan Township, Yangon',
        phone: '+95 9 000 8800',
        hours: 'Daily 06:00 – 22:00',
      },
    });
  });

  app.get('/api/availability', (req: AuthedRequest, res: Response) => {
    const dateStr = String(req.query.date ?? todaySqlDate()).trim();
    const sportFilter = String(req.query.sport ?? 'all').trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      res.status(400).json({ error: 'Invalid date format. Expected YYYY-MM-DD.' });
      return;
    }

    const courts = (
      sportFilter === 'all'
        ? db.prepare('SELECT * FROM courts ORDER BY sport_type, id').all()
        : db.prepare('SELECT * FROM courts WHERE sport_type = ? ORDER BY id').all(sportFilter)
    ) as Array<{
      id: number;
      name: string;
      sport_type: string;
      hourly_price: number;
      open_time: string;
      close_time: string;
      status: string;
      notes: string;
    }>;

    const dayStart = `${dateStr} 00:00:00`;
    const dayEnd = `${dateStr} 23:59:59`;

    const bookings = db
      .prepare(
        `SELECT b.id, b.court_id, b.user_id, b.start_time, b.end_time,
                COALESCE(NULLIF(b.walkin_name, ''), u.full_name, 'Walk-In Guest') as customer_name
         FROM bookings b
         LEFT JOIN users u ON u.id = b.user_id
         WHERE b.status NOT IN ('cancelled', 'no_show')
         AND b.start_time <= ? AND b.end_time >= ?`
      )
      .all(dayEnd, dayStart) as Array<{
      id: number;
      court_id: number;
      user_id: number | null;
      start_time: string;
      end_time: string;
      customer_name: string;
    }>;

    const classes = db
      .prepare(
        `SELECT id, court_id, title, start_time, end_time
         FROM classes
         WHERE status = 'scheduled'
         AND start_time <= ? AND end_time >= ?`
      )
      .all(dayEnd, dayStart) as Array<{
      id: number;
      court_id: number;
      title: string;
      start_time: string;
      end_time: string;
    }>;

    const now = new Date();
    const isStaffOrAdmin = req.user && (req.user.role === 'staff' || req.user.role === 'admin');

    const grid = courts.map((court) => {
      const hours = generateDailyHours(court.open_time, court.close_time);
      const courtBookings = bookings.filter((b) => b.court_id === court.id);
      const courtClasses = classes.filter((c) => c.court_id === court.id);

      const slots = hours.map((hour) => {
        const startTime = `${dateStr} ${pad2(hour)}:00:00`;
        const endTime = `${dateStr} ${pad2(hour + 1)}:00:00`;
        const label = `${pad2(hour)}:00`;

        if (court.status === 'closed') {
          return { hour, label, startTime, endTime, state: 'closed' as const };
        }
        if (court.status === 'maintenance') {
          return { hour, label, startTime, endTime, state: 'maintenance' as const };
        }

        const matchedClass = courtClasses.find((c) =>
          intervalsOverlap(startTime, endTime, c.start_time, c.end_time)
        );
        if (matchedClass) {
          return {
            hour,
            label,
            startTime,
            endTime,
            state: 'class' as const,
            classTitle: matchedClass.title,
          };
        }

        const matchedBooking = courtBookings.find((b) =>
          intervalsOverlap(startTime, endTime, b.start_time, b.end_time)
        );
        if (matchedBooking) {
          const isMine = Boolean(req.user && matchedBooking.user_id !== null && matchedBooking.user_id === req.user.id);
          return {
            hour,
            label,
            startTime,
            endTime,
            state: isMine ? ('mine' as const) : ('booked' as const),
            bookingId: isMine || isStaffOrAdmin ? matchedBooking.id : undefined,
            customerName: isStaffOrAdmin ? matchedBooking.customer_name : undefined,
          };
        }

        if (isBookingInPast(startTime, now)) {
          return { hour, label, startTime, endTime, state: 'past' as const };
        }

        return { hour, label, startTime, endTime, state: 'free' as const };
      });

      return { court, slots };
    });

    res.json({ date: dateStr, grid });
  });

  // ==========================================
  // 3. BOOKINGS (CLASH-SAFE TRANSACTIONS)
  // ==========================================

  app.get('/api/bookings', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const statusFilter = String(req.query.status ?? 'all');
    const dateFilter = String(req.query.date ?? '').trim();
    const searchFilter = String(req.query.search ?? '').trim().toLowerCase();

    let sql = `
      SELECT b.*, c.name as court_name, c.sport_type,
             COALESCE(NULLIF(b.walkin_name, ''), u.full_name, 'Walk-In Guest') as customer_name,
             COALESCE(NULLIF(b.walkin_phone, ''), u.phone, '') as customer_phone,
             bu.full_name as booked_by_name,
             (SELECT r.id FROM equipment_rentals r WHERE r.booking_id = b.id AND r.status <> 'Cancelled' ORDER BY r.id DESC LIMIT 1) as equipment_rental_id,
             (SELECT r.status FROM equipment_rentals r WHERE r.booking_id = b.id AND r.status <> 'Cancelled' ORDER BY r.id DESC LIMIT 1) as equipment_rental_status,
             COALESCE((SELECT r.total_price FROM equipment_rentals r WHERE r.booking_id = b.id AND r.status <> 'Cancelled' ORDER BY r.id DESC LIMIT 1), 0) as equipment_rental_total
      FROM bookings b
      JOIN courts c ON c.id = b.court_id
      LEFT JOIN users u ON u.id = b.user_id
      LEFT JOIN users bu ON bu.id = b.booked_by_user_id
      WHERE 1=1
    `;
    const params: (string | number)[] = [];

    if (user.role === 'customer') {
      sql += ' AND b.user_id = ?';
      params.push(user.id);
    }
    if (statusFilter !== 'all') {
      sql += ' AND b.status = ?';
      params.push(statusFilter);
    }
    if (dateFilter) {
      sql += ' AND substr(b.start_time, 1, 10) = ?';
      params.push(dateFilter);
    }
    if (searchFilter) {
      sql +=
        " AND (LOWER(COALESCE(NULLIF(b.walkin_name, ''), u.full_name, '')) LIKE ? OR LOWER(COALESCE(NULLIF(b.walkin_phone, ''), u.phone, '')) LIKE ? OR LOWER(c.name) LIKE ?)";
      params.push(`%${searchFilter}%`, `%${searchFilter}%`, `%${searchFilter}%`);
    }

    sql += ' ORDER BY b.start_time DESC LIMIT 250';
    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

    const rentalIds = Array.from(
      new Set(
        rows
          .map((r) => (r.equipment_rental_id ? Number(r.equipment_rental_id) : null))
          .filter((id): id is number => id !== null && id > 0)
      )
    );
    const itemsByRental = new Map<
      number,
      Array<{ equipment_id: number; name: string; sport_type: string; category: string; qty: number }>
    >();

    if (rentalIds.length > 0) {
      const ph = rentalIds.map(() => '?').join(',');
      const summaryRows = db
        .prepare(
          `SELECT ri.rental_id, ri.equipment_id, ri.qty, e.name, e.sport_type, e.category
           FROM rental_items ri
           JOIN equipment e ON e.id = ri.equipment_id
           WHERE ri.rental_id IN (${ph})
           ORDER BY ri.id ASC`
        )
        .all(...rentalIds) as Array<{
        rental_id: number;
        equipment_id: number;
        qty: number;
        name: string;
        sport_type: string;
        category: string;
      }>;
      for (const s of summaryRows) {
        const list = itemsByRental.get(s.rental_id) ?? [];
        list.push({
          equipment_id: s.equipment_id,
          name: s.name,
          sport_type: s.sport_type,
          category: s.category,
          qty: s.qty,
        });
        itemsByRental.set(s.rental_id, list);
      }
    }

    const hydrated = rows.map((r) => ({
      ...r,
      equipment_items_summary: r.equipment_rental_id
        ? itemsByRental.get(Number(r.equipment_rental_id)) ?? []
        : [],
    }));
    res.json({ bookings: hydrated });
  });

  app.post('/api/bookings', requireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.user!;
    const {
      court_id,
      customer_id,
      walkin_name,
      walkin_phone,
      start_time,
      end_time,
      booking_source,
      payment_status,
      notes,
      equipment_items,
      issue_equipment_now,
    } = req.body ?? {};

    const courtId = Number(court_id);
    const walkinNameStr = String(walkin_name ?? '').trim();
    const walkinPhoneStr = String(walkin_phone ?? '').trim();
    const isGuestWalkIn =
      actor.role !== 'customer' &&
      !customer_id &&
      (walkinNameStr.length > 0 || walkinPhoneStr.length > 0 || booking_source === 'walk_in' || booking_source === 'phone');
    const targetUserId =
      actor.role === 'customer'
        ? actor.id
        : isGuestWalkIn
          ? null
          : Number(customer_id || actor.id);

    const startTime = String(start_time ?? '').trim();
    const endTime = String(end_time ?? '').trim();
    const source =
      actor.role === 'customer'
        ? 'online'
        : ['online', 'walk_in', 'phone'].includes(String(booking_source))
          ? String(booking_source)
          : 'walk_in';
    const payStatus =
      actor.role === 'customer'
        ? 'unpaid'
        : payment_status === 'paid'
          ? 'paid'
          : 'unpaid';
    const notesStr = String(notes ?? '').trim();
    const requestedEquipItems = Array.isArray(equipment_items)
      ? (equipment_items as Array<{ equipment_id: number; qty: number }>).filter(
          (it) => Number(it?.qty) > 0
        )
      : [];

    if (actor.role === 'customer' && requestedEquipItems.length > 0) {
      res.status(403).json({
        error:
          'Customers cannot rent equipment online. Please add a note to your court booking (e.g. "I need 2 rackets") and reception staff will issue gear in person.',
      });
      return;
    }

    if (!courtId || !startTime || !endTime) {
      res.status(400).json({ error: 'Court, start time, and end time are required.' });
      return;
    }

    if (isGuestWalkIn) {
      if (walkinNameStr.length < 2) {
        res.status(400).json({ error: 'Walk-in customer name is required (at least 2 characters).' });
        return;
      }
      if (walkinPhoneStr.length < 7) {
        res.status(400).json({ error: 'Walk-in customer phone number is required (at least 7 digits).' });
        return;
      }
    }

    const startDate = new Date(startTime.replace(' ', 'T'));
    const endDate = new Date(endTime.replace(' ', 'T'));
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
      res.status(400).json({ error: 'End time must be strictly after start time.' });
      return;
    }
    if (startTime.slice(0, 10) !== endTime.slice(0, 10)) {
      res.status(400).json({ error: 'Bookings must start and end on the same day.' });
      return;
    }
    if (isBookingInPast(startTime, new Date())) {
      res.status(400).json({ error: 'Cannot create a booking in the past.' });
      return;
    }

    try {
      const result = runInTransaction(db, () => {
        const court = db.prepare('SELECT * FROM courts WHERE id = ?').get(courtId) as
          | {
              id: number;
              name: string;
              sport_type: string;
              hourly_price: number;
              open_time: string;
              close_time: string;
              status: string;
            }
          | undefined;

        if (!court) {
          throw { status: 404, message: 'Selected court does not exist.' };
        }
        if (court.status === 'closed') {
          throw { status: 409, message: `${court.name} is currently closed.` };
        }
        if (court.status !== 'active') {
          throw { status: 409, message: `${court.name} is currently under maintenance.` };
        }

        const startHHMM = startTime.slice(11, 16);
        const endHHMM = endTime.slice(11, 16);
        if (startHHMM < court.open_time || endHHMM > court.close_time) {
          throw {
            status: 400,
            message: `${court.name} operates between ${court.open_time} and ${court.close_time}.`,
          };
        }

        let customerDisplayName = walkinNameStr;
        let customerDisplayPhone = walkinPhoneStr;
        if (targetUserId !== null) {
          const customer = db
            .prepare('SELECT id, full_name, phone, is_active FROM users WHERE id = ?')
            .get(targetUserId) as { id: number; full_name: string; phone: string; is_active: number } | undefined;
          if (!customer || customer.is_active !== 1) {
            throw { status: 404, message: 'Customer account not found or inactive.' };
          }
          customerDisplayName = customer.full_name;
          customerDisplayPhone = customer.phone;
        }

        const clashReason = findCourtClash(db, courtId, startTime, endTime);
        if (clashReason) {
          throw { status: 409, message: clashReason };
        }

        const durationHours = (endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60);
        const bookingDate = startTime.slice(0, 10);
        const activeMem =
          targetUserId !== null ? getActiveMembershipForUser(db, targetUserId, bookingDate) : undefined;
        const pricing = calculateMembershipDiscount(
          court.hourly_price,
          durationHours,
          activeMem
            ? {
                status: activeMem.status,
                expiryDate: activeMem.expiry_date,
                discountPct: activeMem.discount_pct,
              }
            : null,
          new Date()
        );

        const ins = db
          .prepare(
            `INSERT INTO bookings (
              resource_type, court_id, user_id, walkin_name, walkin_phone, booked_by_user_id, booking_source,
              start_time, end_time, base_price, discount_pct, total_price,
              status, payment_status, notes
            ) VALUES ('court', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?)`
          )
          .run(
            courtId,
            targetUserId,
            isGuestWalkIn ? walkinNameStr : '',
            isGuestWalkIn ? walkinPhoneStr : '',
            actor.id,
            source,
            startTime,
            endTime,
            pricing.basePrice,
            pricing.discountPct,
            pricing.totalPrice,
            payStatus,
            notesStr
          );

        const bookingId = Number(ins.lastInsertRowid);
        writeAuditLog(
          db,
          actor.id,
          actor.full_name,
          'BOOKING_CREATE',
          'booking',
          bookingId,
          `Booked ${court.name} for ${customerDisplayName} (${startTime}–${endTime.slice(11, 16)}) via ${source}.`
        );

        let rental: EquipmentRental | null = null;
        if (requestedEquipItems.length > 0) {
          for (const reqLine of requestedEquipItems) {
            const eqSportRow = db
              .prepare('SELECT id, name, sport_type FROM equipment WHERE id = ?')
              .get(Number(reqLine.equipment_id)) as
              | { id: number; name: string; sport_type: string }
              | undefined;
            if (eqSportRow && actor.role === 'customer' && eqSportRow.sport_type !== court.sport_type) {
              throw {
                status: 400,
                message: `${eqSportRow.name} is for ${eqSportRow.sport_type} and cannot be attached to a ${court.sport_type} booking.`,
              };
            }
          }
          rental = createRentalWithinTx(db, {
            actorId: actor.id,
            actorName: actor.full_name,
            userId: targetUserId,
            customerName: customerDisplayName,
            customerPhone: customerDisplayPhone,
            bookingId,
            startTime,
            endTime,
            issueImmediately: actor.role !== 'customer' && Boolean(issue_equipment_now),
            paymentStatus: payStatus,
            notes: notesStr || `Linked to ${court.name} booking #B${bookingId}`,
            items: requestedEquipItems,
          });
        }

        const bookingRow = db
          .prepare(
            `SELECT b.*, c.name as court_name, c.sport_type,
                    COALESCE(NULLIF(b.walkin_name, ''), u.full_name, 'Walk-In Guest') as customer_name,
                    COALESCE(NULLIF(b.walkin_phone, ''), u.phone, '') as customer_phone
             FROM bookings b
             JOIN courts c ON c.id = b.court_id
             LEFT JOIN users u ON u.id = b.user_id
             WHERE b.id = ?`
          )
          .get(bookingId) as Record<string, unknown>;

        const costSummary = calculateCombinedBookingCost(
          pricing.totalPrice,
          durationHours,
          rental
            ? rental.items.map((it) => ({ hourly_price: it.unit_price, qty: it.qty }))
            : []
        );

        return {
          booking: {
            ...bookingRow,
            equipment_rental_id: rental?.id ?? null,
            equipment_rental_status: rental?.status ?? null,
            equipment_rental_total: rental?.total_price ?? 0,
            equipment_items_summary: rental
              ? rental.items.map((it) => ({
                  equipment_id: it.equipment_id,
                  name: it.equipment_name ?? 'Equipment',
                  sport_type: it.equipment_sport_type ?? court.sport_type,
                  category: it.equipment_category ?? 'General',
                  qty: it.qty,
                }))
              : [],
          },
          rental,
          combined_total: costSummary.grandTotal,
        };
      });

      res.status(201).json(result);
    } catch (err: unknown) {
      const appErr = err as { status?: number; message?: string };
      if (appErr?.status && appErr?.message) {
        res.status(appErr.status).json({ error: appErr.message });
        return;
      }
      res.status(500).json({ error: 'Unable to complete booking transaction.' });
    }
  });

  app.patch('/api/bookings/:id/cancel', requireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.user!;
    const bookingId = Number(req.params.id);
    const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId) as
      | { id: number; user_id: number; start_time: string; status: string }
      | undefined;

    if (!booking) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }

    if (actor.role === 'customer') {
      if (booking.user_id !== actor.id) {
        res.status(403).json({ error: 'You cannot cancel another customer’s booking.' });
        return;
      }
      const check = canCustomerCancelBooking(booking.start_time, new Date(), 2);
      if (!check.allowed) {
        res.status(400).json({ error: check.reason });
        return;
      }
    }

    if (booking.status === 'cancelled') {
      res.status(400).json({ error: 'Booking is already cancelled.' });
      return;
    }

    runInTransaction(db, () => {
      db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(bookingId);
      db.prepare(
        "UPDATE equipment_rentals SET status = 'Cancelled' WHERE booking_id = ? AND status = 'Requested'"
      ).run(bookingId);
      writeAuditLog(
        db,
        actor.id,
        actor.full_name,
        'BOOKING_CANCEL',
        'booking',
        bookingId,
        `Cancelled booking #${bookingId} and any linked Requested equipment rentals.`
      );
    });

    res.json({ ok: true });
  });

  app.patch(
    '/api/bookings/:id/status',
    requireAuth,
    requireRole('staff', 'admin'),
    (req: AuthedRequest, res: Response) => {
      const actor = req.user!;
      const bookingId = Number(req.params.id);
      const { status, payment_status } = req.body ?? {};

      const existing = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId) as
        | { id: number; status: string; payment_status: string }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Booking not found.' });
        return;
      }

      const validStatuses = ['pending', 'confirmed', 'cancelled', 'completed', 'no_show'];
      const nextStatus = status && validStatuses.includes(status) ? status : existing.status;
      const nextPay =
        payment_status === 'paid' || payment_status === 'unpaid'
          ? payment_status
          : existing.payment_status;

      runInTransaction(db, () => {
        db.prepare('UPDATE bookings SET status = ?, payment_status = ? WHERE id = ?').run(
          nextStatus,
          nextPay,
          bookingId
        );

        let releasedRentals = 0;
        if (nextStatus === 'no_show' || nextStatus === 'cancelled') {
          const relRes = db
            .prepare(
              "UPDATE equipment_rentals SET status = 'Cancelled' WHERE booking_id = ? AND status = 'Requested'"
            )
            .run(bookingId);
          releasedRentals = Number(relRes.changes ?? 0);
        }

        writeAuditLog(
          db,
          actor.id,
          actor.full_name,
          'BOOKING_STATUS_UPDATE',
          'booking',
          bookingId,
          `Updated booking #${bookingId} to status=${nextStatus}, payment=${nextPay}${
            releasedRentals > 0 ? ` (released ${releasedRentals} requested equipment rental)` : ''
          }.`
        );
      });

      res.json({ ok: true });
    }
  );

  app.patch(
    '/api/bookings/:id/reschedule',
    requireAuth,
    requireRole('staff', 'admin'),
    (req: AuthedRequest, res: Response) => {
      const actor = req.user!;
      const bookingId = Number(req.params.id);
      const { start_time, end_time, court_id, equipment_resolution, reduced_items } = req.body ?? {};

      const startTime = String(start_time ?? '').trim();
      const endTime = String(end_time ?? '').trim();
      if (!startTime || !endTime) {
        res.status(400).json({ error: 'New start and end times are required.' });
        return;
      }
      if (isBookingInPast(startTime, new Date())) {
        res.status(400).json({ error: 'Cannot reschedule a booking into the past.' });
        return;
      }

      const startMs = Date.parse(startTime.replace(' ', 'T'));
      const endMs = Date.parse(endTime.replace(' ', 'T'));
      if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
        res.status(400).json({ error: 'End time must be after start time.' });
        return;
      }
      const nextHours = Math.max(1, Math.round((endMs - startMs) / (1000 * 60 * 60)));

      try {
        const result = runInTransaction(db, () => {
          const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId) as
            | { id: number; court_id: number; status: string }
            | undefined;
          if (!booking) throw { status: 404, message: 'Booking not found.' };

          const targetCourtId = court_id ? Number(court_id) : booking.court_id;
          const court = db.prepare('SELECT * FROM courts WHERE id = ?').get(targetCourtId) as
            | { id: number; name: string; status: string; open_time: string; close_time: string }
            | undefined;
          if (!court || court.status !== 'active') {
            throw {
              status: 409,
              message: court?.status === 'closed' ? `${court.name} is currently closed.` : 'Target court is unavailable or under maintenance.',
            };
          }

          const clash = findCourtClash(db, targetCourtId, startTime, endTime, bookingId);
          if (clash) throw { status: 409, message: clash };

          let equipmentAction: 'none' | 'shifted' | 'reduced' | 'removed' = 'none';
          const linkedRental = db
            .prepare(
              `SELECT * FROM equipment_rentals
               WHERE booking_id = ? AND status IN ('Requested', 'Issued', 'Partially Returned', 'Overdue')
               ORDER BY id DESC LIMIT 1`
            )
            .get(bookingId) as { id: number; status: EquipmentRentalStatus } | undefined;

          if (linkedRental) {
            const rentalItems = db
              .prepare(
                `SELECT ri.*, e.name as equipment_name, e.total_qty, e.damaged_qty, e.maintenance_qty, e.missing_qty, e.is_active
                 FROM rental_items ri
                 JOIN equipment e ON e.id = ri.equipment_id
                 WHERE ri.rental_id = ?`
              )
              .all(linkedRental.id) as Array<{
              id: number;
              equipment_id: number;
              qty: number;
              unit_price: number;
              equipment_name: string;
              total_qty: number;
              damaged_qty: number;
              maintenance_qty: number;
              missing_qty: number;
              is_active: number;
            }>;

            const conflicts: Array<{
              rental_item_id: number;
              equipment_id: number;
              equipment_name: string;
              requested_qty: number;
              available_qty: number;
            }> = [];

            const availByItemId = new Map<number, number>();
            for (const it of rentalItems) {
              const allocs = getEquipmentAllocations(db, it.equipment_id, linkedRental.id);
              const winAvail = calculateWindowAvailability(
                {
                  total_qty: it.total_qty,
                  damaged_qty: it.damaged_qty,
                  maintenance_qty: it.maintenance_qty,
                  missing_qty: it.missing_qty,
                  is_active: it.is_active,
                },
                allocs,
                startTime,
                endTime
              ).availableQty;
              availByItemId.set(it.id, winAvail);
              if (winAvail < it.qty) {
                conflicts.push({
                  rental_item_id: it.id,
                  equipment_id: it.equipment_id,
                  equipment_name: it.equipment_name,
                  requested_qty: it.qty,
                  available_qty: winAvail,
                });
              }
            }

            if (conflicts.length > 0 && equipment_resolution !== 'reduce' && equipment_resolution !== 'remove') {
              throw {
                status: 409,
                code: 'EQUIPMENT_INSUFFICIENT_FOR_RESCHEDULE',
                message: 'Not enough equipment free at the rescheduled time. Reduce or remove the equipment request to proceed.',
                conflicts,
              };
            }

            if (equipment_resolution === 'remove') {
              db.prepare("UPDATE equipment_rentals SET status = 'Cancelled' WHERE id = ?").run(linkedRental.id);
              for (const it of rentalItems) recomputeEquipmentAvailableQty(db, it.equipment_id);
              equipmentAction = 'removed';
            } else {
              const overrides = new Map<number, number>();
              if (Array.isArray(reduced_items)) {
                for (const ov of reduced_items as Array<{ rental_item_id: number; qty: number }>) {
                  overrides.set(Number(ov.rental_item_id), Math.max(0, Math.round(Number(ov.qty))));
                }
              }

              let keptTotal = 0;
              let keptCount = 0;
              for (const it of rentalItems) {
                const maxAvail = availByItemId.get(it.id) ?? 0;
                const desiredQty = overrides.has(it.id) ? overrides.get(it.id)! : it.qty;
                const nextQty =
                  equipment_resolution === 'reduce' ? Math.min(desiredQty, maxAvail) : it.qty;
                if (nextQty <= 0) {
                  db.prepare('DELETE FROM rental_items WHERE id = ?').run(it.id);
                } else {
                  const nextSub = Math.round(Number(it.unit_price) * nextQty * nextHours);
                  db.prepare('UPDATE rental_items SET qty = ?, hours = ?, subtotal = ? WHERE id = ?').run(
                    nextQty,
                    nextHours,
                    nextSub,
                    it.id
                  );
                  keptTotal += nextSub;
                  keptCount += 1;
                }
              }

              if (keptCount === 0) {
                db.prepare("UPDATE equipment_rentals SET status = 'Cancelled' WHERE id = ?").run(linkedRental.id);
                equipmentAction = 'removed';
              } else {
                db.prepare(
                  'UPDATE equipment_rentals SET start_time = ?, end_time = ?, hours = ?, total_price = ? WHERE id = ?'
                ).run(startTime, endTime, nextHours, keptTotal, linkedRental.id);
                equipmentAction = equipment_resolution === 'reduce' ? 'reduced' : 'shifted';
              }
            }
          }

          db.prepare('UPDATE bookings SET court_id = ?, start_time = ?, end_time = ? WHERE id = ?').run(
            targetCourtId,
            startTime,
            endTime,
            bookingId
          );

          writeAuditLog(
            db,
            actor.id,
            actor.full_name,
            'BOOKING_RESCHEDULE',
            'booking',
            bookingId,
            `Rescheduled booking #${bookingId} to ${court.name} (${startTime}–${endTime.slice(11, 16)})${
              equipmentAction !== 'none' ? ` [equipment: ${equipmentAction}]` : ''
            }.`
          );

          return { ok: true, equipment_action: equipmentAction };
        });

        res.json(result);
      } catch (err: unknown) {
        const appErr = err as {
          status?: number;
          message?: string;
          code?: string;
          conflicts?: unknown[];
        };
        if (appErr?.status && appErr?.message) {
          res.status(appErr.status).json({
            error: appErr.message,
            ...(appErr.code ? { code: appErr.code } : {}),
            ...(appErr.conflicts ? { conflicts: appErr.conflicts } : {}),
          });
          return;
        }
        res.status(500).json({ error: 'Unable to reschedule booking.' });
      }
    }
  );

  // ==========================================
  // 4. MEMBERSHIPS & PLANS
  // ==========================================

  app.get('/api/membership-plans', (_req: Request, res: Response) => {
    const plans = db.prepare('SELECT * FROM membership_plans ORDER BY price ASC').all();
    res.json({ plans });
  });

  app.post(
    '/api/membership-plans',
    requireAuth,
    requireRole('admin'),
    (req: AuthedRequest, res: Response) => {
      const { name, duration_days, price, discount_pct, description } = req.body ?? {};
      const nameStr = String(name ?? '').trim();
      const dur = Number(duration_days);
      const pr = Number(price);
      const disc = Number(discount_pct);
      if (!nameStr || dur <= 0 || pr < 0 || disc < 0 || disc > 100) {
        res.status(400).json({ error: 'Invalid membership plan values.' });
        return;
      }
      const ins = db
        .prepare(
          `INSERT INTO membership_plans (name, duration_days, price, discount_pct, description, is_active)
           VALUES (?, ?, ?, ?, ?, 1)`
        )
        .run(nameStr, dur, pr, disc, String(description ?? '').trim());
      writeAuditLog(
        db,
        req.user!.id,
        req.user!.full_name,
        'PLAN_CREATE',
        'membership_plan',
        Number(ins.lastInsertRowid),
        `Created membership plan "${nameStr}" (${disc}% discount).`
      );
      res.status(201).json({ id: Number(ins.lastInsertRowid) });
    }
  );

  app.patch(
    '/api/membership-plans/:id',
    requireAuth,
    requireRole('admin'),
    (req: AuthedRequest, res: Response) => {
      const id = Number(req.params.id);
      const { name, duration_days, price, discount_pct, description, is_active } = req.body ?? {};
      const existing = db.prepare('SELECT * FROM membership_plans WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Membership plan not found.' });
        return;
      }
      db.prepare(
        `UPDATE membership_plans
         SET name = ?, duration_days = ?, price = ?, discount_pct = ?, description = ?, is_active = ?
         WHERE id = ?`
      ).run(
        String(name ?? existing.name).trim(),
        Number(duration_days ?? existing.duration_days),
        Number(price ?? existing.price),
        Number(discount_pct ?? existing.discount_pct),
        String(description ?? existing.description).trim(),
        is_active !== undefined ? (is_active ? 1 : 0) : Number(existing.is_active),
        id
      );
      writeAuditLog(
        db,
        req.user!.id,
        req.user!.full_name,
        'PLAN_UPDATE',
        'membership_plan',
        id,
        `Updated membership plan #${id}.`
      );
      res.json({ ok: true });
    }
  );

  app.get(
    '/api/memberships',
    requireAuth,
    requireRole('staff', 'admin'),
    (_req: Request, res: Response) => {
      const today = todaySqlDate();
      // Auto-sync expired status for display accuracy
      db.prepare(
        "UPDATE memberships SET status = 'expired' WHERE status = 'active' AND expiry_date < ?"
      ).run(today);

      const memberships = db
        .prepare(
          `SELECT m.*, u.full_name as customer_name, u.email as customer_email, u.phone as customer_phone,
                  mp.name as plan_name, mp.discount_pct
           FROM memberships m
           JOIN users u ON u.id = m.user_id
           JOIN membership_plans mp ON mp.id = m.plan_id
           ORDER BY m.expiry_date ASC`
        )
        .all();
      res.json({ memberships });
    }
  );

  app.get(
    '/api/memberships/expiring',
    requireAuth,
    requireRole('staff', 'admin'),
    (_req: Request, res: Response) => {
      const today = todaySqlDate();
      const limitDate = addDaysSqlDate(today, 14);
      const expiring = db
        .prepare(
          `SELECT m.*, u.full_name as customer_name, u.email as customer_email, u.phone as customer_phone,
                  mp.name as plan_name, mp.discount_pct
           FROM memberships m
           JOIN users u ON u.id = m.user_id
           JOIN membership_plans mp ON mp.id = m.plan_id
           WHERE m.status = 'active' AND m.expiry_date >= ? AND m.expiry_date <= ?
           ORDER BY m.expiry_date ASC`
        )
        .all(today, limitDate);
      res.json({ expiring });
    }
  );

  app.post(
    '/api/memberships/assign',
    requireAuth,
    requireRole('staff', 'admin'),
    (req: AuthedRequest, res: Response) => {
      const actor = req.user!;
      const { user_id, plan_id, start_date } = req.body ?? {};
      const userId = Number(user_id);
      const planId = Number(plan_id);
      const startStr = String(start_date || todaySqlDate()).trim();

      if (!/^\d{4}-\d{2}-\d{2}$/.test(startStr)) {
        res.status(400).json({ error: 'Invalid start date format (expected YYYY-MM-DD).' });
        return;
      }

      const plan = db
        .prepare('SELECT * FROM membership_plans WHERE id = ? AND is_active = 1')
        .get(planId) as { id: number; name: string; duration_days: number; discount_pct: number } | undefined;
      const customer = db
        .prepare("SELECT id, full_name, role, is_active FROM users WHERE id = ? AND role = 'customer' AND is_active = 1")
        .get(userId) as { id: number; full_name: string; role: string; is_active: number } | undefined;

      if (!plan || !customer) {
        res.status(404).json({ error: 'Active customer account or membership plan not found.' });
        return;
      }

      const expiryStr = addDaysSqlDate(startStr, plan.duration_days);
      const result = runInTransaction(db, () => {
        const previousActive = db
          .prepare(
            `SELECT m.id, mp.name as plan_name
             FROM memberships m
             JOIN membership_plans mp ON mp.id = m.plan_id
             WHERE m.user_id = ? AND m.status = 'active'`
          )
          .all(userId) as Array<{ id: number; plan_name: string }>;

        if (previousActive.length > 0) {
          db.prepare("UPDATE memberships SET status = 'cancelled' WHERE user_id = ? AND status = 'active'").run(
            userId
          );
        }

        const ins = db
          .prepare(
            `INSERT INTO memberships (user_id, plan_id, start_date, expiry_date, status, assigned_by)
             VALUES (?, ?, ?, ?, 'active', ?)`
          )
          .run(userId, planId, startStr, expiryStr, actor.id);

        const membershipId = Number(ins.lastInsertRowid);
        const previousLabel = previousActive.map((p) => p.plan_name).join(', ');
        const auditText = previousLabel
          ? `Upgraded ${customer.full_name} from "${previousLabel}" to "${plan.name}" (${startStr} to ${expiryStr}).`
          : `Assigned "${plan.name}" to ${customer.full_name} (${startStr} to ${expiryStr}).`;

        writeAuditLog(
          db,
          actor.id,
          actor.full_name,
          previousLabel ? 'MEMBERSHIP_UPGRADE' : 'MEMBERSHIP_ASSIGN',
          'membership',
          membershipId,
          auditText
        );

        return {
          id: membershipId,
          expiry_date: expiryStr,
          upgraded_from: previousLabel || null,
        };
      });

      res.status(201).json(result);
    }
  );

  // ==========================================
  // 5. EQUIPMENT CATEGORIES, INVENTORY, RENTALS & MAINTENANCE
  // ==========================================

  app.get('/api/equipment/categories', (req: AuthedRequest, res: Response) => {
    const includeInactive =
      req.user?.role === 'admin' && req.query.include_inactive === '1';
    const categories = db
      .prepare(
        includeInactive
          ? 'SELECT * FROM equipment_categories ORDER BY name ASC'
          : 'SELECT * FROM equipment_categories WHERE is_active = 1 ORDER BY name ASC'
      )
      .all();
    res.json({ categories });
  });

  app.post(
    '/api/equipment/categories',
    requireAuth,
    requireRole('admin'),
    (req: AuthedRequest, res: Response) => {
      const { name, description } = req.body ?? {};
      const nameStr = String(name ?? '').trim();
      const descStr = String(description ?? '').trim();
      if (nameStr.length < 2) {
        res.status(400).json({ error: 'Category name must be at least 2 characters.' });
        return;
      }
      const dup = db
        .prepare('SELECT id FROM equipment_categories WHERE LOWER(name) = LOWER(?)')
        .get(nameStr);
      if (dup) {
        res.status(409).json({ error: `Category "${nameStr}" already exists.` });
        return;
      }
      const ins = db
        .prepare(
          'INSERT INTO equipment_categories (name, description, is_active) VALUES (?, ?, 1)'
        )
        .run(nameStr, descStr);
      const id = Number(ins.lastInsertRowid);
      writeAuditLog(
        db,
        req.user!.id,
        req.user!.full_name,
        'EQUIPMENT_CATEGORY_CREATE',
        'equipment_category',
        id,
        `Created equipment category "${nameStr}".`
      );
      res.status(201).json({ id });
    }
  );

  app.patch(
    '/api/equipment/categories/:id',
    requireAuth,
    requireRole('admin'),
    (req: AuthedRequest, res: Response) => {
      const id = Number(req.params.id);
      const existing = db
        .prepare('SELECT * FROM equipment_categories WHERE id = ?')
        .get(id) as
        | { id: number; name: string; description: string; is_active: number }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Equipment category not found.' });
        return;
      }

      const nextName = String(req.body?.name ?? existing.name).trim();
      const nextDesc = String(req.body?.description ?? existing.description).trim();
      const nextActive =
        req.body?.is_active !== undefined
          ? req.body.is_active
            ? 1
            : 0
          : existing.is_active;

      if (nextName.length < 2) {
        res.status(400).json({ error: 'Category name must be at least 2 characters.' });
        return;
      }

      runInTransaction(db, () => {
        db.prepare(
          'UPDATE equipment_categories SET name = ?, description = ?, is_active = ? WHERE id = ?'
        ).run(nextName, nextDesc, nextActive, id);
        if (nextName !== existing.name) {
          db.prepare('UPDATE equipment SET category = ? WHERE category_id = ?').run(
            nextName,
            id
          );
        }
        writeAuditLog(
          db,
          req.user!.id,
          req.user!.full_name,
          'EQUIPMENT_CATEGORY_UPDATE',
          'equipment_category',
          id,
          `Updated equipment category #${id} (${nextName}, active=${nextActive}).`
        );
      });
      res.json({ ok: true });
    }
  );

  // Public & Customer-safe Equipment Catalog with live time-window availability
  app.get('/api/equipment/catalog', (req: AuthedRequest, res: Response) => {
    syncEquipmentAndOverdue(db);
    const startTime = String(req.query.start_time ?? '').trim() || undefined;
    const endTime = String(req.query.end_time ?? '').trim() || undefined;
    const sportFilter = String(req.query.sport ?? 'all').trim();
    const catFilter = String(req.query.category_id ?? 'all').trim();
    const search = String(req.query.search ?? '').trim().toLowerCase();

    let sql = 'SELECT * FROM equipment WHERE is_active = 1';
    const params: (string | number)[] = [];
    if (sportFilter !== 'all') {
      if (sportFilter.endsWith('+general')) {
        const mainSport = sportFilter.replace('+general', '');
        sql += " AND sport_type IN (?, 'general')";
        params.push(mainSport);
      } else {
        sql += ' AND sport_type = ?';
        params.push(sportFilter);
      }
    }
    if (catFilter !== 'all' && Number(catFilter) > 0) {
      sql += ' AND category_id = ?';
      params.push(Number(catFilter));
    }
    if (search) {
      sql += ' AND (LOWER(name) LIKE ? OR LOWER(category) LIKE ? OR LOWER(notes) LIKE ?)';
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    sql += ' ORDER BY sport_type, name';

    const rows = db.prepare(sql).all(...params) as unknown as EquipmentDbRow[];
    const equipment = rows.map((row) => enrichEquipmentRow(db, row, startTime, endTime));
    res.json({ equipment });
  });

  app.get('/api/equipment', requireAuth, requireRole('staff', 'admin'), (req: AuthedRequest, res: Response) => {
    syncEquipmentAndOverdue(db);
    const startTime = String(req.query.start_time ?? '').trim() || undefined;
    const endTime = String(req.query.end_time ?? '').trim() || undefined;
    const includeInactive = req.user!.role === 'admin' || req.query.include_inactive === '1';

    const rows = (
      includeInactive
        ? db.prepare('SELECT * FROM equipment ORDER BY is_active DESC, sport_type, name').all()
        : db.prepare('SELECT * FROM equipment WHERE is_active = 1 ORDER BY sport_type, name').all()
    ) as unknown as EquipmentDbRow[];

    const equipment = rows.map((row) => enrichEquipmentRow(db, row, startTime, endTime));
    res.json({ equipment });
  });

  app.post('/api/equipment', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
    const {
      name,
      category_id,
      category,
      sport_type,
      total_qty,
      hourly_price,
      item_condition,
      notes,
      image_url,
    } = req.body ?? {};

    const nameStr = String(name ?? '').trim();
    const qty = Math.round(Number(total_qty));
    const hourlyPrice = Number(hourly_price ?? 0);
    if (!nameStr || Number.isNaN(qty) || qty < 0 || Number.isNaN(hourlyPrice) || hourlyPrice < 0) {
      res.status(400).json({ error: 'Equipment name, valid quantity, and hourly price (MMK) are required.' });
      return;
    }

    const sportTypeStr = ['badminton', 'futsal', 'basketball', 'tennis', 'padel', 'general'].includes(
      String(sport_type)
    )
      ? String(sport_type)
      : 'general';

    let resolvedCategoryId = category_id ? Number(category_id) : null;
    let categoryStr = String(category ?? '').trim();

    if (resolvedCategoryId) {
      const catRow = db
        .prepare('SELECT id, name FROM equipment_categories WHERE id = ?')
        .get(resolvedCategoryId) as { id: number; name: string } | undefined;
      if (catRow) {
        categoryStr = catRow.name;
      } else {
        resolvedCategoryId = null;
      }
    }
    if (!categoryStr) categoryStr = 'General';
    if (!resolvedCategoryId) {
      const byName = db
        .prepare('SELECT id, name FROM equipment_categories WHERE LOWER(name) = LOWER(?)')
        .get(categoryStr) as { id: number; name: string } | undefined;
      if (byName) {
        resolvedCategoryId = byName.id;
        categoryStr = byName.name;
      } else {
        const cIns = db
          .prepare('INSERT INTO equipment_categories (name, description, is_active) VALUES (?, ?, 1)')
          .run(categoryStr, '');
        resolvedCategoryId = Number(cIns.lastInsertRowid);
      }
    }

    const defaultImg =
      sportTypeStr === 'badminton'
        ? '/src/assets/images/eq_badminton_racket_1795064225680.jpg'
        : sportTypeStr === 'futsal'
          ? '/src/assets/images/eq_futsal_ball_1795064226762.jpg'
          : sportTypeStr === 'basketball'
            ? '/src/assets/images/eq_basketball_kit_1795064227931.jpg'
            : sportTypeStr === 'tennis'
              ? '/src/assets/images/eq_tennis_kit_1795064227806.jpg'
              : sportTypeStr === 'padel'
                ? '/src/assets/images/eq_padel_kit_1796033363981.jpg'
                : categoryStr.toLowerCase() === 'training'
                  ? '/src/assets/images/eq_agility_gear_1795064227496.jpg'
                  : '/src/assets/images/eq_scoreboard_aid_1795064228123.jpg';
    const imageUrlStr = String(image_url ?? '').trim() || defaultImg;

    const ins = db
      .prepare(
        `INSERT INTO equipment (
          category_id, name, category, sport_type, total_qty, available_qty,
          damaged_qty, maintenance_qty, missing_qty, hourly_price, item_condition, notes, image_url, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, 1)`
      )
      .run(
        resolvedCategoryId,
        nameStr,
        categoryStr,
        sportTypeStr,
        qty,
        qty,
        hourlyPrice,
        String(item_condition ?? 'good'),
        String(notes ?? '').trim(),
        imageUrlStr
      );

    const newId = Number(ins.lastInsertRowid);
    writeAuditLog(
      db,
      req.user!.id,
      req.user!.full_name,
      'EQUIPMENT_ADD',
      'equipment',
      newId,
      `Added ${qty}x ${nameStr} (${hourlyPrice} MMK/hr) in ${categoryStr}.`
    );
    res.status(201).json({ id: newId });
  });

  app.patch('/api/equipment/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM equipment WHERE id = ?').get(id) as
      | EquipmentDbRow
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Equipment item not found.' });
      return;
    }

    const nextTotal =
      req.body.total_qty !== undefined ? Math.max(0, Math.round(Number(req.body.total_qty))) : existing.total_qty;
    const minTotalRequired =
      existing.damaged_qty + existing.maintenance_qty + existing.missing_qty;
    if (nextTotal < minTotalRequired) {
      res.status(400).json({
        error: `Total quantity cannot be less than ${minTotalRequired} (currently damaged/maintenance/missing units).`,
      });
      return;
    }

    const nextPrice =
      req.body.hourly_price !== undefined ? Math.max(0, Number(req.body.hourly_price)) : existing.hourly_price;
    const nextImg =
      req.body.image_url !== undefined ? String(req.body.image_url).trim() : existing.image_url;
    const nextActive =
      req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;
    const nextSport =
      req.body.sport_type !== undefined &&
      ['badminton', 'futsal', 'basketball', 'tennis', 'padel', 'general'].includes(String(req.body.sport_type))
        ? String(req.body.sport_type)
        : existing.sport_type;

    let nextCategoryId = existing.category_id;
    let nextCategory = existing.category;
    if (req.body.category_id !== undefined && Number(req.body.category_id) > 0) {
      const cRow = db
        .prepare('SELECT id, name FROM equipment_categories WHERE id = ?')
        .get(Number(req.body.category_id)) as { id: number; name: string } | undefined;
      if (cRow) {
        nextCategoryId = cRow.id;
        nextCategory = cRow.name;
      }
    } else if (req.body.category !== undefined && String(req.body.category).trim()) {
      nextCategory = String(req.body.category).trim();
      const cRow = db
        .prepare('SELECT id, name FROM equipment_categories WHERE LOWER(name) = LOWER(?)')
        .get(nextCategory) as { id: number; name: string } | undefined;
      if (cRow) {
        nextCategoryId = cRow.id;
        nextCategory = cRow.name;
      }
    }

    runInTransaction(db, () => {
      db.prepare(
        `UPDATE equipment
         SET category_id = ?, name = ?, category = ?, sport_type = ?, total_qty = ?,
             hourly_price = ?, item_condition = ?, notes = ?, image_url = ?, is_active = ?
         WHERE id = ?`
      ).run(
        nextCategoryId,
        String(req.body.name ?? existing.name).trim(),
        nextCategory,
        nextSport,
        nextTotal,
        nextPrice,
        String(req.body.item_condition ?? existing.item_condition),
        String(req.body.notes ?? existing.notes).trim(),
        nextImg,
        nextActive,
        id
      );

      recomputeEquipmentAvailableQty(db, id);
      writeAuditLog(
        db,
        req.user!.id,
        req.user!.full_name,
        'EQUIPMENT_UPDATE',
        'equipment',
        id,
        `Updated equipment #${id} (total=${nextTotal}, rate=${nextPrice}, active=${nextActive}).`
      );
    });
    res.json({ ok: true });
  });

  // Admin-only Equipment Loan Rules (fee mode, max loan hours, max items per customer)
  app.get('/api/equipment/rules', requireAuth, (_req: AuthedRequest, res: Response) => {
    const rules = getEquipmentRules(db);
    res.json({ rules });
  });

  app.put('/api/equipment/rules', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
    const actor = req.user!;
    const { fee_mode, fee_amount, max_loan_hours, max_items_per_customer } = req.body ?? {};
    const feeMode = String(fee_mode ?? '').trim() as EquipmentFeeMode;
    if (!['free', 'per_item', 'per_hour'].includes(feeMode)) {
      res.status(400).json({ error: 'Fee mode must be free, per_item, or per_hour.' });
      return;
    }
    const feeAmount = Math.max(0, Number(fee_amount ?? 0));
    const maxHours = Math.round(Number(max_loan_hours ?? 4));
    const maxItems = Math.round(Number(max_items_per_customer ?? 5));
    if (Number.isNaN(feeAmount) || feeAmount < 0 || Number.isNaN(maxHours) || maxHours < 1 || maxHours > 72) {
      res.status(400).json({ error: 'Max loan time must be between 1 and 72 hours.' });
      return;
    }
    if (Number.isNaN(maxItems) || maxItems < 1 || maxItems > 50) {
      res.status(400).json({ error: 'Max items per customer must be between 1 and 50.' });
      return;
    }

    const nowStr = nowSqlString();
    db.prepare(
      `INSERT INTO equipment_rules (id, fee_mode, fee_amount, max_loan_hours, max_items_per_customer, updated_by, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         fee_mode = excluded.fee_mode,
         fee_amount = excluded.fee_amount,
         max_loan_hours = excluded.max_loan_hours,
         max_items_per_customer = excluded.max_items_per_customer,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    ).run(feeMode, feeAmount, maxHours, maxItems, actor.id, nowStr);

    writeAuditLog(
      db,
      actor.id,
      actor.full_name,
      'EQUIPMENT_RULES_UPDATE',
      'equipment_rules',
      1,
      `Updated loan rules: fee_mode=${feeMode} (${feeAmount} MMK), max_hours=${maxHours}h, max_items=${maxItems}.`
    );

    res.json({ rules: getEquipmentRules(db) });
  });

  // Admin-only Physical Stock Count Fix & Write-Off Lost/Broken Units
  app.post('/api/equipment/:id/stock-fix', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
    const actor = req.user!;
    const eqId = Number(req.params.id);
    const { action, new_total_qty, damaged_writeoff_qty, missing_writeoff_qty, reason } = req.body ?? {};
    const reasonStr = String(reason ?? '').trim();

    try {
      const result = runInTransaction(db, () => {
        const eq = db.prepare('SELECT * FROM equipment WHERE id = ?').get(eqId) as
          | EquipmentDbRow
          | undefined;
        if (!eq) throw { status: 404, message: 'Equipment item not found.' };

        const activeRows = db
          .prepare(
            `SELECT ri.qty, ri.returned_qty, ri.damaged_qty, ri.missing_qty
             FROM rental_items ri
             JOIN equipment_rentals r ON r.id = ri.rental_id
             WHERE ri.equipment_id = ? AND r.status IN ('Issued', 'Partially Returned', 'Overdue')`
          )
          .all(eqId) as Array<{
          qty: number;
          returned_qty: number;
          damaged_qty: number;
          missing_qty: number;
        }>;
        const issuedOutstanding = activeRows.reduce((s, r) => s + computeOutstandingRentalQty(r), 0);

        if (action === 'write_off') {
          const calc = computeStockWriteOff(
            {
              total_qty: eq.total_qty,
              damaged_qty: eq.damaged_qty,
              missing_qty: eq.missing_qty,
            },
            {
              damagedWriteOff: Number(damaged_writeoff_qty ?? 0),
              missingWriteOff: Number(missing_writeoff_qty ?? 0),
            }
          );
          if (!calc.valid) throw { status: 400, message: calc.reason };

          db.prepare(
            'UPDATE equipment SET total_qty = ?, damaged_qty = ?, missing_qty = ? WHERE id = ?'
          ).run(calc.nextTotalQty, calc.nextDamagedQty, calc.nextMissingQty, eqId);

          const availAfter = recomputeEquipmentAvailableQty(db, eqId);
          writeAuditLog(
            db,
            actor.id,
            actor.full_name,
            'EQUIPMENT_WRITE_OFF',
            'equipment',
            eqId,
            `Wrote off ${calc.writtenOffTotal} unit(s) of ${eq.name} (damaged: ${Number(damaged_writeoff_qty ?? 0)}, lost: ${Number(missing_writeoff_qty ?? 0)}). New total=${calc.nextTotalQty}. ${reasonStr}`
          );
          return { ok: true, total_qty: calc.nextTotalQty, available_qty: availAfter };
        }

        const calc = computeStockCountAdjustment(
          {
            total_qty: eq.total_qty,
            damaged_qty: eq.damaged_qty,
            maintenance_qty: eq.maintenance_qty,
            missing_qty: eq.missing_qty,
            issued_outstanding_qty: issuedOutstanding,
          },
          Number(new_total_qty)
        );
        if (!calc.valid) throw { status: 400, message: calc.reason };

        db.prepare('UPDATE equipment SET total_qty = ? WHERE id = ?').run(calc.nextTotalQty, eqId);
        const availAfter = recomputeEquipmentAvailableQty(db, eqId);
        writeAuditLog(
          db,
          actor.id,
          actor.full_name,
          'EQUIPMENT_STOCK_COUNT_FIX',
          'equipment',
          eqId,
          `Adjusted ${eq.name} total stock from ${eq.total_qty} to ${calc.nextTotalQty} (available=${availAfter})${reasonStr ? `: ${reasonStr}` : '.'}`
        );
        return { ok: true, total_qty: calc.nextTotalQty, available_qty: availAfter };
      });
      res.json(result);
    } catch (err: unknown) {
      const appErr = err as { status?: number; message?: string };
      if (appErr?.status && appErr?.message) {
        res.status(appErr.status).json({ error: appErr.message });
        return;
      }
      res.status(500).json({ error: 'Unable to apply stock fix.' });
    }
  });

  // Admin-only Equipment Delete / Retire
  app.delete('/api/equipment/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
    const actor = req.user!;
    const eqId = Number(req.params.id);
    const eq = db.prepare('SELECT * FROM equipment WHERE id = ?').get(eqId) as
      | EquipmentDbRow
      | undefined;
    if (!eq) {
      res.status(404).json({ error: 'Equipment item not found.' });
      return;
    }

    const activeLoans = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM rental_items ri
           JOIN equipment_rentals r ON r.id = ri.rental_id
           WHERE ri.equipment_id = ? AND r.status IN ('Issued', 'Partially Returned', 'Overdue')`
        )
        .get(eqId) as { cnt: number }
    ).cnt;

    if (activeLoans > 0) {
      res.status(409).json({
        error: `Cannot delete or retire ${eq.name} while ${activeLoans} active loan(s) are still out.`,
      });
      return;
    }

    const historyCnt = (
      db.prepare('SELECT COUNT(*) as cnt FROM rental_items WHERE equipment_id = ?').get(eqId) as {
        cnt: number;
      }
    ).cnt;

    if (historyCnt > 0) {
      db.prepare('UPDATE equipment SET is_active = 0 WHERE id = ?').run(eqId);
      writeAuditLog(
        db,
        actor.id,
        actor.full_name,
        'EQUIPMENT_RETIRE',
        'equipment',
        eqId,
        `Retired ${eq.name} from active catalogue (preserved ${historyCnt} historical loan record(s)).`
      );
      res.json({ ok: true, retired: true });
      return;
    }

    db.prepare('DELETE FROM equipment WHERE id = ?').run(eqId);
    writeAuditLog(
      db,
      actor.id,
      actor.full_name,
      'EQUIPMENT_DELETE',
      'equipment',
      eqId,
      `Deleted unused equipment item "${eq.name}" (#${eqId}).`
    );
    res.json({ ok: true, deleted: true });
  });

  // --- EQUIPMENT RENTALS (CUSTOMER + STAFF + ADMIN) ---

  app.get('/api/rentals', requireAuth, (req: AuthedRequest, res: Response) => {
    syncEquipmentAndOverdue(db);
    const actor = req.user!;
    const statusFilter = String(req.query.status ?? 'all').trim();
    const searchFilter = String(req.query.search ?? '').trim().toLowerCase();
    const bookingLinked = String(req.query.booking_linked ?? 'all').trim();
    const dateFilter = String(req.query.date ?? '').trim();

    let sql = `
      SELECT r.*,
             COALESCE(NULLIF(r.customer_name, ''), u.full_name, 'Walk-In Guest') as customer_name,
             COALESCE(NULLIF(r.customer_phone, ''), u.phone, '') as customer_phone,
             COALESCE(u.email, '') as customer_email,
             c.name as booking_court_name,
             b.start_time as booking_start_time,
             b.end_time as booking_end_time,
             iu.full_name as issued_by_name
      FROM equipment_rentals r
      LEFT JOIN users u ON u.id = r.user_id
      LEFT JOIN bookings b ON b.id = r.booking_id
      LEFT JOIN courts c ON c.id = b.court_id
      LEFT JOIN users iu ON iu.id = r.issued_by
      WHERE 1=1
    `;
    const params: (string | number)[] = [];

    if (actor.role === 'customer') {
      sql += ' AND r.user_id = ?';
      params.push(actor.id);
    }

    if (statusFilter !== 'all' && EQUIPMENT_RENTAL_STATUSES.includes(statusFilter as EquipmentRentalStatus)) {
      sql += ' AND r.status = ?';
      params.push(statusFilter);
    }

    if (bookingLinked === '1' || bookingLinked === 'linked') {
      sql += ' AND r.booking_id IS NOT NULL';
    } else if (bookingLinked === '0' || bookingLinked === 'standalone') {
      sql += ' AND r.booking_id IS NULL';
    }

    if (dateFilter) {
      sql += ' AND substr(r.start_time, 1, 10) = ?';
      params.push(dateFilter);
    }

    if (searchFilter) {
      sql += ` AND (
        LOWER(COALESCE(NULLIF(r.customer_name, ''), u.full_name, '')) LIKE ?
        OR LOWER(COALESCE(NULLIF(r.customer_phone, ''), u.phone, '')) LIKE ?
        OR LOWER(COALESCE(u.email, '')) LIKE ?
        OR LOWER(COALESCE(c.name, '')) LIKE ?
        OR CAST(r.id AS TEXT) = ?
        OR CAST(COALESCE(r.booking_id, 0) AS TEXT) = ?
        OR EXISTS (
          SELECT 1 FROM rental_items ri2
          JOIN equipment e2 ON e2.id = ri2.equipment_id
          WHERE ri2.rental_id = r.id AND LOWER(e2.name) LIKE ?
        )
      )`;
      params.push(
        `%${searchFilter}%`,
        `%${searchFilter}%`,
        `%${searchFilter}%`,
        `%${searchFilter}%`,
        searchFilter.replace(/^#r/i, ''),
        searchFilter.replace(/^#b/i, ''),
        `%${searchFilter}%`
      );
    }

    sql += `
      ORDER BY
        CASE r.status
          WHEN 'Overdue' THEN 0
          WHEN 'Partially Returned' THEN 1
          WHEN 'Issued' THEN 2
          WHEN 'Requested' THEN 3
          WHEN 'Returned' THEN 4
          WHEN 'Lost' THEN 5
          ELSE 6
        END,
        r.start_time DESC,
        r.id DESC
      LIMIT 250
    `;

    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    const rentals = hydrateRentals(db, rows);
    res.json({ rentals });
  });

  app.post('/api/rentals', requireAuth, requireRole('staff', 'admin'), (req: AuthedRequest, res: Response) => {
    const actor = req.user!;
    const {
      user_id,
      customer_name,
      customer_phone,
      booking_id,
      start_time,
      end_time,
      items,
      issue_immediately,
      payment_status,
      notes,
    } = req.body ?? {};

    let startTime = String(start_time ?? '').trim();
    let endTime = String(end_time ?? '').trim();
    const bookingIdNum = booking_id ? Number(booking_id) : null;
    const itemList = Array.isArray(items) ? (items as Array<{ equipment_id: number; qty: number }>) : [];

    if (itemList.length === 0) {
      res.status(400).json({ error: 'Select at least one equipment item to issue.' });
      return;
    }

    try {
      const created = runInTransaction(db, () => {
        let targetUserId: number | null = user_id ? Number(user_id) : null;
        let custName = String(customer_name ?? '').trim();
        let custPhone = String(customer_phone ?? '').trim();

        if (bookingIdNum) {
          const bk = db
            .prepare(
              'SELECT id, user_id, walkin_name, walkin_phone, start_time, end_time, status FROM bookings WHERE id = ?'
            )
            .get(bookingIdNum) as
            | {
                id: number;
                user_id: number | null;
                walkin_name: string;
                walkin_phone: string;
                start_time: string;
                end_time: string;
                status: string;
              }
            | undefined;
          if (!bk) throw { status: 404, message: 'Linked facility booking was not found.' };
          if (bk.status === 'cancelled' || bk.status === 'no_show') {
            throw { status: 400, message: 'Cannot issue equipment to a cancelled or no-show booking.' };
          }
          if (bk.user_id) targetUserId = bk.user_id;
          if (!custName && bk.walkin_name) custName = bk.walkin_name;
          if (!custPhone && bk.walkin_phone) custPhone = bk.walkin_phone;
          // Auto-fill start and due time to booking window when not overridden
          if (!startTime) startTime = bk.start_time;
          if (!endTime) endTime = bk.end_time;
          if (startTime >= endTime) startTime = bk.start_time;
        }

        if (!startTime) startTime = nowSqlString();
        if (!endTime) {
          throw { status: 400, message: 'Due time (end_time) is required.' };
        }

        if (targetUserId !== null) {
          const u = db
            .prepare('SELECT id, full_name, phone, is_active FROM users WHERE id = ?')
            .get(targetUserId) as { id: number; full_name: string; phone: string; is_active: number } | undefined;
          if (!u || u.is_active !== 1) {
            throw { status: 404, message: 'Customer account not found or inactive.' };
          }
          custName = u.full_name;
          custPhone = u.phone;
        } else if (custName.length < 2) {
          throw { status: 400, message: 'Select a customer, booking, or enter walk-in customer name.' };
        }

        const issueNow = issue_immediately === false ? false : true;
        const payStatus = payment_status === 'paid' ? 'paid' : 'unpaid';

        return createRentalWithinTx(db, {
          actorId: actor.id,
          actorName: actor.full_name,
          userId: targetUserId,
          customerName: custName,
          customerPhone: custPhone,
          bookingId: bookingIdNum,
          startTime,
          endTime,
          issueImmediately: issueNow,
          paymentStatus: payStatus,
          notes: String(notes ?? '').trim(),
          items: itemList,
        });
      });

      res.status(201).json({ rental: created });
    } catch (err: unknown) {
      const appErr = err as { status?: number; message?: string };
      if (appErr?.status && appErr?.message) {
        res.status(appErr.status).json({ error: appErr.message });
        return;
      }
      res.status(500).json({ error: 'Unable to issue equipment loan.' });
    }
  });

  app.patch('/api/rentals/:id/cancel', requireAuth, requireRole('staff', 'admin'), (req: AuthedRequest, res: Response) => {
    const actor = req.user!;
    const rentalId = Number(req.params.id);

    try {
      const updated = runInTransaction(db, () => {
        const rental = db
          .prepare('SELECT * FROM equipment_rentals WHERE id = ?')
          .get(rentalId) as { id: number; user_id: number | null; status: EquipmentRentalStatus } | undefined;
        if (!rental) throw { status: 404, message: 'Equipment rental not found.' };
        if (rental.status !== 'Requested') {
          throw {
            status: 400,
            message: `Only Requested rentals can be cancelled (current status: ${rental.status}).`,
          };
        }

        db.prepare("UPDATE equipment_rentals SET status = 'Cancelled' WHERE id = ?").run(rentalId);
        writeAuditLog(
          db,
          actor.id,
          actor.full_name,
          'EQUIPMENT_RENTAL_CANCEL',
          'equipment_rental',
          rentalId,
          `Cancelled equipment rental #R${rentalId}.`
        );
        return fetchHydratedRentalById(db, rentalId);
      });
      res.json({ rental: updated });
    } catch (err: unknown) {
      const appErr = err as { status?: number; message?: string };
      if (appErr?.status && appErr?.message) {
        res.status(appErr.status).json({ error: appErr.message });
        return;
      }
      res.status(500).json({ error: 'Unable to cancel equipment rental.' });
    }
  });

  app.patch(
    '/api/rentals/:id/issue',
    requireAuth,
    requireRole('staff', 'admin'),
    (req: AuthedRequest, res: Response) => {
      const actor = req.user!;
      const rentalId = Number(req.params.id);
      const paymentStatus =
        req.body?.payment_status === 'paid'
          ? 'paid'
          : req.body?.payment_status === 'unpaid'
            ? 'unpaid'
            : undefined;

      try {
        const updated = runInTransaction(db, () => {
          syncEquipmentAndOverdue(db);
          const rental = fetchHydratedRentalById(db, rentalId);
          if (!rental) throw { status: 404, message: 'Equipment rental not found.' };
          if (rental.status !== 'Requested') {
            throw {
              status: 400,
              message: `Only Requested rentals can be issued (current status: ${rental.status}).`,
            };
          }

          // Verify physical reception stock is available right now for each item
          for (const item of rental.items) {
            const eq = db.prepare('SELECT * FROM equipment WHERE id = ?').get(item.equipment_id) as
              | EquipmentDbRow
              | undefined;
            if (!eq || eq.is_active !== 1) {
              throw {
                status: 409,
                message: `${item.equipment_name ?? 'Equipment'} is deactivated and cannot be issued.`,
              };
            }
            const physicalAvail = recomputeEquipmentAvailableQty(db, item.equipment_id);
            if (physicalAvail < item.qty) {
              throw {
                status: 409,
                message: `Only ${physicalAvail} physical unit(s) of ${eq.name} are on the shelf to issue.`,
              };
            }
          }

          const nowStr = nowSqlString();
          db.prepare(
            `UPDATE equipment_rentals
             SET status = 'Issued',
                 issued_by = ?,
                 issued_at = ?,
                 payment_status = COALESCE(?, payment_status)
             WHERE id = ?`
          ).run(actor.id, nowStr, paymentStatus ?? null, rentalId);

          for (const item of rental.items) {
            recomputeEquipmentAvailableQty(db, item.equipment_id);
          }

          writeAuditLog(
            db,
            actor.id,
            actor.full_name,
            'EQUIPMENT_ISSUE',
            'equipment_rental',
            rentalId,
            `Issued requested rental #R${rentalId} to ${rental.customer_name}.`
          );

          return fetchHydratedRentalById(db, rentalId);
        });

        res.json({ rental: updated });
      } catch (err: unknown) {
        const appErr = err as { status?: number; message?: string };
        if (appErr?.status && appErr?.message) {
          res.status(appErr.status).json({ error: appErr.message });
          return;
        }
        res.status(500).json({ error: 'Unable to issue requested equipment.' });
      }
    }
  );

  app.patch(
    '/api/rentals/:id/lost',
    requireAuth,
    requireRole('staff', 'admin'),
    (req: AuthedRequest, res: Response) => {
      const actor = req.user!;
      const rentalId = Number(req.params.id);
      const notesStr = String(req.body?.notes ?? '').trim();

      try {
        const updated = runInTransaction(db, () => {
          const rental = fetchHydratedRentalById(db, rentalId);
          if (!rental) throw { status: 404, message: 'Equipment rental not found.' };
          if (!['Issued', 'Partially Returned', 'Overdue'].includes(rental.status)) {
            throw {
              status: 400,
              message: `Only active Issued/Overdue rentals can be marked Lost (current status: ${rental.status}).`,
            };
          }

          const nowStr = nowSqlString();
          const touchedEquipIds = new Set<number>();

          for (const item of rental.items) {
            const rem = computeOutstandingRentalQty(item);
            if (rem <= 0) continue;

            db.prepare(
              `UPDATE rental_items
               SET missing_qty = missing_qty + ?,
                   return_condition = 'missing',
                   condition_notes = CASE WHEN condition_notes = '' THEN ? ELSE condition_notes || ' · ' || ? END
               WHERE id = ?`
            ).run(rem, notesStr || 'Marked Lost', notesStr || 'Marked Lost', item.id);

            db.prepare('UPDATE equipment SET missing_qty = missing_qty + ? WHERE id = ?').run(
              rem,
              item.equipment_id
            );
            db.prepare(
              `INSERT INTO equipment_maintenance (
                equipment_id, rental_item_id, issue_type, qty, status, notes, reported_by, reported_at
              ) VALUES (?, ?, 'missing', ?, 'open', ?, ?, ?)`
            ).run(
              item.equipment_id,
              item.id,
              rem,
              notesStr || `Marked Lost on rental #R${rentalId} (${rental.customer_name})`,
              actor.id,
              nowStr
            );

            touchedEquipIds.add(item.equipment_id);
          }

          db.prepare(
            `UPDATE equipment_rentals
             SET status = 'Lost', returned_at = ?, notes = CASE WHEN ? <> '' THEN ? ELSE notes END
             WHERE id = ?`
          ).run(nowStr, notesStr, notesStr, rentalId);

          for (const eqId of touchedEquipIds) {
            recomputeEquipmentAvailableQty(db, eqId);
          }

          writeAuditLog(
            db,
            actor.id,
            actor.full_name,
            'EQUIPMENT_MARK_LOST',
            'equipment_rental',
            rentalId,
            `Marked rental #R${rentalId} (${rental.customer_name}) as Lost.`
          );

          return fetchHydratedRentalById(db, rentalId);
        });

        res.json({ rental: updated });
      } catch (err: unknown) {
        const appErr = err as { status?: number; message?: string };
        if (appErr?.status && appErr?.message) {
          res.status(appErr.status).json({ error: appErr.message });
          return;
        }
        res.status(500).json({ error: 'Unable to mark equipment rental as Lost.' });
      }
    }
  );

  app.patch(
    '/api/rentals/:id/return',
    requireAuth,
    requireRole('staff', 'admin'),
    (req: AuthedRequest, res: Response) => {
      const actor = req.user!;
      const rentalId = Number(req.params.id);
      const {
        items,
        returned_at,
        payment_status,
        notes,
      } = req.body ?? {};

      const itemUpdates = Array.isArray(items)
        ? (items as Array<{
            rental_item_id: number;
            return_qty?: number;
            damaged_qty?: number;
            missing_qty?: number;
            return_condition?: string;
            condition_notes?: string;
          }>)
        : [];

      if (itemUpdates.length === 0) {
        res.status(400).json({ error: 'Provide at least one rental item return entry.' });
        return;
      }

      try {
        const updated = runInTransaction(db, () => {
          const rental = fetchHydratedRentalById(db, rentalId);
          if (!rental) throw { status: 404, message: 'Equipment rental not found.' };
          if (!['Issued', 'Partially Returned', 'Overdue'].includes(rental.status)) {
            throw {
              status: 400,
              message: `Cannot process return for rental with status "${rental.status}".`,
            };
          }

          let totalSettledInThisCall = 0;
          const touchedEquipIds = new Set<number>();
          const returnTimestamp = String(returned_at ?? '').trim() || nowSqlString();

          for (const upd of itemUpdates) {
            const line = rental.items.find((it) => it.id === Number(upd.rental_item_id));
            if (!line) {
              throw { status: 404, message: `Rental line #${upd.rental_item_id} not found.` };
            }

            const rQty = Math.round(Number(upd.return_qty ?? 0));
            const dQty = Math.round(Number(upd.damaged_qty ?? 0));
            const mQty = Math.round(Number(upd.missing_qty ?? 0));
            const deltaTotal = rQty + dQty + mQty;
            totalSettledInThisCall += deltaTotal;

            const check = validateReturnQuantities(line, {
              returnQty: rQty,
              damagedQty: dQty,
              missingQty: mQty,
            });
            if (!check.valid) {
              throw { status: 400, message: check.reason };
            }
            if (deltaTotal === 0) continue;

            const nextReturned = line.returned_qty + rQty;
            const nextDamaged = line.damaged_qty + dQty;
            const nextMissing = line.missing_qty + mQty;
            const condStr =
              String(upd.return_condition ?? '').trim() ||
              (dQty > 0 ? 'damaged' : mQty > 0 ? 'missing' : 'good');
            const condNotes = String(upd.condition_notes ?? '').trim();
            const mergedNotes = [line.condition_notes, condNotes].filter(Boolean).join(' · ');

            db.prepare(
              `UPDATE rental_items
               SET returned_qty = ?, damaged_qty = ?, missing_qty = ?,
                   return_condition = ?, condition_notes = ?
               WHERE id = ?`
            ).run(nextReturned, nextDamaged, nextMissing, condStr, mergedNotes, line.id);

            if (dQty > 0) {
              db.prepare(
                'UPDATE equipment SET damaged_qty = damaged_qty + ?, item_condition = CASE WHEN item_condition = ? THEN item_condition ELSE item_condition END WHERE id = ?'
              ).run(dQty, 'damaged', line.equipment_id);
              db.prepare(
                `INSERT INTO equipment_maintenance (
                  equipment_id, rental_item_id, issue_type, qty, status, notes, reported_by, reported_at
                ) VALUES (?, ?, 'damaged', ?, 'open', ?, ?, ?)`
              ).run(
                line.equipment_id,
                line.id,
                dQty,
                condNotes || `Returned damaged on rental #R${rentalId} (${rental.customer_name})`,
                actor.id,
                returnTimestamp
              );
            }

            if (mQty > 0) {
              db.prepare(
                'UPDATE equipment SET missing_qty = missing_qty + ? WHERE id = ?'
              ).run(mQty, line.equipment_id);
              db.prepare(
                `INSERT INTO equipment_maintenance (
                  equipment_id, rental_item_id, issue_type, qty, status, notes, reported_by, reported_at
                ) VALUES (?, ?, 'missing', ?, 'open', ?, ?, ?)`
              ).run(
                line.equipment_id,
                line.id,
                mQty,
                condNotes || `Reported missing on rental #R${rentalId} (${rental.customer_name})`,
                actor.id,
                returnTimestamp
              );
            }

            touchedEquipIds.add(line.equipment_id);
          }

          if (totalSettledInThisCall <= 0) {
            throw {
              status: 400,
              message: 'Enter at least 1 returned, damaged, or missing unit to record a return.',
            };
          }

          const refreshedItems = db
            .prepare('SELECT qty, returned_qty, damaged_qty, missing_qty FROM rental_items WHERE rental_id = ?')
            .all(rentalId) as Array<{
            qty: number;
            returned_qty: number;
            damaged_qty: number;
            missing_qty: number;
          }>;

          const nextStatus = determinePostReturnStatus(refreshedItems);
          const nextPay =
            payment_status === 'paid' || payment_status === 'unpaid'
              ? payment_status
              : rental.payment_status;
          const nextNotes = notes !== undefined ? String(notes).trim() : rental.notes;

          db.prepare(
            `UPDATE equipment_rentals
             SET status = ?, returned_at = ?, payment_status = ?, notes = ?
             WHERE id = ?`
          ).run(nextStatus, returnTimestamp, nextPay, nextNotes, rentalId);

          for (const eqId of touchedEquipIds) {
            recomputeEquipmentAvailableQty(db, eqId);
          }

          writeAuditLog(
            db,
            actor.id,
            actor.full_name,
            'EQUIPMENT_RETURN',
            'equipment_rental',
            rentalId,
            `Processed return for rental #R${rentalId} -> status=${nextStatus}.`
          );

          return fetchHydratedRentalById(db, rentalId);
        });

        res.json({ rental: updated });
      } catch (err: unknown) {
        const appErr = err as { status?: number; message?: string };
        if (appErr?.status && appErr?.message) {
          res.status(appErr.status).json({ error: appErr.message });
          return;
        }
        res.status(500).json({ error: 'Failed to process equipment return.' });
      }
    }
  );

  // --- EQUIPMENT MAINTENANCE & DAMAGE TRACKING ---

  app.get(
    '/api/equipment/maintenance',
    requireAuth,
    requireRole('staff', 'admin'),
    (_req: Request, res: Response) => {
      const records = db
        .prepare(
          `SELECT em.*, e.name as equipment_name, e.image_url as equipment_image_url,
                  e.sport_type as equipment_sport_type,
                  ru.full_name as reported_by_name,
                  su.full_name as resolved_by_name
           FROM equipment_maintenance em
           JOIN equipment e ON e.id = em.equipment_id
           LEFT JOIN users ru ON ru.id = em.reported_by
           LEFT JOIN users su ON su.id = em.resolved_by
           ORDER BY CASE em.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, em.id DESC`
        )
        .all() as unknown as EquipmentMaintenanceRecord[];
      res.json({ records });
    }
  );

  app.post(
    '/api/equipment/:id/maintenance',
    requireAuth,
    requireRole('staff', 'admin'),
    (req: AuthedRequest, res: Response) => {
      const actor = req.user!;
      const eqId = Number(req.params.id);
      const { issue_type, qty, notes } = req.body ?? {};
      const issueType = ['damaged', 'maintenance', 'missing'].includes(String(issue_type))
        ? (String(issue_type) as 'damaged' | 'maintenance' | 'missing')
        : 'maintenance';
      const flagQty = Math.round(Number(qty || 1));
      const notesStr = String(notes ?? '').trim();

      if (flagQty <= 0) {
        res.status(400).json({ error: 'Maintenance quantity must be at least 1.' });
        return;
      }

      try {
        const recordId = runInTransaction(db, () => {
          const eq = db.prepare('SELECT * FROM equipment WHERE id = ?').get(eqId) as
            | EquipmentDbRow
            | undefined;
          if (!eq) throw { status: 404, message: 'Equipment item not found.' };

          const currentAvail = recomputeEquipmentAvailableQty(db, eqId);
          if (currentAvail < flagQty) {
            throw {
              status: 409,
              message: `Only ${currentAvail} available unit(s) of ${eq.name} can be moved to ${issueType}.`,
            };
          }

          if (issueType === 'damaged') {
            db.prepare('UPDATE equipment SET damaged_qty = damaged_qty + ? WHERE id = ?').run(
              flagQty,
              eqId
            );
          } else if (issueType === 'missing') {
            db.prepare('UPDATE equipment SET missing_qty = missing_qty + ? WHERE id = ?').run(
              flagQty,
              eqId
            );
          } else {
            db.prepare('UPDATE equipment SET maintenance_qty = maintenance_qty + ? WHERE id = ?').run(
              flagQty,
              eqId
            );
          }

          recomputeEquipmentAvailableQty(db, eqId);

          const ins = db
            .prepare(
              `INSERT INTO equipment_maintenance (
                equipment_id, rental_item_id, issue_type, qty, status, notes, reported_by, reported_at
              ) VALUES (?, NULL, ?, ?, 'open', ?, ?, ?)`
            )
            .run(
              eqId,
              issueType,
              flagQty,
              notesStr || `Flagged ${flagQty} unit(s) as ${issueType}`,
              actor.id,
              nowSqlString()
            );

          const newId = Number(ins.lastInsertRowid);
          writeAuditLog(
            db,
            actor.id,
            actor.full_name,
            'EQUIPMENT_MAINTENANCE_FLAG',
            'equipment_maintenance',
            newId,
            `Flagged ${flagQty}x ${eq.name} as ${issueType}${notesStr ? ` (${notesStr})` : ''}.`
          );
          return newId;
        });

        res.status(201).json({ id: recordId });
      } catch (err: unknown) {
        const appErr = err as { status?: number; message?: string };
        if (appErr?.status && appErr?.message) {
          res.status(appErr.status).json({ error: appErr.message });
          return;
        }
        res.status(500).json({ error: 'Unable to record equipment maintenance.' });
      }
    }
  );

  app.patch(
    '/api/equipment/maintenance/:id',
    requireAuth,
    requireRole('staff', 'admin'),
    (req: AuthedRequest, res: Response) => {
      const actor = req.user!;
      const ticketId = Number(req.params.id);
      const { status, write_off, notes } = req.body ?? {};
      const nextStatus = ['open', 'in_progress', 'resolved'].includes(String(status))
        ? String(status)
        : 'resolved';

      if (Boolean(write_off) && actor.role !== 'admin') {
        res.status(403).json({ error: 'Only Admin can write off lost or damaged stock.' });
        return;
      }

      try {
        runInTransaction(db, () => {
          const ticket = db
            .prepare('SELECT * FROM equipment_maintenance WHERE id = ?')
            .get(ticketId) as EquipmentMaintenanceRecord | undefined;
          if (!ticket) throw { status: 404, message: 'Maintenance record not found.' };
          if (ticket.status === 'resolved') {
            throw { status: 400, message: 'This maintenance ticket is already resolved.' };
          }

          const nextNotes = notes !== undefined ? String(notes).trim() : ticket.notes;

          if (nextStatus === 'resolved') {
            const nowStr = nowSqlString();
            if (ticket.issue_type === 'damaged') {
              db.prepare(
                'UPDATE equipment SET damaged_qty = MAX(0, damaged_qty - ?) WHERE id = ?'
              ).run(ticket.qty, ticket.equipment_id);
            } else if (ticket.issue_type === 'missing') {
              db.prepare(
                'UPDATE equipment SET missing_qty = MAX(0, missing_qty - ?) WHERE id = ?'
              ).run(ticket.qty, ticket.equipment_id);
            } else {
              db.prepare(
                'UPDATE equipment SET maintenance_qty = MAX(0, maintenance_qty - ?) WHERE id = ?'
              ).run(ticket.qty, ticket.equipment_id);
            }

            if (write_off) {
              db.prepare(
                'UPDATE equipment SET total_qty = MAX(0, total_qty - ?) WHERE id = ?'
              ).run(ticket.qty, ticket.equipment_id);
            }

            recomputeEquipmentAvailableQty(db, ticket.equipment_id);
            db.prepare(
              `UPDATE equipment_maintenance
               SET status = 'resolved', notes = ?, resolved_by = ?, resolved_at = ?
               WHERE id = ?`
            ).run(nextNotes, actor.id, nowStr, ticketId);

            writeAuditLog(
              db,
              actor.id,
              actor.full_name,
              'EQUIPMENT_MAINTENANCE_RESOLVE',
              'equipment_maintenance',
              ticketId,
              `Resolved maintenance #${ticketId} (${ticket.qty}x ${ticket.issue_type}${
                write_off ? ', written off from total stock' : ', restored to service'
              }).`
            );
          } else {
            db.prepare('UPDATE equipment_maintenance SET status = ?, notes = ? WHERE id = ?').run(
              nextStatus,
              nextNotes,
              ticketId
            );
          }
        });

        res.json({ ok: true });
      } catch (err: unknown) {
        const appErr = err as { status?: number; message?: string };
        if (appErr?.status && appErr?.message) {
          res.status(appErr.status).json({ error: appErr.message });
          return;
        }
        res.status(500).json({ error: 'Unable to update maintenance record.' });
      }
    }
  );

  // --- LEGACY /api/equipment/loans COMPATIBILITY (BACKED BY equipment_rentals + rental_items) ---

  app.get('/api/equipment/loans', requireAuth, requireRole('staff', 'admin'), (_req, res) => {
    syncEquipmentAndOverdue(db);
    const rows = db
      .prepare(
        `SELECT r.id, ri.equipment_id, e.name as equipment_name, e.image_url as equipment_image_url,
                e.sport_type as equipment_sport_type, r.user_id,
                COALESCE(NULLIF(r.customer_name, ''), u.full_name, 'Walk-In Guest') as customer_name,
                COALESCE(NULLIF(r.customer_phone, ''), u.phone, '') as customer_phone,
                r.booking_id, ri.qty, ri.unit_price as hourly_price, ri.hours, ri.subtotal as total_price,
                r.issued_by, COALESCE(r.issued_at, r.start_time) as issued_at,
                r.end_time as due_at, r.returned_at,
                CASE r.status
                  WHEN 'Overdue' THEN 'overdue'
                  WHEN 'Returned' THEN 'returned'
                  WHEN 'Lost' THEN 'lost'
                  WHEN 'Cancelled' THEN 'cancelled'
                  WHEN 'Requested' THEN 'requested'
                  ELSE 'loaned'
                END as status,
                r.notes
         FROM equipment_rentals r
         JOIN rental_items ri ON ri.rental_id = r.id
         JOIN equipment e ON e.id = ri.equipment_id
         LEFT JOIN users u ON u.id = r.user_id
         ORDER BY CASE WHEN r.status = 'Overdue' THEN 0 WHEN r.status IN ('Issued', 'Partially Returned') THEN 1 WHEN r.status = 'Requested' THEN 2 ELSE 3 END, r.id DESC`
      )
      .all();
    res.json({ loans: rows });
  });

  app.post('/api/equipment/loans', requireAuth, requireRole('staff', 'admin'), (req: AuthedRequest, res: Response) => {
    const actor = req.user!;
    const { equipment_id, user_id, booking_id, qty, hours, due_at, notes } = req.body ?? {};
    const equipId = Number(equipment_id);
    const customerId = Number(user_id);
    const loanQty = Number(qty || 1);
    const loanHours = Math.max(1, Math.min(24, Math.round(Number(hours || 1))));
    const startStr = nowSqlString();
    const computedDue = nowSqlString(new Date(Date.now() + loanHours * 60 * 60 * 1000));
    const dueStr = String(due_at || computedDue).trim();

    if (!equipId || !customerId || loanQty <= 0) {
      res.status(400).json({ error: 'Equipment, customer, positive quantity, and hours are required.' });
      return;
    }

    try {
      const created = runInTransaction(db, () => {
        const cust = db
          .prepare('SELECT id, full_name, phone FROM users WHERE id = ?')
          .get(customerId) as { id: number; full_name: string; phone: string } | undefined;
        if (!cust) throw { status: 404, message: 'Customer not found.' };

        const rental = createRentalWithinTx(db, {
          actorId: actor.id,
          actorName: actor.full_name,
          userId: cust.id,
          customerName: cust.full_name,
          customerPhone: cust.phone,
          bookingId: booking_id ? Number(booking_id) : null,
          startTime: startStr,
          endTime: dueStr,
          issueImmediately: true,
          paymentStatus: 'unpaid',
          notes: String(notes ?? '').trim(),
          items: [{ equipment_id: equipId, qty: loanQty }],
        });
        const firstLine = rental.items[0];
        return {
          id: rental.id,
          hourly_price: firstLine?.unit_price ?? 0,
          hours: loanHours,
          total_price: rental.total_price,
        };
      });
      res.status(201).json(created);
    } catch (err: unknown) {
      const appErr = err as { status?: number; message?: string };
      if (appErr?.status && appErr?.message) {
        res.status(appErr.status).json({ error: appErr.message });
        return;
      }
      res.status(500).json({ error: 'Failed to issue equipment.' });
    }
  });

  app.patch(
    '/api/equipment/loans/:id/return',
    requireAuth,
    requireRole('staff', 'admin'),
    (req: AuthedRequest, res: Response) => {
      const actor = req.user!;
      const rentalId = Number(req.params.id);

      try {
        runInTransaction(db, () => {
          const rental = fetchHydratedRentalById(db, rentalId);
          if (!rental) throw { status: 404, message: 'Loan record not found.' };
          if (rental.status === 'Returned') throw { status: 400, message: 'Equipment already returned.' };

          const nowStr = nowSqlString();
          for (const item of rental.items) {
            const rem = computeOutstandingRentalQty(item);
            if (rem > 0) {
              db.prepare(
                "UPDATE rental_items SET returned_qty = returned_qty + ?, return_condition = 'good' WHERE id = ?"
              ).run(rem, item.id);
            }
          }

          db.prepare(
            "UPDATE equipment_rentals SET status = 'Returned', returned_at = ? WHERE id = ?"
          ).run(nowStr, rentalId);

          for (const item of rental.items) {
            recomputeEquipmentAvailableQty(db, item.equipment_id);
          }

          writeAuditLog(
            db,
            actor.id,
            actor.full_name,
            'EQUIPMENT_RETURN',
            'equipment_rental',
            rentalId,
            `Returned rental #R${rentalId} (all units restored to stock).`
          );
        });
        res.json({ ok: true });
      } catch (err: unknown) {
        const appErr = err as { status?: number; message?: string };
        if (appErr?.status && appErr?.message) {
          res.status(appErr.status).json({ error: appErr.message });
          return;
        }
        res.status(500).json({ error: 'Failed to process equipment return.' });
      }
    }
  );

  // ==========================================
  // 6. CLASSES & ENROLMENTS (WITH CLASH CHECK)
  // ==========================================

  app.get('/api/classes', (req: AuthedRequest, res: Response) => {
    const userId = req.user?.id ?? -1;
    const classes = db
      .prepare(
        `SELECT c.*, ct.name as court_name,
                (SELECT COUNT(*) FROM class_enrolments ce WHERE ce.class_id = c.id AND ce.status = 'enrolled') as enrolled_count,
                (SELECT COUNT(*) FROM class_enrolments ce WHERE ce.class_id = c.id AND ce.user_id = ? AND ce.status = 'enrolled') as my_enrolled
         FROM classes c
         JOIN courts ct ON ct.id = c.court_id
         ORDER BY c.start_time ASC`
      )
      .all(userId)
      .map((c: Record<string, unknown>) => ({
        ...c,
        is_enrolled: Number(c.my_enrolled) > 0,
      }));
    res.json({ classes });
  });

  app.post('/api/classes', requireAuth, requireRole('staff', 'admin'), (req: AuthedRequest, res: Response) => {
    const actor = req.user!;
    const { title, sport_type, coach_name, court_id, start_time, end_time, max_places, price } =
      req.body ?? {};
    const titleStr = String(title ?? '').trim();
    const coachStr = String(coach_name ?? '').trim();
    const courtId = Number(court_id);
    const startTime = String(start_time ?? '').trim();
    const endTime = String(end_time ?? '').trim();
    const maxPlaces = Number(max_places);
    const priceNum = Number(price ?? 0);

    if (!titleStr || !coachStr || !courtId || !startTime || !endTime || maxPlaces <= 0 || priceNum < 0) {
      res.status(400).json({ error: 'Title, coach, court, time range, max places, and valid price are required.' });
      return;
    }
    if (startTime >= endTime) {
      res.status(400).json({ error: 'Class end time must be after start time.' });
      return;
    }
    if (isBookingInPast(startTime, new Date())) {
      res.status(400).json({ error: 'Cannot schedule a class in the past.' });
      return;
    }

    try {
      const classId = runInTransaction(db, () => {
        const court = db.prepare('SELECT * FROM courts WHERE id = ?').get(courtId) as
          | { id: number; name: string; sport_type: string; status: string }
          | undefined;
        if (!court) throw { status: 404, message: 'Court not found.' };
        if (court.status === 'closed') {
          throw { status: 409, message: `${court.name} is currently closed.` };
        }
        if (court.status !== 'active') {
          throw { status: 409, message: `${court.name} is under maintenance.` };
        }

        const clash = findCourtClash(db, courtId, startTime, endTime);
        if (clash) {
          throw { status: 409, message: `Class clash detected: ${clash}` };
        }

        const ins = db
          .prepare(
            `INSERT INTO classes (title, sport_type, coach_name, court_id, start_time, end_time, max_places, price, status, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?)`
          )
          .run(
            titleStr,
            String(sport_type || court.sport_type),
            coachStr,
            courtId,
            startTime,
            endTime,
            maxPlaces,
            priceNum,
            actor.id
          );
        const id = Number(ins.lastInsertRowid);
        writeAuditLog(
          db,
          actor.id,
          actor.full_name,
          'CLASS_CREATE',
          'class',
          id,
          `Scheduled class "${titleStr}" on ${court.name} (${startTime}–${endTime.slice(11, 16)}).`
        );
        return id;
      });
      res.status(201).json({ id: classId });
    } catch (err: unknown) {
      const appErr = err as { status?: number; message?: string };
      if (appErr?.status && appErr?.message) {
        res.status(appErr.status).json({ error: appErr.message });
        return;
      }
      res.status(500).json({ error: 'Failed to schedule class.' });
    }
  });

  app.patch(
    '/api/classes/:id/cancel',
    requireAuth,
    requireRole('staff', 'admin'),
    (req: AuthedRequest, res: Response) => {
      const classId = Number(req.params.id);
      const cls = db.prepare('SELECT id, title FROM classes WHERE id = ?').get(classId) as
        | { id: number; title: string }
        | undefined;
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      db.prepare("UPDATE classes SET status = 'cancelled' WHERE id = ?").run(classId);
      writeAuditLog(
        db,
        req.user!.id,
        req.user!.full_name,
        'CLASS_CANCEL',
        'class',
        classId,
        `Cancelled class "${cls.title}".`
      );
      res.json({ ok: true });
    }
  );

  app.post('/api/classes/:id/enrol', requireAuth, (req: AuthedRequest, res: Response) => {
    const actor = req.user!;
    const classId = Number(req.params.id);
    const targetUserId =
      actor.role === 'customer' ? actor.id : Number(req.body?.user_id || actor.id);

    try {
      runInTransaction(db, () => {
        const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(classId) as
          | { id: number; title: string; max_places: number; status: 'scheduled' | 'cancelled' | 'completed' }
          | undefined;
        if (!cls) throw { status: 404, message: 'Class not found.' };

        const existingEnrol = db
          .prepare('SELECT id, status FROM class_enrolments WHERE class_id = ? AND user_id = ?')
          .get(classId, targetUserId) as { id: number; status: string } | undefined;

        if (existingEnrol && existingEnrol.status === 'enrolled') {
          throw { status: 409, message: 'Already enrolled in this class.' };
        }

        const countRow = db
          .prepare(
            "SELECT COUNT(*) as cnt FROM class_enrolments WHERE class_id = ? AND status = 'enrolled'"
          )
          .get(classId) as { cnt: number };

        const check = canEnrolInClass(countRow.cnt, cls.max_places, cls.status);
        if (!check.allowed) {
          throw { status: 409, message: check.reason };
        }

        if (existingEnrol) {
          db.prepare("UPDATE class_enrolments SET status = 'enrolled', enrolled_at = datetime('now') WHERE id = ?").run(
            existingEnrol.id
          );
        } else {
          db.prepare("INSERT INTO class_enrolments (class_id, user_id, status) VALUES (?, ?, 'enrolled')").run(
            classId,
            targetUserId
          );
        }

        writeAuditLog(
          db,
          actor.id,
          actor.full_name,
          'CLASS_ENROL',
          'class',
          classId,
          `User #${targetUserId} enrolled in "${cls.title}".`
        );
      });
      res.status(201).json({ ok: true });
    } catch (err: unknown) {
      const appErr = err as { status?: number; message?: string };
      if (appErr?.status && appErr?.message) {
        res.status(appErr.status).json({ error: appErr.message });
        return;
      }
      res.status(500).json({ error: 'Unable to enrol in class.' });
    }
  });

  app.delete('/api/classes/:id/enrol', requireAuth, (req: AuthedRequest, res: Response) => {
    const classId = Number(req.params.id);
    const userId = req.user!.id;
    const row = db
      .prepare("SELECT id FROM class_enrolments WHERE class_id = ? AND user_id = ? AND status = 'enrolled'")
      .get(classId, userId) as { id: number } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Active enrolment not found.' });
      return;
    }

    db.prepare("UPDATE class_enrolments SET status = 'cancelled' WHERE id = ?").run(row.id);
    writeAuditLog(
      db,
      userId,
      req.user!.full_name,
      'CLASS_ENROL_CANCEL',
      'class',
      classId,
      `User #${userId} withdrew from class #${classId}.`
    );
    res.json({ ok: true });
  });

  app.get(
    '/api/classes/:id/enrolments',
    requireAuth,
    requireRole('staff', 'admin'),
    (req: Request, res: Response) => {
      const classId = Number(req.params.id);
      const cls = db.prepare('SELECT id, title FROM classes WHERE id = ?').get(classId) as
        | { id: number; title: string }
        | undefined;
      if (!cls) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      const enrolments = db
        .prepare(
          `SELECT ce.id, ce.user_id, ce.status, ce.enrolled_at,
                  u.full_name, u.email, u.phone
           FROM class_enrolments ce
           JOIN users u ON u.id = ce.user_id
           WHERE ce.class_id = ? AND ce.status = 'enrolled'
           ORDER BY ce.enrolled_at ASC`
        )
        .all(classId);
      res.json({ enrolments });
    }
  );

  // ==========================================
  // 7. STAFF CUSTOMER DIRECTORY & ADMIN USERS / COURTS
  // ==========================================

  app.get('/api/staff/customers', requireAuth, requireRole('staff', 'admin'), (_req, res) => {
    const today = todaySqlDate();
    db.prepare(
      "UPDATE memberships SET status = 'expired' WHERE status = 'active' AND expiry_date < ?"
    ).run(today);

    const customers = db
      .prepare(
        `SELECT u.id, u.full_name, u.email, u.phone, u.is_active,
                (SELECT mp.id FROM memberships m JOIN membership_plans mp ON mp.id = m.plan_id
                 WHERE m.user_id = u.id AND m.status = 'active' AND m.expiry_date >= ?
                 ORDER BY m.id DESC LIMIT 1) as active_plan_id,
                (SELECT mp.name FROM memberships m JOIN membership_plans mp ON mp.id = m.plan_id
                 WHERE m.user_id = u.id AND m.status = 'active' AND m.expiry_date >= ?
                 ORDER BY m.id DESC LIMIT 1) as active_plan,
                (SELECT mp.discount_pct FROM memberships m JOIN membership_plans mp ON mp.id = m.plan_id
                 WHERE m.user_id = u.id AND m.status = 'active' AND m.expiry_date >= ?
                 ORDER BY m.id DESC LIMIT 1) as active_discount_pct,
                (SELECT m.expiry_date FROM memberships m
                 WHERE m.user_id = u.id AND m.status = 'active' AND m.expiry_date >= ?
                 ORDER BY m.id DESC LIMIT 1) as active_expiry_date
         FROM users u
         WHERE u.role = 'customer' AND u.is_active = 1
         ORDER BY u.full_name ASC`
      )
      .all(today, today, today, today);
    res.json({ customers });
  });

  app.get('/api/admin/users', requireAuth, requireRole('admin'), (_req, res) => {
    const users = db
      .prepare('SELECT id, full_name, email, phone, role, is_active, created_at FROM users ORDER BY role, id')
      .all();
    res.json({ users });
  });

  app.post('/api/admin/users', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
    const { full_name, email, phone, role, password } = req.body ?? {};
    const nameStr = String(full_name ?? '').trim();
    const emailStr = String(email ?? '').trim().toLowerCase();
    const phoneStr = String(phone ?? '').trim();
    const roleStr = ['admin', 'staff', 'customer'].includes(String(role)) ? String(role) : 'customer';
    const passStr = String(password ?? '');

    if (nameStr.length < 2 || !emailStr.includes('@') || passStr.length < 6) {
      res.status(400).json({ error: 'Name, valid email, and password (min 6 chars) are required.' });
      return;
    }

    const dup = db.prepare('SELECT id FROM users WHERE email = ?').get(emailStr);
    if (dup) {
      res.status(409).json({ error: 'Email already registered.' });
      return;
    }

    const ins = db
      .prepare(
        'INSERT INTO users (full_name, email, phone, password_hash, role, is_active) VALUES (?, ?, ?, ?, ?, 1)'
      )
      .run(nameStr, emailStr, phoneStr, hashPassword(passStr), roleStr);
    const id = Number(ins.lastInsertRowid);
    writeAuditLog(
      db,
      req.user!.id,
      req.user!.full_name,
      'USER_CREATE',
      'user',
      id,
      `Created ${roleStr} user ${nameStr} (${emailStr}).`
    );
    res.status(201).json({ id });
  });

  app.patch('/api/admin/users/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as User | undefined;
    if (!existing) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const { full_name, phone, role, is_active } = req.body ?? {};
    const nextRole = ['admin', 'staff', 'customer'].includes(String(role))
      ? String(role)
      : existing.role;
    const nextActive = is_active !== undefined ? (is_active ? 1 : 0) : existing.is_active;

    db.prepare('UPDATE users SET full_name = ?, phone = ?, role = ?, is_active = ? WHERE id = ?').run(
      String(full_name ?? existing.full_name).trim(),
      String(phone ?? existing.phone).trim(),
      nextRole,
      nextActive,
      id
    );
    writeAuditLog(
      db,
      req.user!.id,
      req.user!.full_name,
      'USER_UPDATE',
      'user',
      id,
      `Updated user #${id} (role=${nextRole}, active=${nextActive}).`
    );
    res.json({ ok: true });
  });

  app.patch(
    '/api/courts/:id/status',
    requireAuth,
    requireRole('staff', 'admin'),
    (req: AuthedRequest, res: Response) => {
      const actor = req.user!;
      const id = Number(req.params.id);
      const existing = db.prepare('SELECT * FROM courts WHERE id = ?').get(id) as
        | { id: number; name: string; status: string; notes: string }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Field / court not found.' });
        return;
      }

      const rawStatus = String(req.body?.status ?? '').trim();
      if (!['active', 'closed', 'maintenance'].includes(rawStatus)) {
        res.status(400).json({ error: 'Status must be active (Open), closed, or maintenance.' });
        return;
      }

      const nextNotes =
        req.body?.notes !== undefined ? String(req.body.notes).trim() : existing.notes;
      const updatedAt = nowSqlString();

      db.prepare(
        `UPDATE courts
         SET status = ?, notes = ?, updated_by_user_id = ?, updated_by_name = ?, status_updated_at = ?
         WHERE id = ?`
      ).run(rawStatus, nextNotes, actor.id, actor.full_name, updatedAt, id);

      const label =
        rawStatus === 'active'
          ? 'Open (Active)'
          : rawStatus === 'closed'
            ? 'Closed'
            : 'Maintenance';
      writeAuditLog(
        db,
        actor.id,
        actor.full_name,
        'COURT_STATUS_UPDATE',
        'court',
        id,
        `Set ${existing.name} to ${label}${nextNotes ? ` (${nextNotes})` : ''}.`
      );

      const court = db.prepare('SELECT * FROM courts WHERE id = ?').get(id);
      res.json({ court });
    }
  );

  app.get('/api/admin/courts', requireAuth, requireRole('admin'), (_req, res) => {
    const courts = db.prepare('SELECT * FROM courts ORDER BY sport_type, id').all();
    res.json({ courts });
  });

  app.post('/api/admin/courts', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
    const actor = req.user!;
    const { name, sport_type, hourly_price, open_time, close_time, status, notes } = req.body ?? {};
    const nameStr = String(name ?? '').trim();
    const priceNum = Number(hourly_price);
    if (!nameStr || Number.isNaN(priceNum) || priceNum < 0) {
      res.status(400).json({ error: 'Court name and valid MMK hourly price are required.' });
      return;
    }
    const statusStr = ['active', 'closed', 'maintenance'].includes(String(status))
      ? String(status)
      : 'active';
    const sportStr = ['badminton', 'futsal', 'basketball', 'tennis', 'padel'].includes(String(sport_type))
      ? String(sport_type)
      : 'badminton';
    const updatedAt = nowSqlString();
    const ins = db
      .prepare(
        `INSERT INTO courts (
          name, sport_type, hourly_price, open_time, close_time, status, notes,
          updated_by_user_id, updated_by_name, status_updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        nameStr,
        sportStr,
        priceNum,
        String(open_time ?? '06:00'),
        String(close_time ?? '22:00'),
        statusStr,
        String(notes ?? '').trim(),
        actor.id,
        actor.full_name,
        updatedAt
      );
    const id = Number(ins.lastInsertRowid);
    writeAuditLog(
      db,
      actor.id,
      actor.full_name,
      'COURT_CREATE',
      'court',
      id,
      `Added court "${nameStr}" (${priceNum} MMK/hr).`
    );
    res.status(201).json({ id });
  });

  app.patch('/api/admin/courts/:id', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
    const actor = req.user!;
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM courts WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Court not found.' });
      return;
    }
    const nextStatus = ['active', 'closed', 'maintenance'].includes(String(req.body?.status))
      ? String(req.body.status)
      : String(existing.status);
    const statusChanged = nextStatus !== String(existing.status) || req.body?.notes !== undefined;
    const nextUpdatedById = statusChanged ? actor.id : (existing.updated_by_user_id as number | null);
    const nextUpdatedByName = statusChanged
      ? actor.full_name
      : String(existing.updated_by_name ?? actor.full_name);
    const nextUpdatedAt = statusChanged
      ? nowSqlString()
      : String(existing.status_updated_at ?? '');

    db.prepare(
      `UPDATE courts
       SET name = ?, sport_type = ?, hourly_price = ?, open_time = ?, close_time = ?,
           status = ?, notes = ?, updated_by_user_id = ?, updated_by_name = ?, status_updated_at = ?
       WHERE id = ?`
    ).run(
      String(req.body.name ?? existing.name).trim(),
      String(req.body.sport_type ?? existing.sport_type),
      Number(req.body.hourly_price ?? existing.hourly_price),
      String(req.body.open_time ?? existing.open_time),
      String(req.body.close_time ?? existing.close_time),
      nextStatus,
      String(req.body.notes ?? existing.notes).trim(),
      nextUpdatedById,
      nextUpdatedByName,
      nextUpdatedAt,
      id
    );
    writeAuditLog(
      db,
      actor.id,
      actor.full_name,
      'COURT_UPDATE',
      'court',
      id,
      `Updated court #${id} (status=${nextStatus}).`
    );
    res.json({ ok: true });
  });

  // ==========================================
  // 8. REPORTS, CHARTS, CSV EXPORT & AUDIT LOG
  // ==========================================

  function getPeriodWindow(period: string, refDate: string) {
    if (period === 'daily') {
      return {
        label: `Daily (${refDate})`,
        start: `${refDate} 00:00:00`,
        end: `${refDate} 23:59:59`,
        daysInPeriod: 1,
      };
    }
    if (period === 'yearly') {
      const yearAgo = addDaysSqlDate(refDate, -364);
      return {
        label: `Last 12 Months (${yearAgo} to ${refDate})`,
        start: `${yearAgo} 00:00:00`,
        end: `${refDate} 23:59:59`,
        daysInPeriod: 365,
      };
    }
    // monthly (default: last 30 days)
    const monthStart = addDaysSqlDate(refDate, -29);
    return {
      label: `Last 30 Days (${monthStart} to ${refDate})`,
      start: `${monthStart} 00:00:00`,
      end: `${refDate} 23:59:59`,
      daysInPeriod: 30,
    };
  }

  // Non-financial operational daily snapshot for Reception Staff Dashboard
  app.get('/api/staff/daily-snapshot', requireAuth, requireRole('staff', 'admin'), (req: AuthedRequest, res: Response) => {
    syncEquipmentAndOverdue(db);
    const today = String(req.query.date ?? todaySqlDate()).trim();
    const start = `${today} 00:00:00`;
    const end = `${today} 23:59:59`;

    const bookingRows = db
      .prepare(
        `SELECT b.id, b.status, b.notes, b.start_time, b.end_time
         FROM bookings b
         WHERE b.start_time >= ? AND b.start_time <= ?`
      )
      .all(start, end) as Array<{
      id: number;
      status: string;
      notes: string;
      start_time: string;
      end_time: string;
    }>;

    const nonCancelled = bookingRows.filter((b) => b.status !== 'cancelled' && b.status !== 'no_show');
    const cancellations = bookingRows.filter((b) => b.status === 'cancelled').length;
    let bookedHours = 0;
    for (const r of nonCancelled) {
      const ms = Date.parse(r.end_time.replace(' ', 'T')) - Date.parse(r.start_time.replace(' ', 'T'));
      bookedHours += Math.max(1, ms / (1000 * 60 * 60));
    }

    const activeCourts = db
      .prepare("SELECT id, open_time, close_time FROM courts WHERE status = 'active'")
      .all() as Array<{ id: number; open_time: string; close_time: string }>;
    const dailyCapacityHours = activeCourts.reduce(
      (sum, c) => sum + generateDailyHours(c.open_time, c.close_time).length,
      0
    );

    const loansOutCount = (
      db
        .prepare("SELECT COUNT(*) as cnt FROM equipment_rentals WHERE status IN ('Issued', 'Partially Returned')")
        .get() as { cnt: number }
    ).cnt;
    const overdueLoansCount = (
      db.prepare("SELECT COUNT(*) as cnt FROM equipment_rentals WHERE status = 'Overdue'").get() as {
        cnt: number;
      }
    ).cnt;
    const prepNotesCount = (
      db
        .prepare(
          "SELECT COUNT(*) as cnt FROM bookings WHERE status IN ('confirmed', 'pending') AND TRIM(notes) <> ''"
        )
        .get() as { cnt: number }
    ).cnt;
    const openMaintenanceCount = (
      db
        .prepare("SELECT COUNT(*) as cnt FROM equipment_maintenance WHERE status IN ('open', 'in_progress')")
        .get() as { cnt: number }
    ).cnt;

    res.json({
      date: today,
      totalBookings: nonCancelled.length,
      activeCourtsCount: activeCourts.length,
      utilisationPct: computeUtilisationPct(bookedHours, dailyCapacityHours),
      cancellations,
      loansOutCount,
      overdueLoansCount,
      prepNotesCount,
      openMaintenanceCount,
    });
  });

  app.get('/api/reports/summary', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
    const period = String(req.query.period ?? 'monthly');
    const refDate = String(req.query.date ?? todaySqlDate()).trim();
    const win = getPeriodWindow(period, refDate);

    const rows = db
      .prepare(
        `SELECT b.*, c.name as court_name, c.sport_type, c.open_time, c.close_time
         FROM bookings b
         JOIN courts c ON c.id = b.court_id
         WHERE b.start_time >= ? AND b.start_time <= ?
         ORDER BY b.start_time ASC`
      )
      .all(win.start, win.end) as Array<{
      id: number;
      court_id: number;
      court_name: string;
      sport_type: string;
      start_time: string;
      end_time: string;
      total_price: number;
      status: string;
      payment_status: string;
    }>;

    const nonCancelled = rows.filter((r) => r.status !== 'cancelled' && r.status !== 'no_show');
    const cancelledCount = rows.filter((r) => r.status === 'cancelled').length;
    const noShowCount = rows.filter((r) => r.status === 'no_show').length;
    const totalRevenue = nonCancelled.reduce((sum, r) => sum + Number(r.total_price), 0);

    let bookedHours = 0;
    const hourCounts: Record<string, number> = {};
    const courtStats: Record<number, { name: string; sport: string; bookings: number; revenue: number; hours: number }> = {};

    for (const r of nonCancelled) {
      const ms =
        Date.parse(r.end_time.replace(' ', 'T')) - Date.parse(r.start_time.replace(' ', 'T'));
      const hrs = Math.max(1, ms / (1000 * 60 * 60));
      bookedHours += hrs;

      const hrKey = `${r.start_time.slice(11, 13)}:00`;
      hourCounts[hrKey] = (hourCounts[hrKey] ?? 0) + 1;

      if (!courtStats[r.court_id]) {
        courtStats[r.court_id] = {
          name: r.court_name,
          sport: r.sport_type,
          bookings: 0,
          revenue: 0,
          hours: 0,
        };
      }
      courtStats[r.court_id].bookings += 1;
      courtStats[r.court_id].revenue += Number(r.total_price);
      courtStats[r.court_id].hours += hrs;
    }

    const activeCourts = db
      .prepare("SELECT id, open_time, close_time FROM courts WHERE status = 'active'")
      .all() as Array<{ id: number; open_time: string; close_time: string }>;
    const dailyOpenHours = activeCourts.reduce((sum, c) => {
      return sum + generateDailyHours(c.open_time, c.close_time).length;
    }, 0);
    const totalCapacityHours = dailyOpenHours * win.daysInPeriod;
    const utilisationPct = computeUtilisationPct(bookedHours, totalCapacityHours);

    const busiestHours = Object.entries(hourCounts)
      .map(([hour, count]) => ({ hour, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    const busiestCourts = Object.values(courtStats).sort((a, b) => b.revenue - a.revenue);

    // Chart series: group by month (yearly), by date (monthly), or by hour (daily)
    const seriesMap = new Map<string, { label: string; revenue: number; bookings: number }>();
    for (const r of nonCancelled) {
      const key =
        period === 'yearly'
          ? r.start_time.slice(0, 7)
          : period === 'daily'
            ? `${r.start_time.slice(11, 13)}:00`
            : r.start_time.slice(0, 10);
      const prev = seriesMap.get(key) ?? { label: key, revenue: 0, bookings: 0 };
      prev.revenue += Number(r.total_price);
      prev.bookings += 1;
      seriesMap.set(key, prev);
    }

    const activeMembershipsCount = (
      db
        .prepare("SELECT COUNT(*) as cnt FROM memberships WHERE status = 'active' AND expiry_date >= ?")
        .get(todaySqlDate()) as { cnt: number }
    ).cnt;

    // Previous contiguous period KPIs for trend indicators
    const prevRefDate = addDaysSqlDate(refDate, -win.daysInPeriod);
    const prevWin = getPeriodWindow(period, prevRefDate);
    const prevRows = db
      .prepare(
        `SELECT b.start_time, b.end_time, b.total_price, b.status
         FROM bookings b
         WHERE b.start_time >= ? AND b.start_time <= ?`
      )
      .all(prevWin.start, prevWin.end) as Array<{
      start_time: string;
      end_time: string;
      total_price: number;
      status: string;
    }>;
    const prevNonCancelled = prevRows.filter(
      (r) => r.status !== 'cancelled' && r.status !== 'no_show'
    );
    const prevRevenue = prevNonCancelled.reduce((sum, r) => sum + Number(r.total_price), 0);
    let prevBookedHours = 0;
    for (const r of prevNonCancelled) {
      const ms =
        Date.parse(r.end_time.replace(' ', 'T')) - Date.parse(r.start_time.replace(' ', 'T'));
      prevBookedHours += Math.max(1, ms / (1000 * 60 * 60));
    }
    const prevUtilPct = computeUtilisationPct(prevBookedHours, totalCapacityHours);

    res.json({
      period,
      label: win.label,
      kpis: {
        totalBookings: rows.length,
        activeBookings: nonCancelled.length,
        totalRevenue,
        utilisationPct,
        cancellations: cancelledCount,
        noShows: noShowCount,
        activeMemberships: activeMembershipsCount,
      },
      previousKpis: {
        totalBookings: prevRows.length,
        activeBookings: prevNonCancelled.length,
        totalRevenue: prevRevenue,
        utilisationPct: prevUtilPct,
        cancellations: prevRows.filter((r) => r.status === 'cancelled').length,
        noShows: prevRows.filter((r) => r.status === 'no_show').length,
      },
      busiestHours,
      busiestCourts,
      chartSeries: Array.from(seriesMap.values()).sort((a, b) => a.label.localeCompare(b.label)),
    });
  });

  app.get('/api/reports/export.csv', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
    const period = String(req.query.period ?? 'monthly');
    const refDate = String(req.query.date ?? todaySqlDate()).trim();
    const win = getPeriodWindow(period, refDate);

    const rows = db
      .prepare(
        `SELECT b.id, c.name as court_name, c.sport_type,
                COALESCE(NULLIF(b.walkin_name, ''), u.full_name, 'Walk-In Guest') as customer_name,
                b.booking_source, b.start_time, b.end_time, b.base_price, b.discount_pct,
                b.total_price, b.status, b.payment_status
         FROM bookings b
         JOIN courts c ON c.id = b.court_id
         LEFT JOIN users u ON u.id = b.user_id
         WHERE b.start_time >= ? AND b.start_time <= ?
         ORDER BY b.start_time ASC`
      )
      .all(win.start, win.end) as Array<Record<string, unknown>>;

    const headers = [
      'Booking ID',
      'Court',
      'Sport',
      'Customer',
      'Source',
      'Start Time',
      'End Time',
      'Base Price (MMK)',
      'Discount (%)',
      'Total Price (MMK)',
      'Status',
      'Payment Status',
    ];

    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const r of rows) {
      lines.push(
        [
          r.id,
          r.court_name,
          r.sport_type,
          r.customer_name,
          r.booking_source,
          r.start_time,
          r.end_time,
          r.base_price,
          r.discount_pct,
          r.total_price,
          r.status,
          r.payment_status,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="sportsphere-${period}-${refDate}.csv"`);
    res.send(lines.join('\n'));
  });

  app.get('/api/reports/equipment', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
    syncEquipmentAndOverdue(db);
    const period = String(req.query.period ?? 'monthly');
    const refDate = String(req.query.date ?? todaySqlDate()).trim();
    const win = getPeriodWindow(period, refDate);

    const rentals = db
      .prepare(
        `SELECT r.*
         FROM equipment_rentals r
         WHERE r.start_time >= ? AND r.start_time <= ?
         ORDER BY r.start_time ASC`
      )
      .all(win.start, win.end) as Array<{
      id: number;
      start_time: string;
      end_time: string;
      hours: number;
      total_price: number;
      status: EquipmentRentalStatus;
    }>;

    const rentalIds = rentals.map((r) => r.id);
    const itemLines =
      rentalIds.length > 0
        ? (db
            .prepare(
              `SELECT ri.*, r.status as rental_status, r.start_time as rental_start_time,
                      e.name as equipment_name, e.category as equipment_category, e.sport_type as equipment_sport_type
               FROM rental_items ri
               JOIN equipment_rentals r ON r.id = ri.rental_id
               JOIN equipment e ON e.id = ri.equipment_id
               WHERE ri.rental_id IN (${rentalIds.map(() => '?').join(',')})`
            )
            .all(...rentalIds) as Array<{
            rental_id: number;
            equipment_id: number;
            qty: number;
            unit_price: number;
            hours: number;
            subtotal: number;
            damaged_qty: number;
            missing_qty: number;
            rental_status: EquipmentRentalStatus;
            rental_start_time: string;
            equipment_name: string;
            equipment_category: string;
            equipment_sport_type: string;
          }>)
        : [];

    const byStatus: Record<EquipmentRentalStatus, number> = {
      Requested: 0,
      Issued: 0,
      'Partially Returned': 0,
      Returned: 0,
      Overdue: 0,
      Lost: 0,
      Cancelled: 0,
    };

    let activeRevenue = 0;
    const seriesMap = new Map<string, { label: string; revenue: number; bookings: number }>();

    for (const r of rentals) {
      if (byStatus[r.status] !== undefined) byStatus[r.status] += 1;
      if (r.status === 'Cancelled') continue;
      activeRevenue += Number(r.total_price || 0);
      const key =
        period === 'yearly'
          ? r.start_time.slice(0, 7)
          : period === 'daily'
            ? `${r.start_time.slice(11, 13)}:00`
            : r.start_time.slice(0, 10);
      const prev = seriesMap.get(key) ?? { label: key, revenue: 0, bookings: 0 };
      prev.revenue += Number(r.total_price || 0);
      prev.bookings += 1;
      seriesMap.set(key, prev);
    }

    const equipStats: Record<
      number,
      { equipment_id: number; name: string; category: string; sport_type: string; rentals: number; units: number; revenue: number }
    > = {};
    const catStats: Record<
      string,
      { category: string; rentals: number; units: number; revenue: number }
    > = {};

    let totalUnitsRented = 0;
    let damagedUnitsReported = 0;

    for (const line of itemLines) {
      if (line.rental_status === 'Cancelled') continue;
      totalUnitsRented += Number(line.qty || 0);
      damagedUnitsReported += Number(line.damaged_qty || 0) + Number(line.missing_qty || 0);

      if (!equipStats[line.equipment_id]) {
        equipStats[line.equipment_id] = {
          equipment_id: line.equipment_id,
          name: line.equipment_name,
          category: line.equipment_category,
          sport_type: line.equipment_sport_type,
          rentals: 0,
          units: 0,
          revenue: 0,
        };
      }
      equipStats[line.equipment_id].rentals += 1;
      equipStats[line.equipment_id].units += Number(line.qty || 0);
      equipStats[line.equipment_id].revenue += Number(line.subtotal || 0);

      const catKey = line.equipment_category || 'General';
      if (!catStats[catKey]) {
        catStats[catKey] = { category: catKey, rentals: 0, units: 0, revenue: 0 };
      }
      catStats[catKey].rentals += 1;
      catStats[catKey].units += Number(line.qty || 0);
      catStats[catKey].revenue += Number(line.subtotal || 0);
    }

    const openMaintCount = (
      db
        .prepare("SELECT COUNT(*) as cnt FROM equipment_maintenance WHERE status IN ('open', 'in_progress')")
        .get() as { cnt: number }
    ).cnt;

    // 12-month usage breakdown across equipment_rentals (regardless of daily/monthly selector)
    const yearStart = `${addDaysSqlDate(refDate, -364)} 00:00:00`;
    const monthlyRows = db
      .prepare(
        `SELECT substr(r.start_time, 1, 7) as month,
                COUNT(DISTINCT r.id) as rentals,
                COALESCE(SUM(ri.qty), 0) as units,
                COUNT(DISTINCT CASE WHEN r.status = 'Overdue' THEN r.id END) as overdue_count,
                COUNT(DISTINCT CASE WHEN r.status = 'Lost' THEN r.id END) as lost_count,
                COALESCE(SUM(DISTINCT CASE WHEN r.status <> 'Cancelled' THEN r.total_price ELSE 0 END), 0) as revenue
         FROM equipment_rentals r
         LEFT JOIN rental_items ri ON ri.rental_id = r.id
         WHERE r.status <> 'Cancelled' AND r.start_time >= ?
         GROUP BY substr(r.start_time, 1, 7)
         ORDER BY month ASC`
      )
      .all(yearStart) as Array<{
      month: string;
      rentals: number;
      units: number;
      overdue_count: number;
      lost_count: number;
      revenue: number;
    }>;

    // Live Overdue & Lost items list for Admin oversight
    const overdueAndLostRows = db
      .prepare(
        `SELECT r.id, r.status, r.start_time, r.end_time, r.total_price, r.notes,
                COALESCE(NULLIF(r.customer_name, ''), u.full_name, 'Walk-In Guest') as customer_name,
                COALESCE(NULLIF(r.customer_phone, ''), u.phone, '') as customer_phone
         FROM equipment_rentals r
         LEFT JOIN users u ON u.id = r.user_id
         WHERE r.status IN ('Overdue', 'Lost')
         ORDER BY CASE r.status WHEN 'Overdue' THEN 0 ELSE 1 END, r.end_time ASC
         LIMIT 50`
      )
      .all() as Array<Record<string, unknown>>;

    const overdueAndLostRentals = hydrateRentals(db, overdueAndLostRows).map((r) => ({
      rental_id: r.id,
      status: r.status,
      customer_name: r.customer_name,
      customer_phone: r.customer_phone,
      end_time: r.end_time,
      total_price: r.total_price,
      items: r.items.map((it) => ({
        equipment_id: it.equipment_id,
        equipment_name: it.equipment_name ?? 'Equipment',
        qty: it.qty,
        outstanding_qty: computeOutstandingRentalQty(it),
        missing_qty: it.missing_qty,
        damaged_qty: it.damaged_qty,
      })),
    }));

    // Previous contiguous period equipment KPIs for trend indicators
    const prevEquipRefDate = addDaysSqlDate(refDate, -win.daysInPeriod);
    const prevEquipWin = getPeriodWindow(period, prevEquipRefDate);
    const prevRentals = db
      .prepare(
        `SELECT r.id, r.total_price, r.status
         FROM equipment_rentals r
         WHERE r.start_time >= ? AND r.start_time <= ?`
      )
      .all(prevEquipWin.start, prevEquipWin.end) as Array<{
      id: number;
      total_price: number;
      status: EquipmentRentalStatus;
    }>;
    const prevRentalIds = prevRentals.map((r) => r.id);
    const prevItemLines =
      prevRentalIds.length > 0
        ? (db
            .prepare(
              `SELECT ri.qty, ri.damaged_qty, ri.missing_qty, r.status as rental_status
               FROM rental_items ri
               JOIN equipment_rentals r ON r.id = ri.rental_id
               WHERE ri.rental_id IN (${prevRentalIds.map(() => '?').join(',')})`
            )
            .all(...prevRentalIds) as Array<{
            qty: number;
            damaged_qty: number;
            missing_qty: number;
            rental_status: EquipmentRentalStatus;
          }>)
        : [];
    const prevActiveRentals = prevRentals.filter((r) => r.status !== 'Cancelled');
    const prevEquipRevenue = prevActiveRentals.reduce(
      (sum, r) => sum + Number(r.total_price || 0),
      0
    );
    const prevUnitsRented = prevItemLines
      .filter((l) => l.rental_status !== 'Cancelled')
      .reduce((sum, l) => sum + Number(l.qty || 0), 0);
    const prevDamagedUnits = prevItemLines
      .filter((l) => l.rental_status !== 'Cancelled')
      .reduce((sum, l) => sum + Number(l.damaged_qty || 0) + Number(l.missing_qty || 0), 0);

    const equipmentStatsList = Object.values(equipStats);
    res.json({
      period,
      label: win.label,
      kpis: {
        totalRentals: rentals.length,
        activeRentals: rentals.length - byStatus.Cancelled,
        totalRevenue: activeRevenue,
        totalUnitsRented,
        overdueRentals: byStatus.Overdue,
        lostRentals: byStatus.Lost,
        cancelledRentals: byStatus.Cancelled,
        damagedUnitsReported,
        openMaintenanceTickets: openMaintCount,
      },
      previousKpis: {
        totalRentals: prevRentals.length,
        activeRentals: prevActiveRentals.length,
        totalRevenue: prevEquipRevenue,
        totalUnitsRented: prevUnitsRented,
        overdueRentals: prevRentals.filter((r) => r.status === 'Overdue').length,
        lostRentals: prevRentals.filter((r) => r.status === 'Lost').length,
        cancelledRentals: prevRentals.filter((r) => r.status === 'Cancelled').length,
        damagedUnitsReported: prevDamagedUnits,
      },
      byStatus,
      byEquipment: [...equipmentStatsList].sort((a, b) => b.revenue - a.revenue),
      mostBorrowed: [...equipmentStatsList].sort((a, b) => b.units - a.units || b.rentals - a.rentals),
      overdueAndLostItems: overdueAndLostRentals,
      monthlyUsage: monthlyRows,
      byCategory: Object.values(catStats).sort((a, b) => b.revenue - a.revenue),
      chartSeries: Array.from(seriesMap.values()).sort((a, b) => a.label.localeCompare(b.label)),
    });
  });

  app.get('/api/reports/equipment/export.csv', requireAuth, requireRole('admin'), (req: AuthedRequest, res: Response) => {
    syncEquipmentAndOverdue(db);
    const period = String(req.query.period ?? 'monthly');
    const refDate = String(req.query.date ?? todaySqlDate()).trim();
    const win = getPeriodWindow(period, refDate);

    const rows = db
      .prepare(
        `SELECT r.id, r.booking_id, r.start_time, r.end_time, r.hours, r.total_price, r.status, r.payment_status,
                COALESCE(NULLIF(r.customer_name, ''), u.full_name, 'Walk-In Guest') as customer_name,
                COALESCE(NULLIF(r.customer_phone, ''), u.phone, '') as customer_phone,
                (SELECT GROUP_CONCAT(ri.qty || 'x ' || e.name || ' @ ' || ri.unit_price || ' MMK', '; ')
                 FROM rental_items ri JOIN equipment e ON e.id = ri.equipment_id
                 WHERE ri.rental_id = r.id) as items_summary
         FROM equipment_rentals r
         LEFT JOIN users u ON u.id = r.user_id
         WHERE r.start_time >= ? AND r.start_time <= ?
         ORDER BY r.start_time ASC`
      )
      .all(win.start, win.end) as Array<Record<string, unknown>>;

    const headers = [
      'Rental ID',
      'Booking ID',
      'Customer',
      'Phone',
      'Start Time',
      'End Time',
      'Hours',
      'Items (Historical Rate)',
      'Total Fee (MMK)',
      'Status',
      'Payment Status',
    ];
    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const r of rows) {
      lines.push(
        [
          `R${r.id}`,
          r.booking_id ? `B${r.booking_id}` : 'Standalone',
          r.customer_name,
          r.customer_phone,
          r.start_time,
          r.end_time,
          r.hours,
          r.items_summary ?? '',
          r.total_price,
          r.status,
          r.payment_status,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="sportsphere-equipment-${period}-${refDate}.csv"`
    );
    res.send(lines.join('\n'));
  });

  app.get('/api/admin/audit', requireAuth, requireRole('admin'), (_req, res) => {
    const logs = db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 120').all();
    res.json({ logs });
  });

  return app;
}
