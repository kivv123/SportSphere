import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

let dbInstance: DatabaseSync | null = null;

/**
 * Returns the singleton SQLite database connection with foreign keys and WAL enabled.
 */
export function getDb(dbPath?: string): DatabaseSync {
  if (dbInstance) return dbInstance;
  const resolved = dbPath ?? path.resolve(process.cwd(), 'sportsphere.db');
  const db = new DatabaseSync(resolved);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  initSchema(db);
  dbInstance = db;
  return db;
}

/**
 * Reset singleton (for isolated integration tests).
 */
export function setDbForTest(db: DatabaseSync): void {
  initSchema(db);
  dbInstance = db;
}

/**
 * Execute a callback inside an exclusive SQLite IMMEDIATE transaction
 * (equivalent to row-level SELECT ... FOR UPDATE serialization in MySQL).
 */
export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

/**
 * Create all 12 SportSphere relational tables and performance indexes.
 */
export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'staff', 'customer')) DEFAULT 'customer',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS courts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      sport_type TEXT NOT NULL CHECK (sport_type IN ('badminton', 'futsal', 'basketball', 'tennis', 'padel')),
      hourly_price REAL NOT NULL CHECK (hourly_price >= 0),
      open_time TEXT NOT NULL DEFAULT '06:00',
      close_time TEXT NOT NULL DEFAULT '22:00',
      status TEXT NOT NULL CHECK (status IN ('active', 'closed', 'maintenance')) DEFAULT 'active',
      notes TEXT NOT NULL DEFAULT '',
      updated_by_user_id INTEGER,
      updated_by_name TEXT NOT NULL DEFAULT '',
      status_updated_at TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resource_type TEXT NOT NULL DEFAULT 'court',
      court_id INTEGER NOT NULL,
      user_id INTEGER,
      walkin_name TEXT NOT NULL DEFAULT '',
      walkin_phone TEXT NOT NULL DEFAULT '',
      booked_by_user_id INTEGER,
      booking_source TEXT NOT NULL CHECK (booking_source IN ('online', 'walk_in', 'phone')) DEFAULT 'online',
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      base_price REAL NOT NULL,
      discount_pct REAL NOT NULL DEFAULT 0,
      total_price REAL NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'cancelled', 'completed', 'no_show')) DEFAULT 'confirmed',
      payment_status TEXT NOT NULL CHECK (payment_status IN ('paid', 'unpaid')) DEFAULT 'unpaid',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (court_id) REFERENCES courts(id) ON DELETE RESTRICT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
      FOREIGN KEY (booked_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_bookings_court_time ON bookings (court_id, start_time, end_time);
    CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings (user_id);

    CREATE TABLE IF NOT EXISTS membership_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      duration_days INTEGER NOT NULL CHECK (duration_days > 0),
      price REAL NOT NULL CHECK (price >= 0),
      discount_pct REAL NOT NULL CHECK (discount_pct >= 0 AND discount_pct <= 100),
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS memberships (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      plan_id INTEGER NOT NULL,
      start_date TEXT NOT NULL,
      expiry_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active', 'expired', 'cancelled')) DEFAULT 'active',
      assigned_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (plan_id) REFERENCES membership_plans(id) ON DELETE RESTRICT,
      FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships (user_id);

    CREATE TABLE IF NOT EXISTS equipment_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS equipment (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      sport_type TEXT NOT NULL DEFAULT 'general',
      total_qty INTEGER NOT NULL CHECK (total_qty >= 0),
      available_qty INTEGER NOT NULL CHECK (available_qty >= 0),
      damaged_qty INTEGER NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
      maintenance_qty INTEGER NOT NULL DEFAULT 0 CHECK (maintenance_qty >= 0),
      missing_qty INTEGER NOT NULL DEFAULT 0 CHECK (missing_qty >= 0),
      hourly_price REAL NOT NULL DEFAULT 0 CHECK (hourly_price >= 0),
      item_condition TEXT NOT NULL CHECK (item_condition IN ('excellent', 'good', 'fair', 'damaged')) DEFAULT 'good',
      notes TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (category_id) REFERENCES equipment_categories(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS equipment_rentals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      customer_name TEXT NOT NULL DEFAULT '',
      customer_phone TEXT NOT NULL DEFAULT '',
      booking_id INTEGER,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      hours INTEGER NOT NULL DEFAULT 1 CHECK (hours > 0),
      total_price REAL NOT NULL DEFAULT 0 CHECK (total_price >= 0),
      status TEXT NOT NULL CHECK (status IN ('Requested', 'Issued', 'Partially Returned', 'Returned', 'Overdue', 'Lost', 'Cancelled')) DEFAULT 'Requested',
      payment_status TEXT NOT NULL CHECK (payment_status IN ('paid', 'unpaid')) DEFAULT 'unpaid',
      issued_by INTEGER,
      issued_at TEXT,
      returned_at TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL,
      FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_rentals_user ON equipment_rentals (user_id);
    CREATE INDEX IF NOT EXISTS idx_rentals_booking ON equipment_rentals (booking_id);
    CREATE INDEX IF NOT EXISTS idx_rentals_window ON equipment_rentals (status, start_time, end_time);

    CREATE TABLE IF NOT EXISTS rental_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rental_id INTEGER NOT NULL,
      equipment_id INTEGER NOT NULL,
      qty INTEGER NOT NULL CHECK (qty > 0),
      unit_price REAL NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
      hours INTEGER NOT NULL DEFAULT 1 CHECK (hours > 0),
      subtotal REAL NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
      returned_qty INTEGER NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
      damaged_qty INTEGER NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
      missing_qty INTEGER NOT NULL DEFAULT 0 CHECK (missing_qty >= 0),
      return_condition TEXT NOT NULL DEFAULT '',
      condition_notes TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (rental_id) REFERENCES equipment_rentals(id) ON DELETE CASCADE,
      FOREIGN KEY (equipment_id) REFERENCES equipment(id) ON DELETE RESTRICT
    );

    CREATE INDEX IF NOT EXISTS idx_rental_items_rental ON rental_items (rental_id);
    CREATE INDEX IF NOT EXISTS idx_rental_items_equip ON rental_items (equipment_id);

    CREATE TABLE IF NOT EXISTS equipment_maintenance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      equipment_id INTEGER NOT NULL,
      rental_item_id INTEGER,
      issue_type TEXT NOT NULL CHECK (issue_type IN ('damaged', 'maintenance', 'missing')) DEFAULT 'maintenance',
      qty INTEGER NOT NULL CHECK (qty > 0),
      status TEXT NOT NULL CHECK (status IN ('open', 'in_progress', 'resolved')) DEFAULT 'open',
      notes TEXT NOT NULL DEFAULT '',
      reported_by INTEGER,
      resolved_by INTEGER,
      reported_at TEXT NOT NULL DEFAULT (datetime('now')),
      resolved_at TEXT,
      FOREIGN KEY (equipment_id) REFERENCES equipment(id) ON DELETE CASCADE,
      FOREIGN KEY (rental_item_id) REFERENCES rental_items(id) ON DELETE SET NULL,
      FOREIGN KEY (reported_by) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_equip_maint_equipment ON equipment_maintenance (equipment_id, status);

    CREATE TABLE IF NOT EXISTS equipment_rules (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      fee_mode TEXT NOT NULL CHECK (fee_mode IN ('free', 'per_item', 'per_hour')) DEFAULT 'per_hour',
      fee_amount REAL NOT NULL DEFAULT 2000 CHECK (fee_amount >= 0),
      max_loan_hours INTEGER NOT NULL DEFAULT 4 CHECK (max_loan_hours >= 1),
      max_items_per_customer INTEGER NOT NULL DEFAULT 5 CHECK (max_items_per_customer >= 1),
      updated_by INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS equipment_loans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      equipment_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      booking_id INTEGER,
      qty INTEGER NOT NULL CHECK (qty > 0),
      hourly_price REAL NOT NULL DEFAULT 0,
      hours INTEGER NOT NULL DEFAULT 1,
      total_price REAL NOT NULL DEFAULT 0,
      issued_by INTEGER,
      issued_at TEXT NOT NULL DEFAULT (datetime('now')),
      due_at TEXT NOT NULL,
      returned_at TEXT,
      status TEXT NOT NULL CHECK (status IN ('loaned', 'returned', 'overdue')) DEFAULT 'loaned',
      notes TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (equipment_id) REFERENCES equipment(id) ON DELETE RESTRICT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL,
      FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_loans_user ON equipment_loans (user_id);

    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      sport_type TEXT NOT NULL CHECK (sport_type IN ('badminton', 'futsal', 'basketball', 'tennis', 'padel')),
      coach_name TEXT NOT NULL,
      court_id INTEGER NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      max_places INTEGER NOT NULL CHECK (max_places > 0),
      price REAL NOT NULL CHECK (price >= 0),
      status TEXT NOT NULL CHECK (status IN ('scheduled', 'cancelled', 'completed')) DEFAULT 'scheduled',
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (court_id) REFERENCES courts(id) ON DELETE RESTRICT,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_classes_court_time ON classes (court_id, start_time, end_time);

    CREATE TABLE IF NOT EXISTS class_enrolments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      enrolled_at TEXT NOT NULL DEFAULT (datetime('now')),
      status TEXT NOT NULL CHECK (status IN ('enrolled', 'cancelled')) DEFAULT 'enrolled',
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE (class_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_enrolments_user ON class_enrolments (user_id);

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      user_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS login_attempts (
      email TEXT PRIMARY KEY,
      failed_count INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_attempt_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      csrf_token TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  migrateExistingSchema(db);
}

/**
 * Safely migrate existing SQLite databases to add nullable walk-in bookings
 * and equipment hourly pricing columns without losing existing records.
 */
function migrateExistingSchema(db: DatabaseSync): void {
  // 1. Migrate bookings if user_id is still NOT NULL or walkin_name is missing
  const bookingCols = db.prepare('PRAGMA table_info(bookings)').all() as Array<{
    name: string;
    notnull: number;
  }>;
  const userCol = bookingCols.find((c) => c.name === 'user_id');
  const hasWalkinName = bookingCols.some((c) => c.name === 'walkin_name');
  const hasWalkinPhone = bookingCols.some((c) => c.name === 'walkin_phone');

  if ((userCol && userCol.notnull === 1) || !hasWalkinName || !hasWalkinPhone) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE bookings_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          resource_type TEXT NOT NULL DEFAULT 'court',
          court_id INTEGER NOT NULL,
          user_id INTEGER,
          walkin_name TEXT NOT NULL DEFAULT '',
          walkin_phone TEXT NOT NULL DEFAULT '',
          booked_by_user_id INTEGER,
          booking_source TEXT NOT NULL CHECK (booking_source IN ('online', 'walk_in', 'phone')) DEFAULT 'online',
          start_time TEXT NOT NULL,
          end_time TEXT NOT NULL,
          base_price REAL NOT NULL,
          discount_pct REAL NOT NULL DEFAULT 0,
          total_price REAL NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'cancelled', 'completed', 'no_show')) DEFAULT 'confirmed',
          payment_status TEXT NOT NULL CHECK (payment_status IN ('paid', 'unpaid')) DEFAULT 'unpaid',
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (court_id) REFERENCES courts(id) ON DELETE RESTRICT,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
          FOREIGN KEY (booked_by_user_id) REFERENCES users(id) ON DELETE SET NULL
        );

        INSERT INTO bookings_migrated (
          id, resource_type, court_id, user_id, walkin_name, walkin_phone,
          booked_by_user_id, booking_source, start_time, end_time,
          base_price, discount_pct, total_price, status, payment_status, notes, created_at
        )
        SELECT
          id, resource_type, court_id, user_id,
          ${hasWalkinName ? "COALESCE(walkin_name, '')" : "''"},
          ${hasWalkinPhone ? "COALESCE(walkin_phone, '')" : "''"},
          booked_by_user_id, booking_source, start_time, end_time,
          base_price, discount_pct, total_price, status, payment_status, notes, created_at
        FROM bookings;

        DROP TABLE bookings;
        ALTER TABLE bookings_migrated RENAME TO bookings;
        CREATE INDEX IF NOT EXISTS idx_bookings_court_time ON bookings (court_id, start_time, end_time);
        CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings (user_id);
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // 2. Migrate courts for 'closed' status + updated_by manager tracking
  const courtMaster = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'courts'")
    .get() as { sql: string } | undefined;
  const courtCols = db.prepare('PRAGMA table_info(courts)').all() as Array<{ name: string }>;
  const hasClosedCheck = Boolean(courtMaster?.sql?.includes("'closed'"));
  const hasPadelCourtCheck = Boolean(courtMaster?.sql?.includes("'padel'"));
  const hasUpdatedByName = courtCols.some((c) => c.name === 'updated_by_name');
  const hasUpdatedByUserId = courtCols.some((c) => c.name === 'updated_by_user_id');
  const hasStatusUpdatedAt = courtCols.some((c) => c.name === 'status_updated_at');

  if (!hasClosedCheck || !hasPadelCourtCheck || !hasUpdatedByName || !hasUpdatedByUserId || !hasStatusUpdatedAt) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE courts_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          sport_type TEXT NOT NULL CHECK (sport_type IN ('badminton', 'futsal', 'basketball', 'tennis', 'padel')),
          hourly_price REAL NOT NULL CHECK (hourly_price >= 0),
          open_time TEXT NOT NULL DEFAULT '06:00',
          close_time TEXT NOT NULL DEFAULT '22:00',
          status TEXT NOT NULL CHECK (status IN ('active', 'closed', 'maintenance')) DEFAULT 'active',
          notes TEXT NOT NULL DEFAULT '',
          updated_by_user_id INTEGER,
          updated_by_name TEXT NOT NULL DEFAULT '',
          status_updated_at TEXT NOT NULL DEFAULT '',
          FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
        );

        INSERT INTO courts_migrated (
          id, name, sport_type, hourly_price, open_time, close_time, status, notes,
          updated_by_user_id, updated_by_name, status_updated_at
        )
        SELECT
          id, name, sport_type, hourly_price, open_time, close_time, status, notes,
          ${hasUpdatedByUserId ? 'updated_by_user_id' : '1'},
          ${hasUpdatedByName ? "COALESCE(NULLIF(updated_by_name, ''), 'U Kyaw Zin Htet')" : "'U Kyaw Zin Htet'"},
          ${hasStatusUpdatedAt ? "COALESCE(status_updated_at, '')" : "datetime('now')"}
        FROM courts;

        DROP TABLE courts;
        ALTER TABLE courts_migrated RENAME TO courts;
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  db.exec(`
    UPDATE courts
    SET updated_by_name = CASE WHEN id IN (1, 2, 3) THEN 'Ma Hnin Wai Lwin' WHEN id IN (4, 5, 7, 8) THEN 'Ko Aung Myo Thu' ELSE 'U Kyaw Zin Htet' END
    WHERE updated_by_name = '';
  `);

  // 3. Migrate equipment columns + categories + backfill seeded catalogue
  const eqCols = db.prepare('PRAGMA table_info(equipment)').all() as Array<{ name: string }>;
  if (!eqCols.some((c) => c.name === 'category_id')) {
    db.exec('ALTER TABLE equipment ADD COLUMN category_id INTEGER;');
  }
  if (!eqCols.some((c) => c.name === 'damaged_qty')) {
    db.exec('ALTER TABLE equipment ADD COLUMN damaged_qty INTEGER NOT NULL DEFAULT 0;');
  }
  if (!eqCols.some((c) => c.name === 'maintenance_qty')) {
    db.exec('ALTER TABLE equipment ADD COLUMN maintenance_qty INTEGER NOT NULL DEFAULT 0;');
  }
  if (!eqCols.some((c) => c.name === 'missing_qty')) {
    db.exec('ALTER TABLE equipment ADD COLUMN missing_qty INTEGER NOT NULL DEFAULT 0;');
  }
  if (!eqCols.some((c) => c.name === 'hourly_price')) {
    db.exec('ALTER TABLE equipment ADD COLUMN hourly_price REAL NOT NULL DEFAULT 0;');
  }
  if (!eqCols.some((c) => c.name === 'image_url')) {
    db.exec("ALTER TABLE equipment ADD COLUMN image_url TEXT NOT NULL DEFAULT '';");
  }
  if (!eqCols.some((c) => c.name === 'is_active')) {
    db.exec('ALTER TABLE equipment ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;');
  }
  if (!eqCols.some((c) => c.name === 'created_at')) {
    db.exec("ALTER TABLE equipment ADD COLUMN created_at TEXT NOT NULL DEFAULT '';");
  }

  db.exec(`
    INSERT OR IGNORE INTO equipment_categories (name, description, is_active) VALUES
      ('Rackets', 'Badminton and tennis rackets maintained at tournament tension', 1),
      ('Balls', 'Match-grade futsal balls and indoor basketballs', 1),
      ('Consumables', 'Feather shuttlecocks and pressurized tennis ball cans', 1),
      ('Apparel', 'Washed team training bibs and match jerseys', 1),
      ('Protective', 'Goalkeeper gloves and athletic joint braces', 1),
      ('Training', 'Agility cones, speed ladders, and ball hoppers', 1),
      ('Electronics', 'Shot clocks and digital scoring timers', 1),
      ('Accessories', 'Court gauges and tabletop scoreboards', 1),
      ('Safety', 'Reception first-aid and ice pack kits', 1);

    INSERT OR IGNORE INTO equipment_categories (name, description, is_active)
    SELECT DISTINCT TRIM(category), '', 1
    FROM equipment
    WHERE TRIM(category) <> '';

    UPDATE equipment
    SET category_id = (SELECT ec.id FROM equipment_categories ec WHERE LOWER(ec.name) = LOWER(equipment.category) LIMIT 1)
    WHERE category_id IS NULL;

    UPDATE equipment
    SET hourly_price = CASE
      WHEN category = 'Rackets' THEN 3000
      WHEN category = 'Consumables' THEN 3500
      WHEN category = 'Balls' THEN 2500
      WHEN category = 'Electronics' THEN 4000
      WHEN category = 'Training' THEN 2500
      WHEN category = 'Apparel' THEN 2000
      WHEN category = 'Protective' THEN 2000
      ELSE 1500
    END
    WHERE hourly_price = 0;

    UPDATE equipment
    SET image_url = CASE
      WHEN LOWER(name) LIKE '%shuttle%' THEN '/src/assets/images/eq_shuttlecock_tube_1795064225873.jpg'
      WHEN sport_type = 'badminton' THEN '/src/assets/images/eq_badminton_racket_1795064225680.jpg'
      WHEN sport_type = 'futsal' AND (category IN ('Apparel', 'Protective') OR LOWER(name) LIKE '%glove%' OR LOWER(name) LIKE '%bib%') THEN '/src/assets/images/eq_keeper_bibs_1795064228392.jpg'
      WHEN sport_type = 'futsal' THEN '/src/assets/images/eq_futsal_ball_1795064226762.jpg'
      WHEN sport_type = 'basketball' AND category = 'Electronics' THEN '/src/assets/images/eq_scoreboard_aid_1795064228123.jpg'
      WHEN sport_type = 'basketball' THEN '/src/assets/images/eq_basketball_kit_1795064227931.jpg'
      WHEN sport_type = 'tennis' THEN '/src/assets/images/eq_tennis_kit_1795064227806.jpg'
      WHEN category = 'Training' OR LOWER(name) LIKE '%cone%' OR LOWER(name) LIKE '%ladder%' THEN '/src/assets/images/eq_agility_gear_1795064227496.jpg'
      ELSE '/src/assets/images/eq_scoreboard_aid_1795064228123.jpg'
    END
    WHERE image_url = '';
  `);

  // 4. Migrate equipment_loans pricing columns + backfill into equipment_rentals & rental_items
  const loanCols = db.prepare('PRAGMA table_info(equipment_loans)').all() as Array<{ name: string }>;
  if (!loanCols.some((c) => c.name === 'hourly_price')) {
    db.exec('ALTER TABLE equipment_loans ADD COLUMN hourly_price REAL NOT NULL DEFAULT 0;');
  }
  if (!loanCols.some((c) => c.name === 'hours')) {
    db.exec('ALTER TABLE equipment_loans ADD COLUMN hours INTEGER NOT NULL DEFAULT 1;');
  }
  if (!loanCols.some((c) => c.name === 'total_price')) {
    db.exec('ALTER TABLE equipment_loans ADD COLUMN total_price REAL NOT NULL DEFAULT 0;');
  }

  db.exec(`
    UPDATE equipment_loans
    SET
      hourly_price = COALESCE((SELECT e.hourly_price FROM equipment e WHERE e.id = equipment_loans.equipment_id), 0),
      hours = CASE WHEN hours <= 0 THEN 1 ELSE hours END,
      total_price = qty * (CASE WHEN hours <= 0 THEN 1 ELSE hours END) * COALESCE((SELECT e.hourly_price FROM equipment e WHERE e.id = equipment_loans.equipment_id), 0)
    WHERE total_price = 0 AND hourly_price = 0;
  `);

  const rentalCnt = (db.prepare('SELECT COUNT(*) as cnt FROM equipment_rentals').get() as { cnt: number }).cnt;
  const legacyLoanCnt = (db.prepare('SELECT COUNT(*) as cnt FROM equipment_loans').get() as { cnt: number }).cnt;

  if (rentalCnt === 0 && legacyLoanCnt > 0) {
    const legacyRows = db
      .prepare(
        `SELECT l.*, u.full_name as u_name, u.phone as u_phone, e.hourly_price as e_price
         FROM equipment_loans l
         JOIN equipment e ON e.id = l.equipment_id
         LEFT JOIN users u ON u.id = l.user_id
         ORDER BY l.id ASC`
      )
      .all() as Array<{
      id: number;
      equipment_id: number;
      user_id: number;
      booking_id: number | null;
      qty: number;
      hourly_price: number;
      hours: number;
      total_price: number;
      issued_by: number | null;
      issued_at: string;
      due_at: string;
      returned_at: string | null;
      status: string;
      notes: string;
      u_name: string | null;
      u_phone: string | null;
      e_price: number;
    }>;

    const insRental = db.prepare(`
      INSERT INTO equipment_rentals (
        user_id, customer_name, customer_phone, booking_id, start_time, end_time,
        hours, total_price, status, payment_status, issued_by, issued_at, returned_at, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insItem = db.prepare(`
      INSERT INTO rental_items (
        rental_id, equipment_id, qty, unit_price, hours, subtotal,
        returned_qty, damaged_qty, missing_qty, return_condition, condition_notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, '')
    `);

    for (const row of legacyRows) {
      const mappedStatus =
        row.status === 'returned'
          ? 'Returned'
          : row.status === 'overdue'
            ? 'Overdue'
            : 'Issued';
      const hrs = Math.max(1, Number(row.hours) || 1);
      const unitPrice = row.hourly_price > 0 ? row.hourly_price : row.e_price;
      const total = row.total_price > 0 ? row.total_price : row.qty * hrs * unitPrice;
      const rRes = insRental.run(
        row.user_id,
        row.u_name ?? 'Customer',
        row.u_phone ?? '',
        row.booking_id,
        row.issued_at,
        row.due_at,
        hrs,
        total,
        mappedStatus,
        mappedStatus === 'Returned' ? 'paid' : 'unpaid',
        row.issued_by,
        row.issued_at,
        row.returned_at,
        row.notes ?? '',
        row.issued_at
      );
      const rentalId = Number(rRes.lastInsertRowid);
      insItem.run(
        rentalId,
        row.equipment_id,
        row.qty,
        unitPrice,
        hrs,
        total,
        mappedStatus === 'Returned' ? row.qty : 0,
        mappedStatus === 'Returned' ? 'good' : ''
      );
    }
  }

  // 5. Migrate equipment_rentals status CHECK ('Reserved' -> 'Requested', add 'Lost')
  const rentalMaster = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'equipment_rentals'")
    .get() as { sql: string } | undefined;

  if (
    rentalMaster?.sql &&
    (!rentalMaster.sql.includes("'Requested'") || !rentalMaster.sql.includes("'Lost'"))
  ) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE equipment_rentals_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER,
          customer_name TEXT NOT NULL DEFAULT '',
          customer_phone TEXT NOT NULL DEFAULT '',
          booking_id INTEGER,
          start_time TEXT NOT NULL,
          end_time TEXT NOT NULL,
          hours INTEGER NOT NULL DEFAULT 1 CHECK (hours > 0),
          total_price REAL NOT NULL DEFAULT 0 CHECK (total_price >= 0),
          status TEXT NOT NULL CHECK (status IN ('Requested', 'Issued', 'Partially Returned', 'Returned', 'Overdue', 'Lost', 'Cancelled')) DEFAULT 'Requested',
          payment_status TEXT NOT NULL CHECK (payment_status IN ('paid', 'unpaid')) DEFAULT 'unpaid',
          issued_by INTEGER,
          issued_at TEXT,
          returned_at TEXT,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
          FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL,
          FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE SET NULL
        );

        INSERT INTO equipment_rentals_migrated (
          id, user_id, customer_name, customer_phone, booking_id, start_time, end_time,
          hours, total_price, status, payment_status, issued_by, issued_at, returned_at, notes, created_at
        )
        SELECT
          id, user_id, customer_name, customer_phone, booking_id, start_time, end_time,
          hours, total_price,
          CASE WHEN status = 'Reserved' THEN 'Requested' ELSE status END,
          payment_status, issued_by, issued_at, returned_at, notes, created_at
        FROM equipment_rentals;

        DROP TABLE equipment_rentals;
        ALTER TABLE equipment_rentals_migrated RENAME TO equipment_rentals;
        CREATE INDEX IF NOT EXISTS idx_rentals_user ON equipment_rentals (user_id);
        CREATE INDEX IF NOT EXISTS idx_rentals_booking ON equipment_rentals (booking_id);
        CREATE INDEX IF NOT EXISTS idx_rentals_window ON equipment_rentals (status, start_time, end_time);
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // 6. Migrate classes CHECK constraint to allow 'padel'
  const classesMaster = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'classes'")
    .get() as { sql: string } | undefined;
  if (classesMaster?.sql && !classesMaster.sql.includes("'padel'")) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE classes_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          sport_type TEXT NOT NULL CHECK (sport_type IN ('badminton', 'futsal', 'basketball', 'tennis', 'padel')),
          coach_name TEXT NOT NULL,
          court_id INTEGER NOT NULL,
          start_time TEXT NOT NULL,
          end_time TEXT NOT NULL,
          max_places INTEGER NOT NULL CHECK (max_places > 0),
          price REAL NOT NULL CHECK (price >= 0),
          status TEXT NOT NULL CHECK (status IN ('scheduled', 'cancelled', 'completed')) DEFAULT 'scheduled',
          created_by INTEGER,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (court_id) REFERENCES courts(id) ON DELETE RESTRICT,
          FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
        );

        INSERT INTO classes_migrated (
          id, title, sport_type, coach_name, court_id, start_time, end_time, max_places, price, status, created_by, created_at
        )
        SELECT id, title, sport_type, coach_name, court_id, start_time, end_time, max_places, price, status, created_by, created_at
        FROM classes;

        DROP TABLE classes;
        ALTER TABLE classes_migrated RENAME TO classes;
        CREATE INDEX IF NOT EXISTS idx_classes_court_time ON classes (court_id, start_time, end_time);
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  db.exec(`
    INSERT OR IGNORE INTO equipment_rules (id, fee_mode, fee_amount, max_loan_hours, max_items_per_customer)
    VALUES (1, 'per_hour', 2000, 4, 5);
  `);
}

/**
 * Append an immutable audit trail entry.
 */
export function writeAuditLog(
  db: DatabaseSync,
  userId: number | null,
  userName: string,
  action: string,
  entityType: string,
  entityId: number | null,
  details: string
): void {
  db.prepare(`
    INSERT INTO audit_log (user_id, user_name, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(userId, userName, action, entityType, entityId, details);
}
