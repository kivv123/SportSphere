-- SportSphere MySQL / MariaDB Schema (InnoDB, utf8mb4)
-- Integrated Sports Complex Management System (Yangon, Myanmar)

CREATE DATABASE IF NOT EXISTS sportsphere CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE sportsphere;

CREATE TABLE users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  phone VARCHAR(40) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin', 'staff', 'customer') NOT NULL DEFAULT 'customer',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE courts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  sport_type ENUM('badminton', 'futsal', 'basketball', 'tennis') NOT NULL,
  hourly_price DECIMAL(10, 2) NOT NULL,
  open_time TIME NOT NULL DEFAULT '06:00:00',
  close_time TIME NOT NULL DEFAULT '22:00:00',
  status ENUM('active', 'closed', 'maintenance') NOT NULL DEFAULT 'active',
  notes VARCHAR(255) NOT NULL DEFAULT '',
  updated_by_user_id INT NULL,
  updated_by_name VARCHAR(120) NOT NULL DEFAULT '',
  status_updated_at VARCHAR(32) NOT NULL DEFAULT '',
  CONSTRAINT fk_courts_updated_by FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE bookings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  resource_type VARCHAR(40) NOT NULL DEFAULT 'court',
  court_id INT NOT NULL,
  user_id INT NULL,
  walkin_name VARCHAR(120) NOT NULL DEFAULT '',
  walkin_phone VARCHAR(40) NOT NULL DEFAULT '',
  booked_by_user_id INT NULL,
  booking_source ENUM('online', 'walk_in', 'phone') NOT NULL DEFAULT 'online',
  start_time DATETIME NOT NULL,
  end_time DATETIME NOT NULL,
  base_price DECIMAL(10, 2) NOT NULL,
  discount_pct DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
  total_price DECIMAL(10, 2) NOT NULL,
  status ENUM('pending', 'confirmed', 'cancelled', 'completed', 'no_show') NOT NULL DEFAULT 'confirmed',
  payment_status ENUM('paid', 'unpaid') NOT NULL DEFAULT 'unpaid',
  notes VARCHAR(255) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_bookings_court_time (court_id, start_time, end_time),
  INDEX idx_bookings_user (user_id),
  CONSTRAINT fk_bookings_court FOREIGN KEY (court_id) REFERENCES courts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_bookings_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_bookings_actor FOREIGN KEY (booked_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE membership_plans (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  duration_days INT NOT NULL,
  price DECIMAL(10, 2) NOT NULL,
  discount_pct DECIMAL(5, 2) NOT NULL,
  description VARCHAR(255) NOT NULL DEFAULT '',
  is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB;

CREATE TABLE memberships (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  plan_id INT NOT NULL,
  start_date DATE NOT NULL,
  expiry_date DATE NOT NULL,
  status ENUM('active', 'expired', 'cancelled') NOT NULL DEFAULT 'active',
  assigned_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_memberships_user (user_id),
  CONSTRAINT fk_memberships_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_memberships_plan FOREIGN KEY (plan_id) REFERENCES membership_plans(id) ON DELETE RESTRICT,
  CONSTRAINT fk_memberships_staff FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ============================================================
-- EQUIPMENT MANAGEMENT & RENTAL MODULE (5 NORMALIZED TABLES)
-- ============================================================

CREATE TABLE equipment_categories (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  description VARCHAR(255) NOT NULL DEFAULT '',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE equipment (
  id INT AUTO_INCREMENT PRIMARY KEY,
  category_id INT NULL,
  name VARCHAR(120) NOT NULL,
  category VARCHAR(80) NOT NULL,
  sport_type VARCHAR(40) NOT NULL DEFAULT 'general',
  total_qty INT NOT NULL DEFAULT 0,
  available_qty INT NOT NULL DEFAULT 0,
  damaged_qty INT NOT NULL DEFAULT 0,
  maintenance_qty INT NOT NULL DEFAULT 0,
  missing_qty INT NOT NULL DEFAULT 0,
  hourly_price DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  item_condition ENUM('excellent', 'good', 'fair', 'damaged') NOT NULL DEFAULT 'good',
  notes VARCHAR(255) NOT NULL DEFAULT '',
  image_url VARCHAR(255) NOT NULL DEFAULT '',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_equipment_category (category_id),
  INDEX idx_equipment_sport_active (sport_type, is_active),
  CONSTRAINT fk_equipment_category FOREIGN KEY (category_id) REFERENCES equipment_categories(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE equipment_rentals (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NULL,
  customer_name VARCHAR(120) NOT NULL DEFAULT '',
  customer_phone VARCHAR(40) NOT NULL DEFAULT '',
  booking_id INT NULL,
  start_time DATETIME NOT NULL,
  end_time DATETIME NOT NULL,
  hours INT NOT NULL DEFAULT 1,
  total_price DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  status ENUM('Requested', 'Issued', 'Partially Returned', 'Returned', 'Overdue', 'Lost', 'Cancelled') NOT NULL DEFAULT 'Requested',
  payment_status ENUM('paid', 'unpaid') NOT NULL DEFAULT 'unpaid',
  issued_by INT NULL,
  issued_at DATETIME NULL,
  returned_at DATETIME NULL,
  notes VARCHAR(255) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_rentals_user (user_id),
  INDEX idx_rentals_booking (booking_id),
  INDEX idx_rentals_window (status, start_time, end_time),
  CONSTRAINT fk_rentals_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_rentals_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL,
  CONSTRAINT fk_rentals_staff FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE rental_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  rental_id INT NOT NULL,
  equipment_id INT NOT NULL,
  qty INT NOT NULL DEFAULT 1,
  unit_price DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  hours INT NOT NULL DEFAULT 1,
  subtotal DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  returned_qty INT NOT NULL DEFAULT 0,
  damaged_qty INT NOT NULL DEFAULT 0,
  missing_qty INT NOT NULL DEFAULT 0,
  return_condition VARCHAR(32) NOT NULL DEFAULT '',
  condition_notes VARCHAR(255) NOT NULL DEFAULT '',
  INDEX idx_rental_items_rental (rental_id),
  INDEX idx_rental_items_equip (equipment_id),
  CONSTRAINT fk_rental_items_rental FOREIGN KEY (rental_id) REFERENCES equipment_rentals(id) ON DELETE CASCADE,
  CONSTRAINT fk_rental_items_equipment FOREIGN KEY (equipment_id) REFERENCES equipment(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE equipment_maintenance (
  id INT AUTO_INCREMENT PRIMARY KEY,
  equipment_id INT NOT NULL,
  rental_item_id INT NULL,
  issue_type ENUM('damaged', 'maintenance', 'missing') NOT NULL DEFAULT 'maintenance',
  qty INT NOT NULL DEFAULT 1,
  status ENUM('open', 'in_progress', 'resolved') NOT NULL DEFAULT 'open',
  notes VARCHAR(255) NOT NULL DEFAULT '',
  reported_by INT NULL,
  resolved_by INT NULL,
  reported_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at DATETIME NULL,
  INDEX idx_equip_maint_equipment (equipment_id, status),
  CONSTRAINT fk_equip_maint_equipment FOREIGN KEY (equipment_id) REFERENCES equipment(id) ON DELETE CASCADE,
  CONSTRAINT fk_equip_maint_rental_item FOREIGN KEY (rental_item_id) REFERENCES rental_items(id) ON DELETE SET NULL,
  CONSTRAINT fk_equip_maint_reporter FOREIGN KEY (reported_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_equip_maint_resolver FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE equipment_rules (
  id INT PRIMARY KEY DEFAULT 1,
  fee_mode ENUM('free', 'per_item', 'per_hour') NOT NULL DEFAULT 'per_hour',
  fee_amount DECIMAL(10, 2) NOT NULL DEFAULT 2000.00,
  max_loan_hours INT NOT NULL DEFAULT 4,
  max_items_per_customer INT NOT NULL DEFAULT 5,
  updated_by INT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_equip_rules_updater FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE classes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(140) NOT NULL,
  sport_type ENUM('badminton', 'futsal', 'basketball', 'tennis') NOT NULL,
  coach_name VARCHAR(100) NOT NULL,
  court_id INT NOT NULL,
  start_time DATETIME NOT NULL,
  end_time DATETIME NOT NULL,
  max_places INT NOT NULL,
  price DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  status ENUM('scheduled', 'cancelled', 'completed') NOT NULL DEFAULT 'scheduled',
  created_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_classes_court_time (court_id, start_time, end_time),
  CONSTRAINT fk_classes_court FOREIGN KEY (court_id) REFERENCES courts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_classes_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE class_enrolments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  class_id INT NOT NULL,
  user_id INT NOT NULL,
  enrolled_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status ENUM('enrolled', 'cancelled') NOT NULL DEFAULT 'enrolled',
  UNIQUE KEY uq_class_user (class_id, user_id),
  INDEX idx_enrolments_user (user_id),
  CONSTRAINT fk_enrol_class FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
  CONSTRAINT fk_enrol_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE audit_log (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NULL,
  user_name VARCHAR(120) NOT NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id INT NULL,
  details TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE login_attempts (
  email VARCHAR(160) PRIMARY KEY,
  failed_count INT NOT NULL DEFAULT 0,
  locked_until DATETIME NULL,
  last_attempt_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;
