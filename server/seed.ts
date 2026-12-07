import type { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './security';

function formatDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return d;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Seeds SportSphere with realistic Yangon sports complex data if the users table is empty.
 * Includes: 1 admin, 2 staff, 15 customers, 15 courts across 4 sports (5 badminton, 4 futsal [1 indoor + 3 outdoor], 3 tennis, 3 padel), 3 membership plans,
 * 22 equipment items, 6 classes, ~170 bookings, loans, and audit logs.
 */
export function seedDatabaseIfEmpty(db: DatabaseSync): void {
  const existing = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (existing.cnt > 0) return;

  const now = new Date();
  const todayStr = formatDate(now);

  const adminPass = hashPassword('Admin@123');
  const staffPass = hashPassword('Staff@123');
  const custPass = hashPassword('Customer@123');

  db.exec('BEGIN IMMEDIATE;');
  try {
    // 1. Users: 1 Admin, 2 Staff, 15 Customers (fake Yangon names & +95 9 000 ... phone numbers)
    const insertUser = db.prepare(`
      INSERT INTO users (full_name, email, phone, password_hash, role, is_active)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    insertUser.run('U Kyaw Zin Htet', 'admin@sportsphere.mm', '+95 9 000 1001', adminPass, 'admin', 1);
    insertUser.run('Ma Hnin Wai Lwin', 'staff1@sportsphere.mm', '+95 9 000 2001', staffPass, 'staff', 1);
    insertUser.run('Ko Aung Myo Thu', 'staff2@sportsphere.mm', '+95 9 000 2002', staffPass, 'staff', 1);

    const customerNames = [
      'Min Khant Aung',
      'Su Myat Noe',
      'Thura Lin Htet',
      'Aye Chan Moe',
      'Zayar Phyo',
      'May Thu Kyaw',
      'Htet Naing Oo',
      'Khin Yadanar',
      'Pyae Sone Tun',
      'Nway Nway Aung',
      'Hein Min Latt',
      'Chaw Su Hlaing',
      'Kaung Myat Kyaw',
      'Ei Thandar Win',
      'Ye Yint Naing',
    ];

    customerNames.forEach((name, idx) => {
      const num = idx + 1;
      insertUser.run(
        name,
        `customer${num}@sportsphere.mm`,
        `+95 9 000 ${String(3000 + num)}`,
        custPass,
        'customer',
        1
      );
    });

    // 2. Courts: 15 fields (5 badminton, 1 indoor futsal + 3 outdoor futsal, 3 tennis, 3 padel)
    const insertCourt = db.prepare(`
      INSERT INTO courts (
        name, sport_type, hourly_price, open_time, close_time, status, notes,
        updated_by_user_id, updated_by_name, status_updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertCourt.run('Badminton Court A', 'badminton', 12000, '06:00', '22:00', 'active', 'BWF-grade cushioned PVC mat, LED anti-glare lighting', 2, 'Ma Hnin Wai Lwin', `${todayStr} 06:00:00`);
    insertCourt.run('Badminton Court B', 'badminton', 12000, '06:00', '22:00', 'active', 'Tournament net setup, cooling ventilation', 2, 'Ma Hnin Wai Lwin', `${todayStr} 06:00:00`);
    insertCourt.run('Futsal Pitch 1 (Indoor)', 'futsal', 45000, '06:00', '22:00', 'active', '5-a-side FIFA quality synthetic turf, sheltered indoor roof', 2, 'Ma Hnin Wai Lwin', `${todayStr} 06:00:00`);
    insertCourt.run('Futsal Pitch 2 (Outdoor)', 'futsal', 38000, '06:00', '22:00', 'active', '5-a-side outdoor turf with high-output floodlights', 3, 'Ko Aung Myo Thu', `${todayStr} 06:05:00`);
    insertCourt.run('Padel Court 1', 'padel', 24000, '06:00', '22:00', 'active', 'Panoramic tempered glass enclosure, pro blue mondo turf', 3, 'Ko Aung Myo Thu', `${todayStr} 06:05:00`);
    insertCourt.run('Padel Court 2', 'padel', 24000, '06:00', '22:00', 'active', 'Panoramic tempered glass enclosure, floodlit doubles court', 1, 'U Kyaw Zin Htet', `${todayStr} 06:15:00`);
    insertCourt.run('Tennis Court 1', 'tennis', 18000, '06:00', '22:00', 'active', 'Acrylic hardcourt surface, shaded player bench', 3, 'Ko Aung Myo Thu', `${todayStr} 06:10:00`);
    insertCourt.run('Tennis Court 2', 'tennis', 18000, '06:00', '22:00', 'active', 'Acrylic hardcourt surface, evening floodlights', 3, 'Ko Aung Myo Thu', `${todayStr} 06:10:00`);
    insertCourt.run('Badminton Court C', 'badminton', 12000, '06:00', '22:00', 'active', 'BWF-grade cushioned PVC mat, acoustic baffle ceiling', 2, 'Ma Hnin Wai Lwin', `${todayStr} 06:00:00`);
    insertCourt.run('Badminton Court D', 'badminton', 12000, '06:00', '22:00', 'active', 'Club doubles court with court-side seating', 2, 'Ma Hnin Wai Lwin', `${todayStr} 06:00:00`);
    insertCourt.run('Badminton Court E', 'badminton', 12000, '06:00', '22:00', 'active', 'Training & match court with LED anti-glare lights', 2, 'Ma Hnin Wai Lwin', `${todayStr} 06:00:00`);
    insertCourt.run('Futsal Pitch 3 (Outdoor)', 'futsal', 38000, '06:00', '22:00', 'active', '5-a-side outdoor synthetic turf, corner floodlights', 3, 'Ko Aung Myo Thu', `${todayStr} 06:05:00`);
    insertCourt.run('Futsal Pitch 4 (Outdoor)', 'futsal', 38000, '06:00', '22:00', 'active', '5-a-side outdoor turf with spectator sideline', 3, 'Ko Aung Myo Thu', `${todayStr} 06:05:00`);
    insertCourt.run('Tennis Court 3', 'tennis', 18000, '06:00', '22:00', 'active', 'Acrylic hardcourt surface, training baseline markings', 3, 'Ko Aung Myo Thu', `${todayStr} 06:10:00`);
    insertCourt.run('Padel Court 3', 'padel', 24000, '06:00', '22:00', 'active', 'Panoramic glass padel court, overhead canopy lighting', 1, 'U Kyaw Zin Htet', `${todayStr} 06:15:00`);

    // 3. Membership Plans: 3 plans
    const insertPlan = db.prepare(`
      INSERT INTO membership_plans (name, duration_days, price, discount_pct, description, is_active)
      VALUES (?, ?, ?, ?, ?, 1)
    `);
    insertPlan.run('Shuttle & Rally Monthly', 30, 45000, 15, '15% automatic discount on all court bookings for 30 days.');
    insertPlan.run('Club Pro Quarterly', 90, 115000, 20, '20% court discount plus priority class enrolment for 90 days.');
    insertPlan.run('Annual All-Access', 365, 380000, 25, '25% discount year-round across all badminton, futsal, tennis & padel courts.');

    // 4. Memberships (active, expiring in <= 14 days, and 1 expired for testing)
    const insertMembership = db.prepare(`
      INSERT INTO memberships (user_id, plan_id, start_date, expiry_date, status, assigned_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    // Customer 1 (id=4): active Annual plan (25% discount)
    insertMembership.run(4, 3, formatDate(addDays(now, -60)), formatDate(addDays(now, 305)), 'active', 2);
    // Customer 2 (id=5): active Monthly expiring in 5 days (appears in 14-day expiring alert)
    insertMembership.run(5, 1, formatDate(addDays(now, -25)), formatDate(addDays(now, 5)), 'active', 2);
    // Customer 3 (id=6): active Quarterly expiring in 11 days (appears in 14-day expiring alert)
    insertMembership.run(6, 2, formatDate(addDays(now, -79)), formatDate(addDays(now, 11)), 'active', 2);
    // Customer 4 (id=7): expired plan (gets 0% discount)
    insertMembership.run(7, 1, formatDate(addDays(now, -45)), formatDate(addDays(now, -15)), 'expired', 2);
    // Customer 5 (id=8): active Quarterly
    insertMembership.run(8, 2, formatDate(addDays(now, -20)), formatDate(addDays(now, 70)), 'active', 3);
    // Customer 6 (id=9): active Monthly expiring in 2 days
    insertMembership.run(9, 1, formatDate(addDays(now, -28)), formatDate(addDays(now, 2)), 'active', 3);

    // 5. Equipment Categories & 20 Equipment Items
    const insertCategory = db.prepare(`
      INSERT OR IGNORE INTO equipment_categories (name, description, is_active)
      VALUES (?, ?, 1)
    `);
    const selectCategoryId = db.prepare('SELECT id FROM equipment_categories WHERE name = ?');
    const categoryNames: Array<[string, string]> = [
      ['Rackets', 'Badminton and tennis rackets maintained at tournament tension'],
      ['Balls', 'Match-grade futsal balls and indoor basketballs'],
      ['Consumables', 'Feather shuttlecocks and pressurized tennis ball cans'],
      ['Apparel', 'Washed team training bibs and match jerseys'],
      ['Protective', 'Goalkeeper gloves and athletic joint braces'],
      ['Training', 'Agility cones, speed ladders, and ball hoppers'],
      ['Electronics', 'Shot clocks and digital scoring timers'],
      ['Accessories', 'Court gauges and tabletop scoreboards'],
      ['Safety', 'Reception first-aid and ice pack kits'],
    ];
    const catIdByName = new Map<string, number>();
    categoryNames.forEach(([cName, cDesc]) => {
      insertCategory.run(cName, cDesc);
      const row = selectCategoryId.get(cName) as { id: number } | undefined;
      if (row) catIdByName.set(cName, row.id);
    });

    const insertEquip = db.prepare(`
      INSERT INTO equipment (
        category_id, name, category, sport_type, total_qty, available_qty,
        damaged_qty, maintenance_qty, missing_qty, hourly_price, item_condition, notes, image_url, is_active
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    const equipRows: Array<[string, string, string, number, number, number, number, number, number, string, string, string]> = [
      ['Yonex Astrox Training Racket', 'Rackets', 'badminton', 12, 10, 0, 0, 0, 3000, 'excellent', 'Strung at 24 lbs', '/src/assets/images/eq_badminton_racket_1795064225680.jpg'],
      ['Li-Ning Feather Shuttlecock Tube (12pc)', 'Consumables', 'badminton', 20, 20, 0, 0, 0, 4000, 'excellent', 'Speed 77', '/src/assets/images/eq_shuttlecock_tube_1795064225873.jpg'],
      ['Badminton Carbon Pro Racket', 'Rackets', 'badminton', 8, 7, 0, 0, 0, 3500, 'good', 'Grip refreshed weekly', '/src/assets/images/eq_badminton_racket_1795064225680.jpg'],
      ['Badminton Net Tension Gauge', 'Accessories', 'badminton', 2, 2, 0, 0, 0, 1500, 'good', 'Staff kit', '/src/assets/images/eq_badminton_racket_1795064225680.jpg'],
      ['Mikasa Size 4 Futsal Ball', 'Balls', 'futsal', 10, 7, 1, 0, 0, 2500, 'good', 'Low-bounce match ball', '/src/assets/images/eq_futsal_ball_1795064226762.jpg'],
      ['Goalkeeper Padded Gloves (Pair)', 'Protective', 'futsal', 6, 5, 0, 0, 0, 2000, 'good', 'Sizes M and L', '/src/assets/images/eq_keeper_bibs_1795064228392.jpg'],
      ['Team Training Bibs (Set of 10 - Lime)', 'Apparel', 'futsal', 6, 6, 0, 0, 0, 2000, 'excellent', 'Washed after each use', '/src/assets/images/eq_keeper_bibs_1795064228392.jpg'],
      ['Team Training Bibs (Set of 10 - Orange)', 'Apparel', 'futsal', 6, 6, 0, 0, 0, 2000, 'excellent', 'Washed after each use', '/src/assets/images/eq_keeper_bibs_1795064228392.jpg'],
      ['Spalding TF-1000 Basketball (Size 7)', 'Balls', 'basketball', 10, 9, 0, 0, 0, 3000, 'excellent', 'Indoor composite leather', '/src/assets/images/eq_basketball_kit_1795064227931.jpg'],
      ['Molten GG7X Match Basketball', 'Balls', 'basketball', 6, 6, 0, 0, 0, 3000, 'good', 'FIBA approved', '/src/assets/images/eq_basketball_kit_1795064227931.jpg'],
      ['Portable Shot Clock Timer', 'Electronics', 'basketball', 2, 2, 0, 0, 0, 4500, 'excellent', 'Rechargeable', '/src/assets/images/eq_scoreboard_aid_1795064228123.jpg'],
      ['Basketball Ankle Brace Pair', 'Protective', 'basketball', 4, 4, 0, 0, 0, 2000, 'fair', 'Velcro straps', '/src/assets/images/eq_basketball_kit_1795064227931.jpg'],
      ['Wilson Blade 100 Tennis Racket', 'Rackets', 'tennis', 8, 6, 0, 1, 0, 3500, 'good', 'Grip size L2 (1 unit restringing)', '/src/assets/images/eq_tennis_kit_1795064227806.jpg'],
      ['Head Tour Tennis Racket', 'Rackets', 'tennis', 6, 6, 0, 0, 0, 3500, 'excellent', 'All-court frame', '/src/assets/images/eq_tennis_kit_1795064227806.jpg'],
      ['Penn Championship Tennis Ball Can (3pc)', 'Consumables', 'tennis', 24, 24, 0, 0, 0, 3000, 'excellent', 'Pressurized', '/src/assets/images/eq_tennis_kit_1795064227806.jpg'],
      ['Ball Hopper Basket (75-ball)', 'Training', 'tennis', 3, 3, 0, 0, 0, 2500, 'good', 'Folding legs', '/src/assets/images/eq_tennis_kit_1795064227806.jpg'],
      ['Agility Training Cones (Set of 20)', 'Training', 'general', 8, 7, 0, 0, 1, 2500, 'good', 'High-vis orange (1 set written off lost)', '/src/assets/images/eq_agility_gear_1795064227496.jpg'],
      ['Speed Ladder (6m)', 'Training', 'general', 4, 4, 0, 0, 0, 2500, 'excellent', 'Flat rungs', '/src/assets/images/eq_agility_gear_1795064227496.jpg'],
      ['Digital Match Scoreboard Flip', 'Accessories', 'general', 4, 4, 0, 0, 0, 2000, 'good', 'Tabletop', '/src/assets/images/eq_scoreboard_aid_1795064228123.jpg'],
      ['First-Aid Ice Pack Kit', 'Safety', 'general', 6, 6, 0, 0, 0, 1500, 'excellent', 'Kept at reception desk', '/src/assets/images/eq_scoreboard_aid_1795064228123.jpg'],
      ['Babolat Technical Padel Racket', 'Rackets', 'padel', 10, 10, 0, 0, 0, 3500, 'excellent', 'Carbon face with wrist strap', '/src/assets/images/eq_padel_kit_1796033363981.jpg'],
      ['Head Padel Pro S Ball Can (3pc)', 'Consumables', 'padel', 18, 18, 0, 0, 0, 3000, 'excellent', 'Pressurized padel balls', '/src/assets/images/eq_padel_kit_1796033363981.jpg'],
    ];
    for (const [name, cat, sport, total, avail, dmg, maint, miss, price, cond, notes, img] of equipRows) {
      insertEquip.run(
        catIdByName.get(cat) ?? 1,
        name,
        cat,
        sport,
        total,
        avail,
        dmg,
        maint,
        miss,
        price,
        cond,
        notes,
        img
      );
    }

    // 6. Classes: 6 scheduled classes over the next 7 days
    const insertClass = db.prepare(`
      INSERT INTO classes (title, sport_type, coach_name, court_id, start_time, end_time, max_places, price, status, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?)
    `);

    const d1 = formatDate(addDays(now, 1));
    const d2 = formatDate(addDays(now, 2));
    const d3 = formatDate(addDays(now, 3));
    const d4 = formatDate(addDays(now, 4));
    const d5 = formatDate(addDays(now, 5));
    const d6 = formatDate(addDays(now, 6));

    insertClass.run('Junior Badminton Footwork Clinic', 'badminton', 'Coach Zaw Win Naing', 1, `${d1} 16:00:00`, `${d1} 17:00:00`, 8, 8000, 2);
    insertClass.run('Yangon Evening Futsal Drills', 'futsal', 'Coach Kyaw Soe Moe', 3, `${d2} 18:00:00`, `${d2} 19:00:00`, 12, 10000, 2);
    insertClass.run('Padel Doubles Tactics Clinic', 'padel', 'Coach Phyo Wai Yan', 5, `${d3} 17:00:00`, `${d3} 18:00:00`, 8, 11000, 3);
    insertClass.run('Morning Cardio Tennis', 'tennis', 'Coach Su Hlaing', 7, `${d4} 07:00:00`, `${d4} 08:00:00`, 6, 12000, 2);
    insertClass.run('Doubles Smash & Net Play', 'badminton', 'Coach Zaw Win Naing', 2, `${d5} 18:00:00`, `${d5} 19:00:00`, 4, 9500, 3);
    insertClass.run('Weekend Youth Futsal Academy', 'futsal', 'Coach Kyaw Soe Moe', 4, `${d6} 09:00:00`, `${d6} 10:00:00`, 14, 8500, 2);

    // Enrolments (make class #5 full with 4/4 enrolments, plus enrol customer1 in class #1)
    const insertEnrol = db.prepare(`
      INSERT INTO class_enrolments (class_id, user_id, status) VALUES (?, ?, 'enrolled')
    `);
    insertEnrol.run(1, 4);
    insertEnrol.run(1, 5);
    insertEnrol.run(1, 6);
    insertEnrol.run(2, 4);
    insertEnrol.run(2, 8);
    insertEnrol.run(3, 9);
    insertEnrol.run(3, 10);
    // Class 5 (Doubles Smash & Net Play, max_places = 4) -> Full!
    insertEnrol.run(5, 5);
    insertEnrol.run(5, 6);
    insertEnrol.run(5, 7);
    insertEnrol.run(5, 8);

    // 7. Bookings: ~170 bookings across 2026-11-25 through 2026-12-30
    const insertBooking = db.prepare(`
      INSERT INTO bookings (
        resource_type, court_id, user_id, booked_by_user_id, booking_source,
        start_time, end_time, base_price, discount_pct, total_price,
        status, payment_status, notes, created_at
      ) VALUES ('court', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const courtPrices: Record<number, number> = {
      1: 12000,
      2: 12000,
      3: 45000,
      4: 38000,
      5: 24000,
      6: 24000,
      7: 18000,
      8: 18000,
      9: 12000,
      10: 12000,
      11: 12000,
      12: 38000,
      13: 38000,
      14: 18000,
      15: 24000,
    };
    const activeCourtIds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
    const peakHours = [7, 8, 17, 18, 19, 20, 21];

    const usedSlots = new Set<string>();
    // Reserve scheduled class slots in usedSlots so bookings never clash
    const classSlots: Array<[number, string, number]> = [
      [1, d1, 16],
      [3, d2, 18],
      [5, d3, 17],
      [7, d4, 7],
      [2, d5, 18],
      [4, d6, 9],
    ];
    for (const [cId, dt, hr] of classSlots) {
      usedSlots.add(`${cId}-${dt}-${hr}`);
    }

    let createdCount = 0;

    // Past completed / cancelled / no-show bookings within 2026-11-25 .. 2026-11-29
    const pastWindowDates = [
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
    ];

    for (let i = 0; i < 145; i++) {
      const dateStr = pastWindowDates[i % pastWindowDates.length];
      const courtId = activeCourtIds[i % activeCourtIds.length];
      let hour = peakHours[(i * 3 + Math.floor(i / 7)) % peakHours.length];
      let key = `${courtId}-${dateStr}-${hour}`;
      while (usedSlots.has(key)) {
        hour = 6 + ((hour + 1 - 6) % 15);
        key = `${courtId}-${dateStr}-${hour}`;
      }
      usedSlots.add(key);

      const userId = 4 + (i % 15);
      const basePrice = courtPrices[courtId];
      const discountPct = userId === 4 ? 25 : userId === 5 || userId === 9 ? 15 : userId === 6 || userId === 8 ? 20 : 0;
      const totalPrice = Math.round(basePrice * (1 - discountPct / 100));

      const mod = i % 14;
      const status = mod === 0 ? 'cancelled' : mod === 1 ? 'no_show' : 'completed';
      const paymentStatus = status === 'cancelled' || status === 'no_show' ? 'unpaid' : 'paid';
      const source = i % 5 === 0 ? 'walk_in' : i % 7 === 0 ? 'phone' : 'online';
      const bookedBy = source === 'online' ? userId : 2;

      insertBooking.run(
        courtId,
        userId,
        bookedBy,
        source,
        `${dateStr} ${pad2(hour)}:00:00`,
        `${dateStr} ${pad2(hour + 1)}:00:00`,
        basePrice,
        discountPct,
        totalPrice,
        status,
        paymentStatus,
        source === 'walk_in' ? 'Walk-in reception booking' : '',
        `${dateStr} ${pad2(Math.max(6, hour - 2))}:15:00`
      );
      createdCount++;
    }

    // Active day bookings (within 2026-11-25 .. 2026-12-30; defaults to todayStr when inside window, else 2026-11-30)
    const activeBookingDate =
      todayStr >= '2026-11-25' && todayStr <= '2026-12-30' ? todayStr : '2026-11-30';
    const todaySlots: Array<[number, number, number, string, string, string]> = [
      [1, 4, 18, 'confirmed', 'paid', 'online'],
      [1, 5, 19, 'confirmed', 'unpaid', 'walk_in'],
      [2, 6, 18, 'pending', 'unpaid', 'phone'],
      [3, 8, 19, 'confirmed', 'paid', 'online'],
      [4, 9, 20, 'confirmed', 'unpaid', 'online'],
      [5, 10, 17, 'completed', 'paid', 'walk_in'],
      [7, 11, 8, 'completed', 'paid', 'online'],
      [8, 12, 18, 'confirmed', 'paid', 'online'],
    ];

    let todayCust1BookingId: number | null = null;
    for (const [courtId, userId, hour, status, paymentStatus, source] of todaySlots) {
      usedSlots.add(`${courtId}-${activeBookingDate}-${hour}`);
      const basePrice = courtPrices[courtId];
      const discountPct = userId === 4 ? 25 : userId === 5 || userId === 9 ? 15 : userId === 6 || userId === 8 ? 20 : 0;
      const totalPrice = Math.round(basePrice * (1 - discountPct / 100));
      const todayNote =
        courtId === 3 && userId === 8
          ? 'Need 1 futsal match ball and 12 lime training bibs at check-in'
          : '';
      const bRes = insertBooking.run(
        courtId,
        userId,
        source === 'online' ? userId : 2,
        source,
        `${activeBookingDate} ${pad2(hour)}:00:00`,
        `${activeBookingDate} ${pad2(hour + 1)}:00:00`,
        basePrice,
        discountPct,
        totalPrice,
        status,
        paymentStatus,
        todayNote,
        `${activeBookingDate} 06:30:00`
      );
      if (courtId === 1 && userId === 4 && hour === 18) {
        todayCust1BookingId = Number(bRes.lastInsertRowid);
      }
      createdCount++;
    }

    // Upcoming bookings across December 1 – December 30, 2026
    const upcomingSlots: Array<[number, number, string, number, string, string]> = [
      [1, 4, '2026-12-01', 18, 'confirmed', 'paid'],
      [3, 4, '2026-12-03', 19, 'confirmed', 'unpaid'],
      [1, 5, '2026-12-01', 19, 'confirmed', 'paid'],
      [2, 7, '2026-12-01', 18, 'confirmed', 'unpaid'],
      [3, 8, '2026-12-01', 20, 'confirmed', 'paid'],
      [5, 13, '2026-12-02', 18, 'pending', 'unpaid'],
      [7, 14, '2026-12-02', 17, 'confirmed', 'paid'],
      [4, 9, '2026-12-04', 18, 'confirmed', 'paid'],
      [5, 11, '2026-12-05', 20, 'pending', 'unpaid'],
      [8, 15, '2026-12-07', 17, 'confirmed', 'paid'],
      [1, 6, '2026-12-09', 19, 'confirmed', 'paid'],
      [2, 12, '2026-12-12', 18, 'confirmed', 'unpaid'],
      [4, 7, '2026-12-16', 20, 'confirmed', 'paid'],
      [7, 10, '2026-12-19', 16, 'pending', 'unpaid'],
      [3, 14, '2026-12-22', 18, 'confirmed', 'paid'],
      [5, 8, '2026-12-26', 19, 'confirmed', 'paid'],
      [8, 5, '2026-12-30', 17, 'confirmed', 'unpaid'],
    ];
    for (const [courtId, userId, dateStr, hour, status, paymentStatus] of upcomingSlots) {
      let assignedHour = hour;
      while (usedSlots.has(`${courtId}-${dateStr}-${assignedHour}`)) {
        assignedHour = 6 + ((assignedHour + 1 - 6) % 15);
      }
      usedSlots.add(`${courtId}-${dateStr}-${assignedHour}`);
      const basePrice = courtPrices[courtId];
      const discountPct = userId === 4 ? 25 : userId === 5 ? 15 : userId === 8 ? 20 : 0;
      const totalPrice = Math.round(basePrice * (1 - discountPct / 100));
      const upcomingNote =
        courtId === 1 && userId === 4 && dateStr === '2026-12-01'
          ? 'I need 2 Yonex rackets and 1 shuttlecock tube prepared at reception'
          : courtId === 7 && userId === 14 && dateStr === '2026-12-02'
            ? 'I need 2 Wilson tennis rackets'
            : '';
      insertBooking.run(
        courtId,
        userId,
        userId,
        'online',
        `${dateStr} ${pad2(assignedHour)}:00:00`,
        `${dateStr} ${pad2(assignedHour + 1)}:00:00`,
        basePrice,
        discountPct,
        totalPrice,
        status,
        paymentStatus,
        upcomingNote,
        `${activeBookingDate} 08:00:00`
      );
      createdCount++;
    }

    // 7b. Default Admin Equipment Loan Rules
    db.prepare(`
      INSERT OR REPLACE INTO equipment_rules (
        id, fee_mode, fee_amount, max_loan_hours, max_items_per_customer, updated_by, updated_at
      ) VALUES (1, 'per_hour', 2000, 4, 5, 1, ?)
    `).run(`${todayStr} 06:00:00`);

    // 8. Equipment Rentals, Rental Items (preserving historical prices), and Maintenance Tickets
    const insertRental = db.prepare(`
      INSERT INTO equipment_rentals (
        user_id, customer_name, customer_phone, booking_id, start_time, end_time,
        hours, total_price, status, payment_status, issued_by, issued_at, returned_at, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertRentalItem = db.prepare(`
      INSERT INTO rental_items (
        rental_id, equipment_id, qty, unit_price, hours, subtotal,
        returned_qty, damaged_qty, missing_qty, return_condition, condition_notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // A) Historical Lost rental (5 days ago — 1 set of agility cones unreturned/lost)
    const dMinus5 = formatDate(addDays(now, -5));
    const dMinus3 = formatDate(addDays(now, -3));
    const dMinus2 = formatDate(addDays(now, -2));
    const r1 = insertRental.run(
      9,
      'Kyaw Zin Tun',
      '+95 9 000 3006',
      null,
      `${dMinus5} 17:00:00`,
      `${dMinus5} 19:00:00`,
      2,
      5000,
      'Lost',
      'unpaid',
      2,
      `${dMinus5} 17:00:00`,
      `${dMinus3} 10:00:00`,
      '1 set agility cones not returned — marked Lost at desk',
      `${dMinus5} 16:55:00`
    );
    const r1Id = Number(r1.lastInsertRowid);
    insertRentalItem.run(r1Id, 17, 1, 2500, 2, 5000, 0, 0, 1, 'missing', 'Marked missing by reception');

    // B) Active Issued rental today (linked to Customer 1 today booking)
    const r2 = insertRental.run(
      4,
      'Min Khant Aung',
      '+95 9 000 3001',
      todayCust1BookingId,
      `${activeBookingDate} 18:00:00`,
      `${activeBookingDate} 21:00:00`,
      3,
      18000,
      'Issued',
      'paid',
      2,
      `${activeBookingDate} 10:00:00`,
      null,
      'Two Astrox rackets issued at reception',
      `${activeBookingDate} 10:00:00`
    );
    insertRentalItem.run(Number(r2.lastInsertRowid), 1, 2, 3000, 3, 18000, 0, 0, 0, '', '');

    // C) Partially Returned rental today (Customer 5: 3 Carbon Pro rackets, 2 returned)
    const r3 = insertRental.run(
      8,
      'Zayar Phyo',
      '+95 9 000 3005',
      null,
      `${todayStr} 11:00:00`,
      `${todayStr} 21:00:00`,
      2,
      21000,
      'Partially Returned',
      'unpaid',
      2,
      `${todayStr} 11:00:00`,
      null,
      '2 rackets checked back in; 1 still in doubles match',
      `${todayStr} 11:00:00`
    );
    insertRentalItem.run(Number(r3.lastInsertRowid), 3, 3, 3500, 2, 21000, 2, 0, 0, 'good', '2 rackets intact');

    // D) Issued rental today (Customer 8: 2 Mikasa futsal balls + Customer 10: 1 Basketball)
    const r4 = insertRental.run(
      8,
      'Zayar Phyo',
      '+95 9 000 3005',
      null,
      `${todayStr} 15:00:00`,
      `${todayStr} 22:00:00`,
      2,
      10000,
      'Issued',
      'paid',
      2,
      `${todayStr} 15:00:00`,
      null,
      'Match futsal balls',
      `${todayStr} 15:00:00`
    );
    insertRentalItem.run(Number(r4.lastInsertRowid), 5, 2, 2500, 2, 10000, 0, 0, 0, '', '');

    const r5 = insertRental.run(
      10,
      'Htet Naing Oo',
      '+95 9 000 3007',
      null,
      `${todayStr} 16:00:00`,
      `${todayStr} 22:00:00`,
      2,
      6000,
      'Issued',
      'paid',
      2,
      `${todayStr} 16:00:00`,
      null,
      'Basketball Arena 1 game ball',
      `${todayStr} 16:00:00`
    );
    insertRentalItem.run(Number(r5.lastInsertRowid), 9, 1, 3000, 2, 6000, 0, 0, 0, '', '');

    // E) Overdue rentals from earlier days (for Staff Overdue Queue)
    const r6 = insertRental.run(
      7,
      'Aye Chan Moe',
      '+95 9 000 3004',
      null,
      `${dMinus3} 17:00:00`,
      `${dMinus3} 20:00:00`,
      3,
      6000,
      'Overdue',
      'unpaid',
      3,
      `${dMinus3} 17:00:00`,
      null,
      'Not returned after Futsal Pitch 1 booking',
      `${dMinus3} 16:50:00`
    );
    insertRentalItem.run(Number(r6.lastInsertRowid), 6, 1, 2000, 3, 6000, 0, 0, 0, '', '');

    const r7 = insertRental.run(
      11,
      'Khin Yadanar',
      '+95 9 000 3008',
      null,
      `${dMinus2} 16:00:00`,
      `${dMinus2} 19:00:00`,
      2,
      7000,
      'Overdue',
      'unpaid',
      3,
      `${dMinus2} 16:00:00`,
      null,
      'Pending return at reception',
      `${dMinus2} 15:55:00`
    );
    insertRentalItem.run(Number(r7.lastInsertRowid), 13, 1, 3500, 2, 7000, 0, 0, 0, '', '');

    // F) Historical Returned rentals across today, past month, and past year (for Daily/Monthly/Yearly reports)
    const historicalRentals: Array<[number, number, string, number, number, number, number]> = [
      // [userId, equipId, dateStr, qty, hours, historicalUnitPrice, hourStart]
      [5, 1, todayStr, 2, 2, 3000, 9],
      [6, 5, todayStr, 1, 2, 2500, 10],
      [4, 2, formatDate(addDays(now, -1)), 2, 1, 4000, 18],
      [9, 7, formatDate(addDays(now, -4)), 1, 2, 2000, 19],
      [12, 14, formatDate(addDays(now, -7)), 2, 2, 3500, 17],
      [13, 9, formatDate(addDays(now, -12)), 2, 2, 3000, 18],
      [14, 17, formatDate(addDays(now, -19)), 1, 2, 2500, 16],
      [15, 1, formatDate(addDays(now, -45)), 4, 2, 2800, 18],
      [6, 13, formatDate(addDays(now, -95)), 2, 2, 3200, 17],
      [8, 5, formatDate(addDays(now, -150)), 2, 2, 2200, 19],
    ];
    for (const [uId, eqId, dt, qty, hrs, unitPrice, hrStart] of historicalRentals) {
      const custName = customerNames[uId - 4] ?? 'Customer';
      const custPhone = `+95 9 000 ${String(3000 + uId - 3)}`;
      const sub = qty * hrs * unitPrice;
      const rr = insertRental.run(
        uId,
        custName,
        custPhone,
        null,
        `${dt} ${pad2(hrStart)}:00:00`,
        `${dt} ${pad2(hrStart + hrs)}:00:00`,
        hrs,
        sub,
        'Returned',
        'paid',
        2,
        `${dt} ${pad2(hrStart)}:00:00`,
        `${dt} ${pad2(hrStart + hrs)}:05:00`,
        'Completed return inspected at desk',
        `${dt} ${pad2(Math.max(6, hrStart - 1))}:30:00`
      );
      insertRentalItem.run(Number(rr.lastInsertRowid), eqId, qty, unitPrice, hrs, sub, qty, 0, 0, 'good', 'Checked clean');
    }

    // Seed 2 Equipment Maintenance Tickets matching damaged=1 on #5 and maintenance=1 on #13
    const insertEquipMaint = db.prepare(`
      INSERT INTO equipment_maintenance (
        equipment_id, rental_item_id, issue_type, qty, status, notes, reported_by, reported_at
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?)
    `);
    insertEquipMaint.run(
      5,
      'damaged',
      1,
      'open',
      'Valve seam split after evening match — awaiting replacement bladder',
      2,
      `${dMinus2} 20:15:00`
    );
    insertEquipMaint.run(
      13,
      'maintenance',
      1,
      'in_progress',
      'Scheduled string tension replacement (55 lbs)',
      3,
      `${todayStr} 08:30:00`
    );

    // 9. Initial Audit Log entries
    const insertAudit = db.prepare(`
      INSERT INTO audit_log (user_id, user_name, action, entity_type, entity_id, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertAudit.run(1, 'U Kyaw Zin Htet', 'SYSTEM_SEED', 'system', null, `Seeded ${createdCount} bookings, 15 courts, 18 users, 22 equipment items, 9 categories, and equipment rentals.`, `${todayStr} 06:00:00`);
    insertAudit.run(1, 'U Kyaw Zin Htet', 'COURT_STATUS_UPDATE', 'court', 3, 'Verified Futsal Pitch 1 (Indoor) roof lighting and turf inspection.', `${todayStr} 06:15:00`);
    insertAudit.run(2, 'Ma Hnin Wai Lwin', 'MEMBERSHIP_ASSIGN', 'membership', 1, 'Assigned Annual All-Access plan to Min Khant Aung.', `${todayStr} 07:00:00`);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
