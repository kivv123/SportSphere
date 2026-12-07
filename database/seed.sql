-- SportSphere MySQL / MariaDB Seed Reference
-- Note: The live Express/SQLite server automatically seeds these exact records via server/seed.ts on first boot.
-- Passwords below use bcrypt hashes for MySQL compatibility (Admin@123, Staff@123, Customer@123).

USE sportsphere;

INSERT INTO users (full_name, email, phone, password_hash, role, is_active) VALUES
('U Kyaw Zin Htet', 'admin@sportsphere.mm', '+95 9 000 1001', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'admin', 1),
('Ma Hnin Wai Lwin', 'staff1@sportsphere.mm', '+95 9 000 2001', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'staff', 1),
('Ko Aung Myo Thu', 'staff2@sportsphere.mm', '+95 9 000 2002', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'staff', 1),
('Min Khant Aung', 'customer1@sportsphere.mm', '+95 9 000 3001', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'customer', 1),
('Su Myat Noe', 'customer2@sportsphere.mm', '+95 9 000 3002', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'customer', 1),
('Thura Lin Htet', 'customer3@sportsphere.mm', '+95 9 000 3003', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'customer', 1),
('Aye Chan Moe', 'customer4@sportsphere.mm', '+95 9 000 3004', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'customer', 1),
('Zayar Phyo', 'customer5@sportsphere.mm', '+95 9 000 3005', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'customer', 1);

INSERT INTO courts (name, sport_type, hourly_price, open_time, close_time, status, notes, updated_by_user_id, updated_by_name) VALUES
('Badminton Court A', 'badminton', 12000.00, '06:00:00', '22:00:00', 'active', 'BWF-grade cushioned PVC mat, LED anti-glare lighting', 2, 'Ma Hnin Wai Lwin'),
('Badminton Court B', 'badminton', 12000.00, '06:00:00', '22:00:00', 'active', 'Tournament net setup, cooling ventilation', 2, 'Ma Hnin Wai Lwin'),
('Futsal Pitch 1 (Indoor)', 'futsal', 45000.00, '06:00:00', '22:00:00', 'active', '5-a-side FIFA quality synthetic turf', 2, 'Ma Hnin Wai Lwin'),
('Futsal Pitch 2 (Floodlit)', 'futsal', 38000.00, '06:00:00', '22:00:00', 'active', '5-a-side outdoor turf with high-output floodlights', 3, 'Ko Aung Myo Thu'),
('Basketball Arena 1', 'basketball', 30000.00, '06:00:00', '22:00:00', 'active', 'Full maple hardwood floor, FIBA glass backboards', 3, 'Ko Aung Myo Thu'),
('Basketball Court 2', 'basketball', 18000.00, '06:00:00', '21:00:00', 'maintenance', 'Scheduled surface repainting and rim calibration', 1, 'U Kyaw Zin Htet'),
('Tennis Court 1', 'tennis', 18000.00, '06:00:00', '22:00:00', 'active', 'Acrylic hardcourt surface, shaded player bench', 3, 'Ko Aung Myo Thu'),
('Tennis Court 2', 'tennis', 18000.00, '06:00:00', '22:00:00', 'active', 'Acrylic hardcourt surface, evening floodlights', 3, 'Ko Aung Myo Thu');

INSERT INTO membership_plans (name, duration_days, price, discount_pct, description, is_active) VALUES
('Shuttle & Rally Monthly', 30, 45000.00, 15.00, '15% automatic discount on all court bookings for 30 days.', 1),
('Club Pro Quarterly', 90, 115000.00, 20.00, '20% court discount plus priority class enrolment for 90 days.', 1),
('Annual All-Access', 365, 380000.00, 25.00, '25% discount year-round across all 4 sports.', 1);

INSERT INTO equipment_categories (name, description, is_active) VALUES
('Rackets', 'Badminton and tennis rackets maintained at tournament tension', 1),
('Balls', 'Match-grade futsal balls and indoor basketballs', 1),
('Consumables', 'Feather shuttlecocks and pressurized tennis ball cans', 1),
('Apparel', 'Washed team training bibs and match jerseys', 1),
('Protective', 'Goalkeeper gloves and athletic joint braces', 1),
('Training', 'Agility cones, speed ladders, and ball hoppers', 1),
('Electronics', 'Shot clocks and digital scoring timers', 1),
('Accessories', 'Court gauges and tabletop scoreboards', 1),
('Safety', 'Reception first-aid and ice pack kits', 1);

INSERT INTO equipment (category_id, name, category, sport_type, total_qty, available_qty, damaged_qty, maintenance_qty, missing_qty, hourly_price, item_condition, notes, is_active) VALUES
(1, 'Yonex Astrox Training Racket', 'Rackets', 'badminton', 12, 10, 0, 0, 0, 3000.00, 'excellent', 'Strung at 24 lbs', 1),
(3, 'Li-Ning Feather Shuttlecock Tube (12pc)', 'Consumables', 'badminton', 20, 20, 0, 0, 0, 4000.00, 'excellent', 'Speed 77', 1),
(2, 'Mikasa Size 4 Futsal Ball', 'Balls', 'futsal', 10, 7, 1, 0, 0, 2500.00, 'good', 'Low-bounce match ball', 1),
(2, 'Spalding TF-1000 Basketball (Size 7)', 'Balls', 'basketball', 10, 9, 0, 0, 0, 3000.00, 'excellent', 'Indoor composite leather', 1),
(1, 'Wilson Blade 100 Tennis Racket', 'Rackets', 'tennis', 8, 7, 0, 0, 0, 3500.00, 'good', 'Grip size L2', 1);

INSERT INTO equipment_rules (id, fee_mode, fee_amount, max_loan_hours, max_items_per_customer, updated_by) VALUES
(1, 'per_hour', 2000.00, 4, 5, 1);

