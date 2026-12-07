export type UserRole = 'admin' | 'staff' | 'customer';

export type SportType = 'badminton' | 'futsal' | 'basketball' | 'tennis' | 'padel';

export type CourtStatus = 'active' | 'closed' | 'maintenance';

export type BookingStatus = 'pending' | 'confirmed' | 'cancelled' | 'completed' | 'no_show';

export type PaymentStatus = 'paid' | 'unpaid';

export type BookingSource = 'online' | 'walk_in' | 'phone';

export interface User {
  id: number;
  full_name: string;
  email: string;
  phone: string;
  role: UserRole;
  is_active: number;
  created_at: string;
}

export interface Court {
  id: number;
  name: string;
  sport_type: SportType;
  hourly_price: number;
  open_time: string;
  close_time: string;
  status: CourtStatus;
  notes: string;
  updated_by_user_id?: number | null;
  updated_by_name?: string;
  status_updated_at?: string;
}

export interface Booking {
  id: number;
  resource_type: string;
  court_id: number;
  court_name?: string;
  sport_type?: SportType;
  user_id: number | null;
  walkin_name?: string;
  walkin_phone?: string;
  customer_name?: string;
  customer_phone?: string;
  booked_by_user_id: number | null;
  booked_by_name?: string;
  booking_source: BookingSource;
  start_time: string;
  end_time: string;
  base_price: number;
  discount_pct: number;
  total_price: number;
  status: BookingStatus;
  payment_status: PaymentStatus;
  notes: string;
  created_at: string;
  equipment_rental_id?: number | null;
  equipment_rental_status?: EquipmentRentalStatus | null;
  equipment_rental_total?: number;
  equipment_items_summary?: Array<{
    equipment_id: number;
    name: string;
    sport_type: SportType | 'general';
    category: string;
    qty: number;
  }>;
}

export interface MembershipPlan {
  id: number;
  name: string;
  duration_days: number;
  price: number;
  discount_pct: number;
  description: string;
  is_active: number;
}

export interface Membership {
  id: number;
  user_id: number;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  plan_id: number;
  plan_name?: string;
  discount_pct?: number;
  start_date: string;
  expiry_date: string;
  status: 'active' | 'expired' | 'cancelled';
  assigned_by: number | null;
  created_at: string;
}

export interface EquipmentCategory {
  id: number;
  name: string;
  description: string;
  is_active: number;
  created_at?: string;
}

export interface Equipment {
  id: number;
  category_id?: number | null;
  name: string;
  category: string;
  sport_type: SportType | 'general';
  total_qty: number;
  available_qty: number;
  damaged_qty: number;
  maintenance_qty: number;
  missing_qty: number;
  usable_qty?: number;
  requested_qty?: number;
  reserved_qty?: number;
  issued_qty?: number;
  overdue_qty?: number;
  window_available_qty?: number;
  hourly_price: number;
  item_condition: 'excellent' | 'good' | 'fair' | 'damaged';
  notes: string;
  image_url?: string;
  is_active: number;
}

export type EquipmentRentalStatus =
  | 'Requested'
  | 'Issued'
  | 'Partially Returned'
  | 'Returned'
  | 'Overdue'
  | 'Lost'
  | 'Cancelled';

export interface RentalItem {
  id: number;
  rental_id: number;
  equipment_id: number;
  equipment_name?: string;
  equipment_category?: string;
  equipment_sport_type?: SportType | 'general';
  equipment_image_url?: string;
  qty: number;
  unit_price: number;
  hours: number;
  subtotal: number;
  returned_qty: number;
  damaged_qty: number;
  missing_qty: number;
  return_condition: string;
  condition_notes: string;
}

export interface EquipmentRental {
  id: number;
  user_id: number | null;
  customer_name: string;
  customer_phone: string;
  customer_email?: string;
  booking_id: number | null;
  booking_court_name?: string | null;
  booking_start_time?: string | null;
  booking_end_time?: string | null;
  start_time: string;
  end_time: string;
  hours: number;
  total_price: number;
  status: EquipmentRentalStatus;
  payment_status: PaymentStatus;
  issued_by: number | null;
  issued_by_name?: string | null;
  issued_at: string | null;
  returned_at: string | null;
  notes: string;
  created_at: string;
  items: RentalItem[];
}

export interface EquipmentMaintenanceRecord {
  id: number;
  equipment_id: number;
  equipment_name?: string;
  equipment_image_url?: string;
  equipment_sport_type?: SportType | 'general';
  rental_item_id: number | null;
  issue_type: 'damaged' | 'maintenance' | 'missing';
  qty: number;
  status: 'open' | 'in_progress' | 'resolved';
  notes: string;
  reported_by: number | null;
  reported_by_name?: string | null;
  resolved_by: number | null;
  resolved_by_name?: string | null;
  reported_at: string;
  resolved_at: string | null;
}

export interface EquipmentLoan {
  id: number;
  equipment_id: number;
  equipment_name?: string;
  equipment_image_url?: string;
  equipment_sport_type?: SportType | 'general';
  user_id: number | null;
  customer_name?: string;
  customer_phone?: string;
  booking_id: number | null;
  qty: number;
  hourly_price?: number;
  hours?: number;
  total_price?: number;
  issued_by: number | null;
  issued_at: string;
  due_at: string;
  returned_at: string | null;
  status: string;
  notes: string;
}

export interface SportClass {
  id: number;
  title: string;
  sport_type: SportType;
  coach_name: string;
  court_id: number;
  court_name?: string;
  start_time: string;
  end_time: string;
  max_places: number;
  enrolled_count?: number;
  is_enrolled?: boolean;
  price: number;
  status: 'scheduled' | 'cancelled' | 'completed';
  created_by: number | null;
  created_at: string;
}

export interface ClassEnrolment {
  id: number;
  user_id: number;
  full_name: string;
  email: string;
  phone: string;
  status: string;
  enrolled_at: string;
}

export interface AuditLogEntry {
  id: number;
  user_id: number | null;
  user_name: string;
  action: string;
  entity_type: string;
  entity_id: number | null;
  details: string;
  created_at: string;
}

export interface SlotCell {
  hour: number;
  label: string;
  startTime: string;
  endTime: string;
  state: 'free' | 'booked' | 'mine' | 'maintenance' | 'closed' | 'class' | 'past';
  bookingId?: number;
  classTitle?: string;
  customerName?: string;
}

export interface CourtAvailabilityRow {
  court: Court;
  slots: SlotCell[];
}

export type EquipmentFeeMode = 'free' | 'per_item' | 'per_hour';

export interface EquipmentRules {
  id: number;
  fee_mode: EquipmentFeeMode;
  fee_amount: number;
  max_loan_hours: number;
  max_items_per_customer: number;
  updated_by?: number | null;
  updated_by_name?: string;
  updated_at?: string;
}

