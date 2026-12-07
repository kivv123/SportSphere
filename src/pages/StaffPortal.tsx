import React, { useEffect, useState, useCallback } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { apiRequest, ApiError } from '../api/client';
import {
  formatDateTimeRange12,
  formatMMK,
  formatTime24To12,
  pad2,
} from '../domain/bookingRules';
import {
  calculateLoanFee,
  computeDurationHoursBetween,
  extractBookingLoanWindow,
  formatLoanRuleSummary,
} from '../domain/equipmentRules';
import {
  buildFiveDayWindow,
  filterActiveWatchlist,
  formatCalendarRangeLabel,
  getCheckInSummaryMetrics,
  getRentalLoanTypeLabel,
  getStaffSidebarCounts,
  type StaffCheckInMode,
  type WatchlistFilter,
} from '../domain/staffDeskRules';
import { SlotGrid } from '../components/SlotGrid';
import { ComplexFloorPlan } from '../components/ComplexFloorPlan';
import { CourtDetailBooking } from '../components/CourtDetailBooking';
import { StaffCheckInTimelineList } from '../components/StaffCheckInTimelineList';
import { ViewAllFooter } from '../components/ViewAllFooter';
import { rentalStatusClass, SportIcon, sportLabel } from '../components/Icons';
import { sliceForPreview } from '../domain/listPreview';
import { resolveEquipmentImageUrl } from '../utils/equipmentImages';
import type {
  Booking,
  ClassEnrolment,
  Court,
  CourtAvailabilityRow,
  Equipment,
  EquipmentMaintenanceRecord,
  EquipmentRental,
  EquipmentRules,
  Membership,
  MembershipPlan,
  SportClass,
  User,
} from '../types';

function todayIsoDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function tomorrowIsoDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function addDaysToIso(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

function defaultLoanWindow(): {
  startDate: string;
  startTime: string;
  dueDate: string;
  dueTime: string;
} {
  const now = new Date();
  const h = now.getHours();
  if (h >= 22) {
    const tm = tomorrowIsoDate();
    return { startDate: tm, startTime: '09:00', dueDate: tm, dueTime: '10:00' };
  }
  const today = todayIsoDate();
  return {
    startDate: today,
    startTime: `${String(h).padStart(2, '0')}:00`,
    dueDate: today,
    dueTime: `${String(Math.min(23, h + 1)).padStart(2, '0')}:00`,
  };
}

interface CustomerOption {
  id: number;
  full_name: string;
  email: string;
  phone: string;
  active_plan_id?: number | null;
  active_plan: string | null;
  active_discount_pct?: number | null;
  active_expiry_date?: string | null;
}

interface StaffPortalProps {
  user: User;
  subPath: string;
  onNavigate: (path: string) => void;
}

export function StaffPortal({ user, subPath, onNavigate }: StaffPortalProps) {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [courts, setCourts] = useState<Court[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [rentals, setRentals] = useState<EquipmentRental[]>([]);
  const [maintenanceQueue, setMaintenanceQueue] = useState<EquipmentMaintenanceRecord[]>([]);
  const [classes, setClasses] = useState<SportClass[]>([]);
  const [plans, setPlans] = useState<MembershipPlan[]>([]);
  const [allMemberships, setAllMemberships] = useState<Membership[]>([]);
  const [expiring, setExpiring] = useState<Membership[]>([]);
  const [dailySnapshot, setDailySnapshot] = useState<{
    date: string;
    totalBookings: number;
    activeCourtsCount: number;
    utilisationPct: number;
    cancellations: number;
    loansOutCount: number;
    overdueLoansCount: number;
    prepNotesCount: number;
    openMaintenanceCount: number;
  } | null>(null);
  const [equipRules, setEquipRules] = useState<EquipmentRules | null>(null);

  const [todayGrid, setTodayGrid] = useState<CourtAvailabilityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [scheduleView, setScheduleView] = useState<'calendar' | 'queue' | 'timeline'>('calendar');
  const [calendarSportFilter, setCalendarSportFilter] = useState<string>('all');
  const [calendarStartOffset, setCalendarStartOffset] = useState<number>(0);
  const [selectedCalendarBookingId, setSelectedCalendarBookingId] = useState<number | null>(null);

  // Walk-in 2-stage booking state (Stage 1: 2D map -> Stage 2: Court detail + Name & Phone)
  const [walkDate, setWalkDate] = useState(todayIsoDate());
  const [walkSport, setWalkSport] = useState('all');
  const [walkGrid, setWalkGrid] = useState<CourtAvailabilityRow[]>([]);
  const [walkGridLoading, setWalkGridLoading] = useState(false);
  const [submittingWalkIn, setSubmittingWalkIn] = useState(false);

  const walkCourtMatch = subPath.match(/^\/staff\/book\/(\d+)$/);
  const walkCourtIdFromRoute = walkCourtMatch ? Number(walkCourtMatch[1]) : null;
  const isWalkBookSection = subPath === '/staff/book' || walkCourtIdFromRoute !== null;

  // Staff Check-In & All unified workspace mode
  const [checkInMode, setCheckInMode] = useState<StaffCheckInMode>('bookings');
  const [bookingsStatusFilter, setBookingsStatusFilter] = useState<string>('all');
  const [bookingsSearch, setBookingsSearch] = useState<string>('');
  const [bookingsDateScope, setBookingsDateScope] = useState<'today' | 'upcoming' | 'all'>('today');
  const [expandedLists, setExpandedLists] = useState<Record<string, boolean>>({});
  const isListExpanded = (key: string) => Boolean(expandedLists[key]);
  const toggleListExpanded = (key: string) =>
    setExpandedLists((prev) => ({ ...prev, [key]: !prev[key] }));

  // Reschedule state
  const [rescheduleId, setRescheduleId] = useState<number | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState(tomorrowIsoDate());
  const [rescheduleHour, setRescheduleHour] = useState('18');
  const [rescheduleConflict, setRescheduleConflict] = useState<{
    bookingId: number;
    startTime: string;
    endTime: string;
    message: string;
    conflicts: Array<{
      rental_item_id: number;
      equipment_id: number;
      equipment_name: string;
      requested_qty: number;
      available_qty: number;
    }>;
  } | null>(null);

  // Equipment issue section & form (Customer Account, Walk-In Guest, or Booking; Admin rule-aware)
  const initialLoanWin = defaultLoanWindow();
  const [loanEquipId, setLoanEquipId] = useState<number>(1);
  const [loanCustomerMode, setLoanCustomerMode] = useState<'booking' | 'registered' | 'walkin'>('registered');
  const [loanBookingId, setLoanBookingId] = useState<number | null>(null);
  const [loanBookingQuery, setLoanBookingQuery] = useState<string>('');
  const [loanWalkinName, setLoanWalkinName] = useState<string>('');
  const [loanWalkinPhone, setLoanWalkinPhone] = useState<string>('');
  const [loanCustomerId, setLoanCustomerId] = useState<number>(4);
  const [loanCustomerQuery, setLoanCustomerQuery] = useState<string>('');
  const [loanQty, setLoanQty] = useState<number>(1);
  const [loanNotes, setLoanNotes] = useState<string>('');
  const [loanStartDate, setLoanStartDate] = useState<string>(initialLoanWin.startDate);
  const [loanStartTime, setLoanStartTime] = useState<string>(initialLoanWin.startTime);
  const [loanDueDate, setLoanDueDate] = useState<string>(initialLoanWin.dueDate);
  const [loanDueTime, setLoanDueTime] = useState<string>(initialLoanWin.dueTime);
  const [equipSportFilter, setEquipSportFilter] = useState<string>('all');
  const [equipCategoryFilter, setEquipCategoryFilter] = useState<string>('all');
  const [equipQuery, setEquipQuery] = useState<string>('');
  const [equipOnlyAvailable, setEquipOnlyAvailable] = useState<boolean>(false);

  // Rent List state (all equipment rentals)
  const [watchlistFilter, setWatchlistFilter] = useState<WatchlistFilter>('all');
  const [rentalSearch, setRentalSearch] = useState<string>('');
  const [rentalOnlyBookingLinked, setRentalOnlyBookingLinked] = useState<boolean>(false);
  const [returningRentalId, setReturningRentalId] = useState<number | null>(null);
  const [returnItemDrafts, setReturnItemDrafts] = useState<
    Record<
      number,
      {
        return_qty: number;
        damaged_qty: number;
        missing_qty: number;
        return_condition: string;
        condition_notes: string;
      }
    >
  >({});
  const [returnPaymentStatus, setReturnPaymentStatus] = useState<'paid' | 'unpaid'>('paid');
  const [returnTimestampInput, setReturnTimestampInput] = useState<string>('');

  // Field / Court Open, Close & Maintenance management state
  const [courtNoteEdits, setCourtNoteEdits] = useState<Record<number, string>>({});
  const [fieldFilterStatus, setFieldFilterStatus] = useState<'all' | 'active' | 'maintenance' | 'closed'>('all');
  const [updatingCourtId, setUpdatingCourtId] = useState<number | null>(null);

  // Memberships & Upgrade Desk state
  const [assignCustomerId, setAssignCustomerId] = useState<number>(4);
  const [assignPlanId, setAssignPlanId] = useState<number>(1);
  const [assignStartDate, setAssignStartDate] = useState<string>(todayIsoDate());
  const [memberSearch, setMemberSearch] = useState<string>('');
  const [upgradeCustomerSearch, setUpgradeCustomerSearch] = useState<string>('');
  const [memberFilter, setMemberFilter] = useState<'all' | 'non_members' | 'active_members'>('all');
  const [upgradingMember, setUpgradingMember] = useState<boolean>(false);

  // Classes Desk state
  const [clsTitle, setClsTitle] = useState('');
  const [clsCoach, setClsCoach] = useState('');
  const [clsCourtId, setClsCourtId] = useState<number>(1);
  const [clsDate, setClsDate] = useState(tomorrowIsoDate());
  const [clsHour, setClsHour] = useState('17');
  const [clsDurationHours, setClsDurationHours] = useState<'1' | '2' | '3'>('1');
  const [clsMax, setClsMax] = useState('10');
  const [clsPrice, setClsPrice] = useState('8000');
  const [classSearch, setClassSearch] = useState('');
  const [classSportFilter, setClassSportFilter] = useState<string>('all');
  const [classStatusFilter, setClassStatusFilter] = useState<'all' | 'scheduled' | 'cancelled'>('all');
  const [expandedClassId, setExpandedClassId] = useState<number | null>(null);
  const [classEnrolmentsMap, setClassEnrolmentsMap] = useState<Record<number, ClassEnrolment[]>>({});
  const [loadingRosterId, setLoadingRosterId] = useState<number | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [
        bRes,
        custRes,
        eqRes,
        rulesRes,
        rentalRes,
        maintRes,
        clsRes,
        pubRes,
        memRes,
        expRes,
        snapRes,
        tGrid,
      ] = await Promise.all([
        apiRequest<{ bookings: Booking[] }>('/api/bookings'),
        apiRequest<{ customers: CustomerOption[] }>('/api/staff/customers'),
        apiRequest<{ equipment: Equipment[] }>('/api/equipment'),
        apiRequest<{ rules: EquipmentRules }>('/api/equipment/rules'),
        apiRequest<{ rentals: EquipmentRental[] }>('/api/rentals'),
        apiRequest<{ records: EquipmentMaintenanceRecord[] }>('/api/equipment/maintenance'),
        apiRequest<{ classes: SportClass[] }>('/api/classes'),
        apiRequest<{ courts: Court[]; plans: MembershipPlan[] }>('/api/public/overview'),
        apiRequest<{ memberships: Membership[] }>('/api/memberships'),
        apiRequest<{ expiring: Membership[] }>('/api/memberships/expiring'),
        apiRequest<{
          date: string;
          totalBookings: number;
          activeCourtsCount: number;
          utilisationPct: number;
          cancellations: number;
          loansOutCount: number;
          overdueLoansCount: number;
          prepNotesCount: number;
          openMaintenanceCount: number;
        }>(`/api/staff/daily-snapshot?date=${todayIsoDate()}`),
        apiRequest<{ grid: CourtAvailabilityRow[] }>(`/api/availability?date=${todayIsoDate()}&sport=all`),
      ]);
      setBookings(bRes.bookings);
      const activeBookingChoices = bRes.bookings.filter(
        (b) => b.status === 'confirmed' || b.status === 'pending'
      );
      setLoanBookingId((prev) =>
        prev && activeBookingChoices.some((b) => b.id === prev) ? prev : null
      );
      setCustomers(custRes.customers);
      if (custRes.customers.length > 0) {
        setLoanCustomerId((prev) =>
          custRes.customers.some((c) => c.id === prev) ? prev : custRes.customers[0].id
        );
        setAssignCustomerId((prev) =>
          custRes.customers.some((c) => c.id === prev) ? prev : custRes.customers[0].id
        );
      }
      setEquipment(eqRes.equipment);
      setEquipRules(rulesRes.rules);
      if (eqRes.equipment.length > 0) {
        setLoanEquipId((prev) =>
          eqRes.equipment.some((eq) => eq.id === prev) ? prev : eqRes.equipment[0].id
        );
      }
      setRentals(rentalRes.rentals);
      setMaintenanceQueue(maintRes.records);
      setClasses(clsRes.classes);
      setCourts(pubRes.courts);
      const noteMap: Record<number, string> = {};
      pubRes.courts.forEach((c) => {
        noteMap[c.id] = c.notes ?? '';
      });
      setCourtNoteEdits(noteMap);
      setPlans(pubRes.plans);
      if (pubRes.plans.length > 0) {
        setAssignPlanId((prev) =>
          pubRes.plans.some((p) => p.id === prev) ? prev : pubRes.plans[0].id
        );
      }
      setAllMemberships(memRes.memberships);
      setExpiring(expRes.expiring);
      setDailySnapshot(snapRes);
      setTodayGrid(tGrid.grid);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to load staff workspace.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadWalkGrid = useCallback(async () => {
    setWalkGridLoading(true);
    try {
      const sportParam = walkCourtIdFromRoute !== null ? 'all' : walkSport;
      const res = await apiRequest<{ grid: CourtAvailabilityRow[] }>(
        `/api/availability?date=${encodeURIComponent(walkDate)}&sport=${encodeURIComponent(
          sportParam
        )}`
      );
      setWalkGrid(res.grid);
    } catch {
      // handled cleanly
    } finally {
      setWalkGridLoading(false);
    }
  }, [walkDate, walkSport, walkCourtIdFromRoute]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    setFeedback(null);
  }, [subPath]);

  useEffect(() => {
    if (isWalkBookSection) {
      loadWalkGrid();
    }
  }, [isWalkBookSection, loadWalkGrid]);

  const handleWalkInConfirmBooking = async (payload: {
    courtId: number;
    startHour: number;
    endHour: number;
    startTime: string;
    endTime: string;
    notes: string;
    walkinName?: string;
    walkinPhone?: string;
    bookingSource?: 'walk_in' | 'phone';
    paymentStatus?: 'paid' | 'unpaid';
    equipmentItems?: Array<{ equipment_id: number; qty: number }>;
    issueEquipmentNow?: boolean;
  }): Promise<boolean> => {
    setSubmittingWalkIn(true);
    setFeedback(null);
    const courtName =
      walkGrid.find((g) => g.court.id === payload.courtId)?.court.name ??
      `Court #${payload.courtId}`;
    try {
      const res = await apiRequest<{
        booking: Booking;
        rental: EquipmentRental | null;
        combined_total: number;
      }>('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          court_id: payload.courtId,
          walkin_name: payload.walkinName,
          walkin_phone: payload.walkinPhone,
          start_time: payload.startTime,
          end_time: payload.endTime,
          booking_source: payload.bookingSource ?? 'walk_in',
          payment_status: payload.paymentStatus ?? 'paid',
          notes: payload.notes,
          equipment_items: payload.equipmentItems,
          issue_equipment_now: payload.issueEquipmentNow,
        }),
      });
      setFeedback({
        type: 'ok',
        msg: res.rental
          ? `Walk-in booking created for ${payload.walkinName} on ${courtName} + Equipment Rental #R${res.rental.id} (${res.rental.status}). Combined Total: ${formatMMK(res.combined_total)}.`
          : `Walk-in booking created for ${payload.walkinName} on ${courtName} (${formatDateTimeRange12(
              payload.startTime,
              payload.endTime
            )}).`,
      });
      await Promise.all([loadWalkGrid(), loadAll()]);
      return true;
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Failed to create walk-in booking.',
      });
      return false;
    } finally {
      setSubmittingWalkIn(false);
    }
  };

  const handleBookingStatus = async (id: number, status?: string, payment_status?: string) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/bookings/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, payment_status }),
      });
      setFeedback({ type: 'ok', msg: `Booking #${id} updated.` });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Update failed.',
      });
    }
  };

  const handleReschedule = async (
    id: number,
    equipmentResolution?: 'reduce' | 'remove'
  ) => {
    setFeedback(null);
    const hr = Number(rescheduleHour);
    const startTime = `${rescheduleDate} ${String(hr).padStart(2, '0')}:00:00`;
    const endTime = `${rescheduleDate} ${String(hr + 1).padStart(2, '0')}:00:00`;
    try {
      const res = await apiRequest<{ ok: boolean; equipment_action?: string }>(
        `/api/bookings/${id}/reschedule`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            start_time: startTime,
            end_time: endTime,
            ...(equipmentResolution ? { equipment_resolution: equipmentResolution } : {}),
          }),
        }
      );
      const eqNote =
        res.equipment_action === 'reduced'
          ? ' (attached equipment reduced to available stock)'
          : res.equipment_action === 'removed'
            ? ' (attached equipment request cancelled)'
            : '';
      setFeedback({
        type: 'ok',
        msg: `Booking #${id} rescheduled to ${formatDateTimeRange12(startTime, endTime)}${eqNote}.`,
      });
      setRescheduleConflict(null);
      setRescheduleId(null);
      await loadAll();
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.data?.code === 'EQUIPMENT_INSUFFICIENT_FOR_RESCHEDULE' &&
        Array.isArray(err.data?.conflicts)
      ) {
        setRescheduleConflict({
          bookingId: id,
          startTime,
          endTime,
          message: err.message,
          conflicts: err.data.conflicts as Array<{
            rental_item_id: number;
            equipment_id: number;
            equipment_name: string;
            requested_qty: number;
            available_qty: number;
          }>,
        });
      }
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Reschedule blocked.',
      });
    }
  };

  const resetDefaultLoanTimes = () => {
    const win = defaultLoanWindow();
    setLoanStartDate(win.startDate);
    setLoanStartTime(win.startTime);
    setLoanDueDate(win.dueDate);
    setLoanDueTime(win.dueTime);
  };

  const selectBookingForLoan = (b: Booking, navigateToEquip = false) => {
    const win = extractBookingLoanWindow(b.start_time, b.end_time);
    setLoanCustomerMode('booking');
    setLoanBookingId(b.id);
    setLoanStartDate(win.startDate);
    setLoanStartTime(win.startTime);
    setLoanDueDate(win.dueDate);
    setLoanDueTime(win.dueTime);
    setLoanNotes('');
    if (navigateToEquip) {
      const matchedEquip = equipment.find(
        (eq) => eq.available_qty > 0 && eq.sport_type === b.sport_type
      );
      if (matchedEquip) {
        setLoanEquipId(matchedEquip.id);
      }
      setFeedback(null);
      onNavigate('/staff/equipment/issue');
    }
  };

  const computeLoanDurationHours = () => {
    const startStr = `${loanStartDate} ${
      loanStartTime.length === 5 ? `${loanStartTime}:00` : loanStartTime || '17:00:00'
    }`;
    const dueStr = `${loanDueDate} ${
      loanDueTime.length === 5 ? `${loanDueTime}:00` : loanDueTime || '18:00:00'
    }`;
    return computeDurationHoursBetween(startStr, dueStr);
  };

  const handleIssueEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (loanCustomerMode === 'booking') {
      if (!loanBookingId) {
        setFeedback({ type: 'err', msg: 'Please select a court booking to link this loan.' });
        return;
      }
    } else if (loanCustomerMode === 'walkin') {
      if (loanWalkinName.trim().length < 2) {
        setFeedback({ type: 'err', msg: 'Please enter the walk-in customer name.' });
        return;
      }
    } else if (!loanCustomerId) {
      setFeedback({ type: 'err', msg: 'Please search and select a registered customer.' });
      return;
    }

    const now = new Date();
    const startStr = `${loanStartDate} ${
      loanStartTime.length === 5 ? `${loanStartTime}:00` : loanStartTime
    }`;
    const dueStr = `${loanDueDate} ${loanDueTime.length === 5 ? `${loanDueTime}:00` : loanDueTime}`;
    const startMs = Date.parse(startStr.replace(' ', 'T'));
    const dueMs = Date.parse(dueStr.replace(' ', 'T'));
    if (Number.isNaN(startMs) || Number.isNaN(dueMs) || dueMs <= startMs) {
      setFeedback({ type: 'err', msg: 'Due back date & time must be after the start date & time.' });
      return;
    }
    if (dueMs <= now.getTime()) {
      setFeedback({ type: 'err', msg: 'Due back date & time must be in the future.' });
      return;
    }

    try {
      const res = await apiRequest<{ rental: EquipmentRental }>('/api/rentals', {
        method: 'POST',
        body: JSON.stringify({
          ...(loanCustomerMode === 'booking'
            ? { booking_id: loanBookingId }
            : loanCustomerMode === 'registered'
              ? { user_id: loanCustomerId }
              : {
                  customer_name: loanWalkinName.trim(),
                  customer_phone: loanWalkinPhone.trim() || 'Walk-in',
                }),
          start_time: startStr,
          end_time: dueStr,
          issue_immediately: true,
          payment_status: 'paid',
          notes: loanNotes.trim(),
          items: [{ equipment_id: loanEquipId, qty: loanQty }],
        }),
      });
      setFeedback({
        type: 'ok',
        msg: `Issued equipment loan #R${res.rental.id} to ${res.rental.customer_name} (${formatDateTimeRange12(
          res.rental.start_time,
          res.rental.end_time
        )}) — shelf stock updated immediately.`,
      });
      setLoanWalkinName('');
      setLoanWalkinPhone('');
      setLoanNotes('');
      await loadAll();
      onNavigate('/staff/equipment');
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to issue equipment.',
      });
    }
  };

  const handleMarkRentalLost = async (rentalId: number) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/rentals/${rentalId}/lost`, {
        method: 'PATCH',
        body: JSON.stringify({ notes: `Marked Lost at reception by ${user.full_name}` }),
      });
      setFeedback({
        type: 'ok',
        msg: `Rental #R${rentalId} marked Lost and unreturned units removed from usable stock.`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to mark rental as Lost.',
      });
    }
  };

  const openReturnDrawer = (rental: EquipmentRental) => {
    if (returningRentalId === rental.id) {
      setReturningRentalId(null);
      return;
    }
    const drafts: Record<
      number,
      {
        return_qty: number;
        damaged_qty: number;
        missing_qty: number;
        return_condition: string;
        condition_notes: string;
      }
    > = {};
    for (const it of rental.items) {
      const remaining = Math.max(
        0,
        it.qty - it.returned_qty - it.damaged_qty - it.missing_qty
      );
      drafts[it.id] = {
        return_qty: remaining,
        damaged_qty: 0,
        missing_qty: 0,
        return_condition: 'good',
        condition_notes: '',
      };
    }
    const now = new Date();
    setReturnTimestampInput(
      `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(
        now.getHours()
      )}:${pad2(now.getMinutes())}:00`
    );
    setReturnPaymentStatus(rental.payment_status === 'paid' ? 'paid' : 'paid');
    setReturnItemDrafts(drafts);
    setReturningRentalId(rental.id);
  };

  const handleSubmitReturn = async (rental: EquipmentRental) => {
    setFeedback(null);
    const itemsPayload = rental.items
      .filter((it) => it.qty - it.returned_qty - it.damaged_qty - it.missing_qty > 0)
      .map((it) => {
        const d = returnItemDrafts[it.id] ?? {
          return_qty: 0,
          damaged_qty: 0,
          missing_qty: 0,
          return_condition: 'good',
          condition_notes: '',
        };
        return {
          rental_item_id: it.id,
          return_qty: Number(d.return_qty || 0),
          damaged_qty: Number(d.damaged_qty || 0),
          missing_qty: Number(d.missing_qty || 0),
          return_condition: d.return_condition,
          condition_notes: d.condition_notes,
        };
      });

    try {
      const res = await apiRequest<{ rental: EquipmentRental }>(
        `/api/rentals/${rental.id}/return`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            items: itemsPayload,
            returned_at: returnTimestampInput || undefined,
            payment_status: returnPaymentStatus,
          }),
        }
      );
      setFeedback({
        type: 'ok',
        msg: `Return processed for #R${rental.id} → Status: ${res.rental.status}.`,
      });
      setReturningRentalId(null);
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to record equipment return.',
      });
    }
  };

  const handleCreateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const hr = Number(clsHour);
    const dur = Number(clsDurationHours) || 1;
    const endHr = Math.min(22, hr + dur);
    if (endHr <= hr) {
      setFeedback({ type: 'err', msg: 'Selected start time and duration exceed complex closing hour (10:00 PM).' });
      return;
    }
    const startTime = `${clsDate} ${String(hr).padStart(2, '0')}:00:00`;
    const endTime = `${clsDate} ${String(endHr).padStart(2, '0')}:00:00`;
    const targetCourt = courts.find((c) => c.id === clsCourtId);
    try {
      await apiRequest('/api/classes', {
        method: 'POST',
        body: JSON.stringify({
          title: clsTitle,
          sport_type: targetCourt?.sport_type ?? 'badminton',
          coach_name: clsCoach,
          court_id: clsCourtId,
          start_time: startTime,
          end_time: endTime,
          max_places: Number(clsMax),
          price: Number(clsPrice),
        }),
      });
      setFeedback({
        type: 'ok',
        msg: `Class "${clsTitle}" created on ${targetCourt?.name ?? 'Court'} (${formatDateTimeRange12(
          startTime,
          endTime
        )}).`,
      });
      setClsTitle('');
      setClsCoach('');
      await loadAll();
      onNavigate('/staff/classes');
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to schedule class.',
      });
    }
  };

  const handleCancelClass = async (classId: number, title: string) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/classes/${classId}/cancel`, { method: 'PATCH' });
      setFeedback({ type: 'ok', msg: `Class "${title}" cancelled and court slot released.` });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to cancel class.',
      });
    }
  };

  const handleToggleClassRoster = async (classId: number) => {
    if (expandedClassId === classId) {
      setExpandedClassId(null);
      return;
    }
    setExpandedClassId(classId);
    setLoadingRosterId(classId);
    try {
      const res = await apiRequest<{ enrolments: ClassEnrolment[] }>(
        `/api/classes/${classId}/enrolments`
      );
      setClassEnrolmentsMap((prev) => ({ ...prev, [classId]: res.enrolments }));
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to load enrolled roster.',
      });
    } finally {
      setLoadingRosterId(null);
    }
  };

  const handleAssignMembership = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setUpgradingMember(true);
    const targetCustomer = customers.find((c) => c.id === assignCustomerId);
    const targetPlan = plans.find((p) => p.id === assignPlanId);
    try {
      const res = await apiRequest<{
        id: number;
        expiry_date: string;
        upgraded_from?: string | null;
      }>('/api/memberships/assign', {
        method: 'POST',
        body: JSON.stringify({
          user_id: assignCustomerId,
          plan_id: assignPlanId,
          start_date: assignStartDate || todayIsoDate(),
        }),
      });
      setFeedback({
        type: 'ok',
        msg: res.upgraded_from
          ? `Upgraded ${targetCustomer?.full_name ?? 'customer'} from ${res.upgraded_from} to ${
              targetPlan?.name ?? 'membership plan'
            } (expires ${res.expiry_date}).`
          : `Upgraded ${targetCustomer?.full_name ?? 'customer'} to ${
              targetPlan?.name ?? 'member'
            } (expires ${res.expiry_date}).`,
      });
      await loadAll();
      onNavigate('/staff/members');
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Failed to assign membership.',
      });
    } finally {
      setUpgradingMember(false);
    }
  };

  const handleUpdateCourtStatus = async (
    court: Court,
    nextStatus: 'active' | 'closed' | 'maintenance'
  ) => {
    setFeedback(null);
    setUpdatingCourtId(court.id);
    const notes = (courtNoteEdits[court.id] ?? court.notes ?? '').trim();
    try {
      const res = await apiRequest<{ court: Court }>(`/api/courts/${court.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, notes }),
      });
      const statusLabel =
        nextStatus === 'active'
          ? 'Open (Active)'
          : nextStatus === 'closed'
            ? 'Closed'
            : 'Under Maintenance';
      setFeedback({
        type: 'ok',
        msg: `${court.name} set to ${statusLabel} · Managed by ${res.court.updated_by_name || user.full_name}.`,
      });
      await Promise.all([loadAll(), isWalkBookSection ? loadWalkGrid() : Promise.resolve()]);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to update field status.',
      });
    } finally {
      setUpdatingCourtId(null);
    }
  };

  const todayStr = todayIsoDate();
  const todaysBookings = bookings.filter((b) => b.start_time.startsWith(todayStr));

  // Build 5-day window (supports stepping back 5 days or forward 5 days from today)
  const calendarDays = buildFiveDayWindow(calendarStartOffset);
  const calendarRangeLabel = formatCalendarRangeLabel(calendarDays);

  const sportCardStyles: Record<string, string> = {
    badminton: 'bg-[#16A34A] hover:bg-[#15803D] text-white',
    futsal: 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white',
    basketball: 'bg-[#D94E0F] hover:bg-[#C2410C] text-white',
    tennis: 'bg-[#0F766E] hover:bg-[#115E59] text-white',
    padel: 'bg-[#7C3AED] hover:bg-[#6D28D9] text-white',
  };

  const sportBadgeBg: Record<string, string> = {
    badminton: 'bg-[#16A34A] text-white',
    futsal: 'bg-[#2563EB] text-white',
    basketball: 'bg-[#D94E0F] text-white',
    tennis: 'bg-[#0F766E] text-white',
    padel: 'bg-[#7C3AED] text-white',
  };

  const calendarCourts =
    calendarSportFilter === 'all'
      ? courts
      : courts.filter((c) => c.sport_type === calendarSportFilter);

  const selectedCalendarBooking =
    bookings.find((b) => b.id === selectedCalendarBookingId) ?? null;

  const tabs = [
    { label: "Today's Schedule", path: '/staff' },
    { label: 'Walk-In Booking', path: '/staff/book' },
    { label: 'Fields & Status', path: '/staff/courts' },
    { label: 'Check-In & All', path: '/staff/bookings' },
    { label: 'Equipment Desk', path: '/staff/equipment' },
    { label: 'Classes', path: '/staff/classes' },
    { label: 'Members', path: '/staff/members' },
  ];

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#DDE4EE] pb-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold uppercase text-[#0B1F3A]">
            Staff Operations · {user.full_name}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Reception desk, sport-coded court calendar, field status, and desk equipment loans
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-[#DDE4EE] rounded-lg">
          {tabs.map((t) => {
            const active =
              subPath === t.path ||
              (t.path === '/staff/book' && walkCourtIdFromRoute !== null) ||
              (t.path === '/staff/equipment' && subPath.startsWith('/staff/equipment/')) ||
              (t.path === '/staff/classes' && subPath.startsWith('/staff/classes/')) ||
              (t.path === '/staff/members' && subPath.startsWith('/staff/members/'));
            return (
              <button
                key={t.path}
                type="button"
                onClick={() => onNavigate(t.path)}
                className={`px-3 py-1.5 min-h-[36px] rounded text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#0B1F3A] text-[#C6FF00]'
                    : 'text-slate-600 hover:text-[#0B1F3A]'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`px-4 py-3 rounded-lg text-sm font-medium border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-red-50 text-red-800 border-red-200'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {loading && subPath === '/staff' && (
        <div className="bg-white border border-[#DDE4EE] rounded-lg p-8 text-sm text-slate-500">
          Loading staff reception schedule...
        </div>
      )}

      {/* TODAY'S SCHEDULE & DAILY REPORT */}
      {subPath === '/staff' && !loading && (
        <div className="space-y-6">
          {dailySnapshot && (
            <div className="grid sm:grid-cols-4 gap-4">
              <div className="bg-white border border-[#DDE4EE] rounded-lg p-4">
                <div className="text-xs text-slate-500">Today&apos;s Bookings</div>
                <div className="font-mono-num text-2xl font-bold text-[#0B1F3A] mt-1">
                  {dailySnapshot.totalBookings}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {dailySnapshot.cancellations} cancelled today
                </div>
              </div>
              <div className="bg-white border border-[#DDE4EE] rounded-lg p-4">
                <div className="text-xs text-slate-500">Court Utilisation</div>
                <div className="font-mono-num text-2xl font-bold text-[#FF6B1A] mt-1">
                  {dailySnapshot.utilisationPct}%
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {dailySnapshot.activeCourtsCount} active courts open
                </div>
              </div>
              <div className="bg-white border border-[#DDE4EE] rounded-lg p-4">
                <div className="text-xs text-slate-500">Equipment Loans Out</div>
                <div className="font-mono-num text-2xl font-bold text-[#0B1F3A] mt-1">
                  {dailySnapshot.loansOutCount}{' '}
                  <span
                    className={`text-sm ${
                      dailySnapshot.overdueLoansCount > 0 ? 'text-[#EF4444]' : 'text-slate-400'
                    }`}
                  >
                    ({dailySnapshot.overdueLoansCount} overdue)
                  </span>
                </div>
              </div>
              <div className="bg-white border border-[#DDE4EE] rounded-lg p-4 flex flex-col justify-between">
                <div className="text-xs text-slate-500">All Equipment Rentals</div>
                <div className="flex items-center justify-between gap-2 mt-1">
                  <span className="font-mono-num text-2xl font-bold text-[#0B1F3A]">
                    {rentals.filter((r) => r.status !== 'Requested' && r.status !== 'Cancelled').length}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setCheckInMode('watchlist');
                      onNavigate('/staff/bookings');
                    }}
                    className="min-h-[34px] px-3 rounded bg-[#0B1F3A] text-[#C6FF00] text-[11px] font-bold uppercase cursor-pointer"
                  >
                    Rent List →
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Schedule Controls & View Switcher */}
          <div className="bg-white border border-[#DDE4EE] rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                {scheduleView === 'calendar'
                  ? '5-Day Court Booking Calendar'
                  : scheduleView === 'queue'
                    ? `Today's Reception Check-In Queue (${todayStr})`
                    : "Today's Court Timeline"}
              </h2>
              {scheduleView === 'calendar' && (
                <>
                  <select
                    aria-label="Filter calendar by sport"
                    value={calendarSportFilter}
                    onChange={(e) => setCalendarSportFilter(e.target.value)}
                    className="min-h-[36px] px-3 rounded-lg border border-slate-300 text-xs font-semibold text-[#0B1F3A] bg-white"
                  >
                    <option value="all">All Sports ({courts.length} Courts)</option>
                    <option value="badminton">Badminton (Green)</option>
                    <option value="futsal">Futsal (Blue)</option>
                    <option value="tennis">Tennis (Teal)</option>
                    <option value="padel">Padel (Purple)</option>
                  </select>

                  <div
                    data-testid="calendar-day-nav"
                    className="inline-flex items-center gap-1 bg-slate-50 border border-[#DDE4EE] rounded-lg p-1"
                  >
                    <button
                      type="button"
                      aria-label="Previous 5 days"
                      title="Previous 5 days"
                      onClick={() => setCalendarStartOffset((prev) => prev - 5)}
                      className="min-h-[34px] min-w-[34px] px-2 rounded border border-transparent hover:border-[#DDE4EE] hover:bg-white text-[#0B1F3A] flex items-center justify-center cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span
                      data-testid="calendar-range-label"
                      className="px-2 text-xs font-mono-num font-bold text-[#0B1F3A] whitespace-nowrap"
                    >
                      {calendarRangeLabel}
                    </span>
                    {calendarStartOffset !== 0 && (
                      <button
                        type="button"
                        onClick={() => setCalendarStartOffset(0)}
                        className="min-h-[28px] px-2 rounded bg-[#0B1F3A] text-[#C6FF00] text-[11px] font-bold cursor-pointer"
                      >
                        Today
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Next 5 days"
                      title="Next 5 days"
                      onClick={() => setCalendarStartOffset((prev) => prev + 5)}
                      className="min-h-[34px] min-w-[34px] px-2 rounded border border-transparent hover:border-[#DDE4EE] hover:bg-white text-[#0B1F3A] flex items-center justify-center cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {scheduleView === 'calendar' && (
                <div className="hidden xl:flex items-center gap-3 text-[11px] font-semibold text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#16A34A]" /> Badminton
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#2563EB]" /> Futsal
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#0F766E]" /> Tennis
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#7C3AED]" /> Padel
                  </span>
                </div>
              )}

              <div
                role="tablist"
                aria-label="Staff schedule view mode"
                className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-[#DDE4EE] rounded-lg"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={scheduleView === 'calendar'}
                  onClick={() => setScheduleView('calendar')}
                  className={`px-3 py-1.5 min-h-[34px] rounded text-xs font-semibold cursor-pointer ${
                    scheduleView === 'calendar'
                      ? 'bg-[#0B1F3A] text-[#C6FF00]'
                      : 'text-slate-600 hover:text-[#0B1F3A]'
                  }`}
                >
                  Sport Calendar
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scheduleView === 'queue'}
                  onClick={() => setScheduleView('queue')}
                  className={`px-3 py-1.5 min-h-[34px] rounded text-xs font-semibold cursor-pointer ${
                    scheduleView === 'queue'
                      ? 'bg-[#0B1F3A] text-[#C6FF00]'
                      : 'text-slate-600 hover:text-[#0B1F3A]'
                  }`}
                >
                  Check-In Queue
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scheduleView === 'timeline'}
                  onClick={() => setScheduleView('timeline')}
                  className={`px-3 py-1.5 min-h-[34px] rounded text-xs font-semibold cursor-pointer ${
                    scheduleView === 'timeline'
                      ? 'bg-[#0B1F3A] text-[#C6FF00]'
                      : 'text-slate-600 hover:text-[#0B1F3A]'
                  }`}
                >
                  Slot Timeline
                </button>
              </div>
            </div>
          </div>

          {/* VIEW 1: Sport-Colored Multi-Day Resource Calendar Grid */}
          {scheduleView === 'calendar' && (
            <div className="space-y-4">
              {selectedCalendarBooking && (
                <div className="bg-[#0B1F3A] text-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="font-mono-num text-xs text-[#C6FF00] font-bold uppercase">
                      Selected Booking #B{selectedCalendarBooking.id} · {selectedCalendarBooking.court_name}
                    </div>
                    <div className="text-sm font-semibold mt-0.5">
                      {selectedCalendarBooking.customer_name} ({selectedCalendarBooking.customer_phone}) ·{' '}
                      <span className="font-mono-num">
                        {formatDateTimeRange12(
                          selectedCalendarBooking.start_time,
                          selectedCalendarBooking.end_time
                        )}
                      </span>{' '}
                      · <span className="font-mono-num text-[#C6FF00]">{formatMMK(selectedCalendarBooking.total_price)}</span>
                      <span className={`ml-2 ss-status-chip ss-status-${selectedCalendarBooking.status}`}>
                        {selectedCalendarBooking.status.replace('_', '-')}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedCalendarBooking.payment_status === 'unpaid' &&
                      selectedCalendarBooking.status !== 'cancelled' && (
                        <button
                          type="button"
                          onClick={() => handleBookingStatus(selectedCalendarBooking.id, undefined, 'paid')}
                          className="px-3 py-1.5 min-h-[36px] rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                        >
                          Mark Paid
                        </button>
                      )}
                    {(selectedCalendarBooking.status === 'confirmed' ||
                      selectedCalendarBooking.status === 'pending') && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            handleBookingStatus(selectedCalendarBooking.id, 'completed', 'paid')
                          }
                          className="px-3 py-1.5 min-h-[36px] rounded bg-[#C6FF00] text-[#0B1F3A] text-xs font-bold cursor-pointer"
                        >
                          Check In (Paid)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleBookingStatus(selectedCalendarBooking.id, 'no_show')}
                          className="px-3 py-1.5 min-h-[36px] rounded border border-amber-400 text-amber-300 text-xs font-semibold cursor-pointer"
                        >
                          No-Show
                        </button>
                        <button
                          type="button"
                          onClick={() => handleBookingStatus(selectedCalendarBooking.id, 'cancelled')}
                          className="px-3 py-1.5 min-h-[36px] rounded border border-rose-400 text-rose-300 text-xs font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedCalendarBookingId(null)}
                      className="px-2.5 py-1.5 min-h-[36px] rounded text-slate-300 hover:text-white text-xs cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

              <div className="bg-white border border-[#DDE4EE] rounded-xl overflow-hidden shadow-xs">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[920px] border-collapse text-left">
                    <thead>
                      <tr className="bg-[#F8FAFC] border-b border-[#DDE4EE]">
                        <th className="w-56 p-3.5 text-xs font-bold uppercase tracking-wide text-slate-500 border-r border-[#DDE4EE]">
                          Court Resource
                        </th>
                        {calendarDays.map((day) => (
                          <th
                            key={day.iso}
                            className={`p-3 text-center border-r last:border-r-0 border-[#DDE4EE] ${
                              day.isToday
                                ? 'bg-[#ECFDF5]/60'
                                : day.isPast
                                  ? 'bg-slate-100/70'
                                  : ''
                            }`}
                          >
                            <div
                              className={`text-[11px] font-medium ${
                                day.isToday
                                  ? 'text-emerald-700 font-semibold'
                                  : day.isPast
                                    ? 'text-slate-400'
                                    : 'text-slate-500'
                              }`}
                            >
                              {day.isToday ? 'Today' : day.weekday}
                            </div>
                            <div className="text-sm font-bold text-[#0B1F3A] font-mono-num">
                              {day.shortDate}
                            </div>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DDE4EE]">
                      {calendarCourts.map((court) => {
                        const isMaint = court.status === 'maintenance';
                        const isClosed = court.status === 'closed';
                        const isBlocked = isMaint || isClosed;
                        const badgeClass =
                          sportBadgeBg[court.sport_type] ?? 'bg-[#0B1F3A] text-white';
                        const cardClass =
                          sportCardStyles[court.sport_type] ?? 'bg-[#0B1F3A] text-white';

                        return (
                          <tr key={court.id} className="align-top">
                            {/* Left Court Resource Column */}
                            <td className="p-3.5 bg-[#FAFBFD] border-r border-[#DDE4EE]">
                              <div className="flex items-center gap-3">
                                <span
                                  className={`w-9 h-9 rounded-full shrink-0 flex items-center justify-center ${badgeClass}`}
                                >
                                  <SportIcon sport={court.sport_type} className="w-4 h-4" />
                                </span>
                                <div className="min-w-0">
                                  <div className="font-semibold text-sm text-[#0B1F3A] leading-tight">
                                    {court.name}
                                  </div>
                                  <div className="text-[11px] text-slate-500 mt-0.5 font-mono-num">
                                    {sportLabel(court.sport_type)} · {formatMMK(court.hourly_price)}/hr
                                  </div>
                                  {isMaint && (
                                    <div className="text-[10px] font-bold uppercase text-[#D94E0F] mt-0.5">
                                      Maintenance{court.updated_by_name ? ` · ${court.updated_by_name}` : ''}
                                    </div>
                                  )}
                                  {isClosed && (
                                    <div className="text-[10px] font-bold uppercase text-slate-700 mt-0.5">
                                      Closed{court.updated_by_name ? ` · ${court.updated_by_name}` : ''}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>

                            {/* 5 Day Columns */}
                            {calendarDays.map((day) => {
                              const dayBookings = bookings
                                .filter(
                                  (b) =>
                                    b.court_id === court.id &&
                                    b.start_time.startsWith(day.iso) &&
                                    b.status !== 'cancelled'
                                )
                                .sort((a, b) => a.start_time.localeCompare(b.start_time));

                              const dayClasses = classes.filter(
                                (cls) =>
                                  cls.court_id === court.id &&
                                  cls.start_time.startsWith(day.iso) &&
                                  cls.status === 'scheduled'
                              );

                              return (
                                <td
                                  key={day.iso}
                                  className={`p-2 border-r last:border-r-0 border-[#DDE4EE] min-h-[108px] ${
                                    isClosed
                                      ? 'bg-slate-200/70'
                                      : isMaint
                                        ? 'bg-rose-50/60'
                                        : day.isToday
                                          ? 'bg-[#F8FAFC]'
                                          : day.isPast
                                            ? 'bg-slate-50/70'
                                            : 'bg-white'
                                  }`}
                                >
                                  <div className="space-y-1.5">
                                    {dayBookings.map((b) => {
                                      const isSelected = selectedCalendarBookingId === b.id;
                                      return (
                                        <button
                                          key={`b-${b.id}`}
                                          type="button"
                                          onClick={() =>
                                            setSelectedCalendarBookingId(
                                              isSelected ? null : b.id
                                            )
                                          }
                                          className={`w-full text-left rounded-md p-2.5 transition-shadow cursor-pointer shadow-xs ${cardClass} ${
                                            isSelected ? 'ring-2 ring-[#0B1F3A] ring-offset-1' : ''
                                          }`}
                                        >
                                          <div className="flex items-center justify-between gap-1 text-[10px] font-mono-num">
                                            <span className="opacity-95">
                                              {formatTime24To12(b.start_time.slice(11, 16))} –{' '}
                                              {formatTime24To12(b.end_time.slice(11, 16))}
                                            </span>
                                            <span
                                              className={`ss-status-chip ss-status-${b.status} !text-[9px] !py-0.5 !px-1.5`}
                                            >
                                              {b.status.replace('_', '-')}
                                            </span>
                                          </div>
                                          <div className="font-bold text-xs mt-1 leading-snug truncate">
                                            {b.customer_name}
                                          </div>
                                          <div className="text-[11px] opacity-90 truncate">
                                            {b.booking_source === 'walk_in'
                                              ? 'Walk-in desk'
                                              : b.booking_source === 'phone'
                                                ? 'Phone booking'
                                                : 'Online booking'}
                                          </div>
                                          <div className="flex items-center justify-between font-mono-num text-[11px] font-bold mt-1.5 opacity-95">
                                            <span>#B{b.id}</span>
                                            <span className="uppercase text-[10px]">{b.payment_status}</span>
                                          </div>
                                        </button>
                                      );
                                    })}

                                    {dayClasses.map((cls) => (
                                      <div
                                        key={`cls-${cls.id}`}
                                        className={`w-full rounded-md p-2.5 border border-white/40 ${cardClass}`}
                                      >
                                        <div className="flex items-center justify-between gap-1 text-[10px] font-mono-num opacity-90">
                                          <span>
                                            {formatTime24To12(cls.start_time.slice(11, 16))} –{' '}
                                            {formatTime24To12(cls.end_time.slice(11, 16))}
                                          </span>
                                          <span className="font-sans font-bold uppercase">Class</span>
                                        </div>
                                        <div className="font-bold text-xs mt-1 leading-snug truncate">
                                          {cls.title}
                                        </div>
                                        <div className="text-[11px] opacity-90 truncate">
                                          {cls.coach_name}
                                        </div>
                                        <div className="font-mono-num text-[11px] font-bold mt-1.5 opacity-95">
                                          {cls.enrolled_count ?? 0}/{cls.max_places} enrolled
                                        </div>
                                      </div>
                                    ))}

                                    {dayBookings.length === 0 &&
                                      dayClasses.length === 0 &&
                                      isBlocked && (
                                        <div className="text-[11px] text-slate-700/80 font-medium py-4 text-center">
                                          {isClosed ? 'Field Closed' : 'Court Under Maintenance'}
                                        </div>
                                      )}
                                  </div>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* VIEW 2: Today's Court Check-In Queue */}
          {scheduleView === 'queue' && (
            <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-xl font-bold uppercase text-[#0B1F3A]">
                  Today&apos;s Court Check-In Queue
                </h3>
                <span className="text-xs font-mono-num text-slate-500">
                  {todaysBookings.length} booking(s) today
                </span>
              </div>
              {todaysBookings.length === 0 ? (
                <p className="text-sm text-slate-500">No bookings scheduled for today yet.</p>
              ) : (() => {
                const queueExpanded = isListExpanded('staff-queue');
                const queuePreview = sliceForPreview(todaysBookings, queueExpanded, 6);
                return (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="text-xs uppercase text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-2 pr-3">Time</th>
                          <th className="py-2 pr-3">Court &amp; Gear</th>
                          <th className="py-2 pr-3">Customer</th>
                          <th className="py-2 pr-3 text-right">Amount</th>
                          <th className="py-2 pr-3">Status / Payment</th>
                          <th className="py-2 text-right">Desk Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {queuePreview.visible.map((b) => (
                          <tr key={b.id}>
                            <td className="py-2.5 pr-3 font-mono-num text-xs">
                              {formatTime24To12(b.start_time.slice(11, 16))} –{' '}
                              {formatTime24To12(b.end_time.slice(11, 16))}
                            </td>
                            <td className="py-2.5 pr-3">
                              <div className="font-semibold text-[#0B1F3A]">{b.court_name}</div>
                              {b.equipment_items_summary && b.equipment_items_summary.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1 mt-1">
                                  {b.equipment_items_summary.map((eq) => (
                                    <span
                                      key={eq.equipment_id}
                                      title={`${eq.qty}× ${eq.name}`}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-semibold text-[#0B1F3A]"
                                    >
                                      <SportIcon sport={eq.sport_type} className="w-3 h-3 text-[#FF6B1A]" />
                                      <span className="font-mono-num">{eq.qty}×</span>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 pr-3">
                              {b.customer_name}
                              <div className="text-xs text-slate-500">{b.customer_phone}</div>
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono-num font-semibold">
                              {formatMMK(b.total_price)}
                            </td>
                            <td className="py-2.5 pr-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className={`ss-status-chip ss-status-${b.status}`}>
                                  {b.status.replace('_', '-')}
                                </span>
                                <span className={`ss-status-chip ss-pay-${b.payment_status}`}>
                                  {b.payment_status}
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 text-right space-x-2 whitespace-nowrap">
                              {b.payment_status === 'unpaid' && b.status !== 'cancelled' && (
                                <button
                                  type="button"
                                  onClick={() => handleBookingStatus(b.id, undefined, 'paid')}
                                  className="px-2.5 py-1 rounded bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                                >
                                  Mark Paid
                                </button>
                              )}
                              {(b.status === 'confirmed' || b.status === 'pending') && (
                                <button
                                  type="button"
                                  onClick={() => handleBookingStatus(b.id, 'completed', 'paid')}
                                  className="px-2.5 py-1 rounded bg-[#0B1F3A] text-[#C6FF00] text-xs font-semibold cursor-pointer"
                                >
                                  Check In
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <ViewAllFooter
                    total={queuePreview.total}
                    visibleCount={queuePreview.visible.length}
                    limit={6}
                    expanded={queueExpanded}
                    onToggle={() => toggleListExpanded('staff-queue')}
                    itemLabel="bookings"
                  />
                </>
                );
              })()}
            </div>
          )}

          {/* VIEW 3: Today's Court Timeline */}
          {scheduleView === 'timeline' && (
            <SlotGrid
              grid={todayGrid}
              selectedCourtId={null}
              selectedStartTime={null}
              onSelectSlot={() => {}}
            />
          )}
        </div>
      )}

      {/* WALK-IN / PHONE BOOKING — STAGE 1: 2D COMPLEX MAP (NO CONFIRM PANEL HERE) */}
      {subPath === '/staff/book' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#DDE4EE] rounded-xl p-4 sm:p-5 space-y-3">
            <div className="font-mono-num text-xs font-bold text-[#FF6B1A]">
              STEP 1 OF 2 · CHOOSE DATE &amp; SPORT, THEN CLICK A COURT ON THE 2D MAP
            </div>
            <div className="grid sm:grid-cols-3 gap-4 items-end">
              <div>
                <label htmlFor="walk-date" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                  Booking Date
                </label>
                <input
                  id="walk-date"
                  type="date"
                  min={todayStr}
                  value={walkDate}
                  onChange={(e) => setWalkDate(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded border border-slate-300 text-sm font-mono-num"
                />
              </div>

              <div>
                <label htmlFor="walk-sport" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                  Sport Filter
                </label>
                <select
                  id="walk-sport"
                  value={walkSport}
                  onChange={(e) => setWalkSport(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded border border-slate-300 text-sm bg-white"
                >
                  <option value="all">All Sports</option>
                  <option value="badminton">Badminton</option>
                  <option value="futsal">Futsal</option>
                  <option value="tennis">Tennis</option>
                  <option value="padel">Padel</option>
                </select>
              </div>

              <button
                type="button"
                onClick={loadWalkGrid}
                className="min-h-[42px] px-4 rounded bg-[#0B1F3A] text-white text-xs font-bold uppercase cursor-pointer"
              >
                Refresh Availability
              </button>
            </div>
          </div>

          <ComplexFloorPlan
            grid={walkGrid}
            searchDate={walkDate}
            onSelectCourt={(courtId) => {
              setFeedback(null);
              onNavigate(`/staff/book/${courtId}`);
            }}
          />
        </div>
      )}

      {/* WALK-IN / PHONE BOOKING — STAGE 2: CLICKED COURT 2D DESIGN + HOURLY SESSIONS + CUSTOM TIME + WALK-IN NAME/PHONE */}
      {walkCourtIdFromRoute !== null && (() => {
        const detailRow = walkGrid.find((g) => g.court.id === walkCourtIdFromRoute) ?? null;
        if (walkGridLoading && !detailRow) {
          return (
            <div className="bg-white border border-[#DDE4EE] rounded-xl p-8 text-sm text-slate-600">
              Loading court layout and available hourly sessions...
            </div>
          );
        }
        if (!detailRow) {
          return (
            <div className="bg-white border border-[#DDE4EE] rounded-xl p-8 space-y-4">
              <p className="text-sm text-slate-600">
                Court not found or unavailable. Return to the 2D Complex Map to choose a court.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('/staff/book')}
                className="min-h-[40px] px-4 rounded-lg bg-[#0B1F3A] text-[#C6FF00] text-xs font-bold uppercase cursor-pointer"
              >
                ← Back to 2D Complex Map
              </button>
            </div>
          );
        }
        return (
          <CourtDetailBooking
            row={detailRow}
            searchDate={walkDate}
            minDate={todayStr}
            onChangeDate={(nextDate) => setWalkDate(nextDate)}
            onBackToMap={() => {
              setFeedback(null);
              onNavigate('/staff/book');
            }}
            membership={null}
            isWalkIn={true}
            onConfirmBooking={handleWalkInConfirmBooking}
            submittingBooking={submittingWalkIn}
          />
        );
      })()}

      {/* FIELDS & COURTS OPEN / CLOSE / MAINTENANCE OPERATIONS */}
      {subPath === '/staff/courts' && (() => {
        const openCount = courts.filter((c) => c.status === 'active').length;
        const maintCount = courts.filter((c) => c.status === 'maintenance').length;
        const closedCount = courts.filter((c) => c.status === 'closed').length;
        const visibleCourts =
          fieldFilterStatus === 'all'
            ? courts
            : courts.filter((c) => c.status === fieldFilterStatus);

        return (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="bg-white border border-[#DDE4EE] rounded-xl p-4">
                <div className="text-xs text-slate-500">Total Fields &amp; Courts</div>
                <div className="font-mono-num text-2xl font-bold text-[#0B1F3A] mt-1">
                  {courts.length}
                </div>
              </div>
              <div className="bg-white border border-emerald-200 rounded-xl p-4">
                <div className="text-xs text-emerald-700 font-semibold">Open (Active)</div>
                <div className="font-mono-num text-2xl font-bold text-emerald-700 mt-1">
                  {openCount}
                </div>
              </div>
              <div className="bg-white border border-amber-200 rounded-xl p-4">
                <div className="text-xs text-[#D94E0F] font-semibold">Under Maintenance</div>
                <div className="font-mono-num text-2xl font-bold text-[#D94E0F] mt-1">
                  {maintCount}
                </div>
              </div>
              <div className="bg-white border border-slate-300 rounded-xl p-4">
                <div className="text-xs text-slate-700 font-semibold">Closed</div>
                <div className="font-mono-num text-2xl font-bold text-slate-800 mt-1">
                  {closedCount}
                </div>
              </div>
            </div>

            <div className="bg-white border border-[#DDE4EE] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                  Field Operations · Open, Close &amp; Maintenance Control
                </h2>
                <p className="text-xs text-slate-500">
                  Every field tracks who opened, closed, or is currently maintaining it.
                </p>
              </div>
              <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { key: 'all', label: `All (${courts.length})` },
                    { key: 'active', label: `Open (${openCount})` },
                    { key: 'maintenance', label: `Maintenance (${maintCount})` },
                    { key: 'closed', label: `Closed (${closedCount})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setFieldFilterStatus(tab.key)}
                    className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                      fieldFilterStatus === tab.key
                        ? 'bg-[#0B1F3A] text-[#C6FF00]'
                        : 'text-slate-600 hover:text-[#0B1F3A]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              {visibleCourts.map((court) => {
                const isUpdating = updatingCourtId === court.id;
                const statusBadge =
                  court.status === 'active'
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : court.status === 'maintenance'
                      ? 'bg-amber-100 text-[#9A3412] border-amber-300'
                      : 'bg-slate-800 text-white border-slate-900';
                const statusLabel =
                  court.status === 'active'
                    ? 'Open'
                    : court.status === 'maintenance'
                      ? 'Under Maintenance'
                      : 'Closed';

                return (
                  <div
                    key={court.id}
                    data-testid={`staff-field-card-${court.id}`}
                    className="bg-white border border-[#DDE4EE] rounded-xl p-5 space-y-4 min-w-0"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-10 h-10 rounded-lg bg-[#0B1F3A] text-[#C6FF00] flex items-center justify-center shrink-0">
                          <SportIcon sport={court.sport_type} className="w-5 h-5" />
                        </span>
                        <div className="min-w-0">
                          <h3 className="font-display text-xl font-bold uppercase text-[#0B1F3A] truncate">
                            {court.name}
                          </h3>
                          <p className="text-xs text-slate-500 font-mono-num">
                            {sportLabel(court.sport_type)} · {formatTime24To12(court.open_time)} –{' '}
                            {formatTime24To12(court.close_time)} · {formatMMK(court.hourly_price)}/hr
                          </p>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 px-2.5 py-1 rounded-full border text-[11px] font-bold uppercase ${statusBadge}`}
                      >
                        {statusLabel}
                      </span>
                    </div>

                    {/* Who manages / maintains / opened / closed this field */}
                    <div className="rounded-lg bg-[#F8FAFC] border border-[#DDE4EE] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="text-slate-500">
                          {court.status === 'maintenance'
                            ? 'Maintained by:'
                            : court.status === 'closed'
                              ? 'Closed by:'
                              : 'Opened / Managed by:'}
                        </span>{' '}
                        <span className="font-bold text-[#0B1F3A]">
                          {court.updated_by_name || 'Complex Reception'}
                        </span>
                      </div>
                      {court.status_updated_at && (
                        <span className="font-mono-num text-[11px] text-slate-500">
                          {court.status_updated_at.slice(0, 16)}
                        </span>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor={`field-note-${court.id}`}
                        className="block text-[11px] font-semibold text-[#0B1F3A] mb-1"
                      >
                        Field Condition / Maintenance / Closure Note
                      </label>
                      <input
                        id={`field-note-${court.id}`}
                        type="text"
                        value={courtNoteEdits[court.id] ?? court.notes ?? ''}
                        onChange={(e) =>
                          setCourtNoteEdits((prev) => ({ ...prev, [court.id]: e.target.value }))
                        }
                        placeholder="e.g. Repainting lines, net check, or monsoon closure"
                        className="w-full min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => handleUpdateCourtStatus(court, 'active')}
                        className={`min-h-[38px] px-2.5 rounded-lg text-xs font-bold uppercase cursor-pointer transition-colors ${
                          court.status === 'active'
                            ? 'bg-emerald-600 text-white ring-2 ring-emerald-200'
                            : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300'
                        }`}
                      >
                        Open Field
                      </button>
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => handleUpdateCourtStatus(court, 'maintenance')}
                        className={`min-h-[38px] px-2.5 rounded-lg text-xs font-bold uppercase cursor-pointer transition-colors ${
                          court.status === 'maintenance'
                            ? 'bg-[#D94E0F] text-white ring-2 ring-amber-200'
                            : 'bg-amber-50 hover:bg-amber-100 text-[#9A3412] border border-amber-300'
                        }`}
                      >
                        Maintain
                      </button>
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => handleUpdateCourtStatus(court, 'closed')}
                        className={`min-h-[38px] px-2.5 rounded-lg text-xs font-bold uppercase cursor-pointer transition-colors ${
                          court.status === 'closed'
                            ? 'bg-slate-800 text-white ring-2 ring-slate-300'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300'
                        }`}
                      >
                        Close Field
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* CHECK-IN & BOOKINGS: TIMELINE LIST + RENT LIST */}
      {subPath === '/staff/bookings' && (() => {
        const sidebarCounts = getStaffSidebarCounts(bookings, rentals, maintenanceQueue, todayStr);
        const checkInMetrics = getCheckInSummaryMetrics(bookings, todayStr);
        const totalRentListCount = rentals.filter(
          (r) => r.status !== 'Requested' && r.status !== 'Cancelled'
        ).length;
        const filteredWatchlist = filterActiveWatchlist(rentals, {
          filter: watchlistFilter,
          onlyBookingLinked: rentalOnlyBookingLinked,
          query: rentalSearch,
        });
        const formattedTodayHeading = new Date().toLocaleDateString('en-GB', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        });

        return (
          <div className="space-y-5">
            {/* Top Header Row + Segmented Mode Bar (Bookings | Rent List) */}
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-3xl sm:text-4xl font-extrabold uppercase tracking-tight text-[#0B1F3A] leading-none">
                  CHECK-IN &amp; BOOKINGS
                </h2>
                <p className="text-xs text-slate-500 mt-1.5">
                  {formattedTodayHeading} ·{' '}
                  <span className="font-mono-num font-semibold text-[#0B1F3A]">
                    {checkInMetrics.totalToday}
                  </span>{' '}
                  bookings today
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Check-In & Bookings Desk Modes"
                className="inline-flex flex-wrap items-center gap-1 p-1 bg-white border border-[#DDE4EE] rounded-xl"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={checkInMode === 'bookings'}
                  data-testid="staff-sidebar-mode-bookings"
                  onClick={() => setCheckInMode('bookings')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    checkInMode === 'bookings'
                      ? 'bg-[#0B1F3A] text-[#C6FF00]'
                      : 'text-slate-600 hover:text-[#0B1F3A]'
                  }`}
                >
                  <span>Bookings</span>
                  <span
                    className={`font-mono-num text-[11px] px-1.5 py-0.5 rounded-full ${
                      checkInMode === 'bookings'
                        ? 'bg-white/15 text-[#C6FF00]'
                        : 'bg-slate-100 text-[#0B1F3A]'
                    }`}
                  >
                    {checkInMetrics.totalToday}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={checkInMode === 'watchlist'}
                  data-testid="staff-sidebar-mode-watchlist"
                  onClick={() => setCheckInMode('watchlist')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    checkInMode === 'watchlist'
                      ? 'bg-[#0B1F3A] text-[#C6FF00]'
                      : 'text-slate-600 hover:text-[#0B1F3A]'
                  }`}
                >
                  <span>Rent List</span>
                  <span
                    className={`font-mono-num text-[11px] px-1.5 py-0.5 rounded-full ${
                      checkInMode === 'watchlist'
                        ? 'bg-white/15 text-[#C6FF00]'
                        : sidebarCounts.overdue > 0
                          ? 'bg-[#FEF2F2] text-[#DC2626]'
                          : 'bg-slate-100 text-[#0B1F3A]'
                    }`}
                  >
                    {totalRentListCount}
                  </span>
                </button>
              </div>
            </div>

            {/* 4-Column KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white border border-[#DDE4EE] rounded-xl px-4 py-3.5">
                <div className="text-xs font-medium text-slate-500">
                  Arriving in the next hour
                </div>
                <div className="font-mono-num text-2xl font-bold text-[#0B1F3A] mt-1">
                  {checkInMetrics.arrivingNextHour}
                </div>
              </div>
              <div className="bg-white border border-[#DDE4EE] rounded-xl px-4 py-3.5">
                <div className="text-xs font-medium text-slate-500">
                  In progress now
                </div>
                <div className="font-mono-num text-2xl font-bold text-[#0B1F3A] mt-1">
                  {checkInMetrics.inProgressNow}
                </div>
              </div>
              <div className="bg-white border border-[#DDE4EE] rounded-xl px-4 py-3.5">
                <div className="text-xs font-medium text-slate-500">Unpaid</div>
                <div className="font-mono-num text-2xl font-bold text-[#C2410C] mt-1">
                  {checkInMetrics.unpaidActive}
                </div>
              </div>
              <div className="bg-white border border-[#DDE4EE] rounded-xl px-4 py-3.5">
                <div className="text-xs font-medium text-slate-500">
                  No-shows today
                </div>
                <div className="font-mono-num text-2xl font-bold text-[#DC2626] mt-1">
                  {checkInMetrics.noShowsToday}
                </div>
              </div>
            </div>

            {/* Full-Width Check-In Timeline / Rent List Workspace */}
            <div className="space-y-5">
                {/* MODE 1: TIMELINE BOOKINGS LIST */}
                {checkInMode === 'bookings' && (
                  <StaffCheckInTimelineList
                    bookings={bookings}
                    rentals={rentals}
                    todayStr={todayStr}
                    searchQuery={bookingsSearch}
                    onSearchChange={setBookingsSearch}
                    statusFilter={bookingsStatusFilter}
                    onStatusFilterChange={setBookingsStatusFilter}
                    dateScope={bookingsDateScope}
                    onDateScopeChange={setBookingsDateScope}
                    onBookingStatus={(bookingId, status, payment_status) =>
                      handleBookingStatus(bookingId, status, payment_status)
                    }
                    onIssueLoanForBooking={(b) => selectBookingForLoan(b, true)}
                    rescheduleId={rescheduleId}
                    onToggleReschedule={(id) => {
                      setRescheduleConflict(null);
                      setRescheduleId(id);
                    }}
                    rescheduleDate={rescheduleDate}
                    onRescheduleDateChange={(d) => {
                      setRescheduleDate(d);
                      setRescheduleConflict(null);
                    }}
                    rescheduleHour={rescheduleHour}
                    onRescheduleHourChange={(h) => {
                      setRescheduleHour(h);
                      setRescheduleConflict(null);
                    }}
                    rescheduleConflict={rescheduleConflict}
                    onSaveReschedule={(bookingId, action) =>
                      handleReschedule(bookingId, action)
                    }
                  />
                )}

                {/* MODE 2: RENT LIST (ALL EQUIPMENT RENTALS) */}
                {checkInMode === 'watchlist' && (
                  <div className="space-y-5">
                    <div
                      data-testid="staff-mode-watchlist-panel"
                      className="bg-white border border-[#DDE4EE] rounded-xl p-5 space-y-4"
                    >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                          Rent List
                        </h2>
                        <p className="text-xs text-slate-500">
                          Every customer and walk-in guest renting sports equipment with loan type, gear, rental window, fees, and desk return actions.
                        </p>
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#0B1F3A] cursor-pointer px-3 py-1.5 rounded-lg border border-[#DDE4EE] bg-[#FAFBFD]">
                        <input
                          type="checkbox"
                          checked={rentalOnlyBookingLinked}
                          onChange={(e) => setRentalOnlyBookingLinked(e.target.checked)}
                          className="w-4 h-4 accent-[#0B1F3A]"
                        />
                        Booking-Linked Only
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <input
                        type="search"
                        aria-label="Search rent list by customer, phone, loan ID, or equipment"
                        value={rentalSearch}
                        onChange={(e) => setRentalSearch(e.target.value)}
                        placeholder="Search customer, phone, #R..., #B..., or equipment..."
                        className="min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs w-full sm:w-72 bg-white"
                      />

                      <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg">
                        {(
                          [
                            { id: 'all', label: 'All' },
                            { id: 'active', label: 'Active Out' },
                            { id: 'Overdue', label: 'Overdue' },
                            { id: 'Issued', label: 'Issued' },
                            { id: 'Partially Returned', label: 'Partial' },
                            { id: 'Returned', label: 'Returned' },
                            { id: 'Lost', label: 'Lost' },
                          ] as const
                        ).map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => setWatchlistFilter(st.id)}
                            className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                              watchlistFilter === st.id
                                ? 'bg-[#0B1F3A] text-[#C6FF00]'
                                : 'text-slate-600 hover:text-[#0B1F3A]'
                            }`}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {(() => {
                      const rentExpanded = isListExpanded('staff-rent-list');
                      const rentPreview = sliceForPreview(filteredWatchlist, rentExpanded, 6);
                      return (
                      <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left">
                        <thead className="text-[11px] uppercase text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="py-2 pr-2.5">Loan Type</th>
                            <th className="py-2 pr-2.5">Customer &amp; Ph</th>
                            <th className="py-2 pr-2.5">Equipment</th>
                            <th className="py-2 pr-2.5">Rent Time</th>
                            <th className="py-2 pr-2.5 text-right">Fees</th>
                            <th className="py-2 pr-2.5">Status</th>
                            <th className="py-2 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredWatchlist.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="py-8 text-center text-xs text-slate-500">
                                No equipment rentals match this filter or search query.
                              </td>
                            </tr>
                          ) : (
                            rentPreview.visible.map((r) => {
                              const canReturn = ['Issued', 'Partially Returned', 'Overdue'].includes(
                                r.status
                              );
                              const isOpenReturn = returningRentalId === r.id;
                              const isOverdue = r.status === 'Overdue';
                              const loanType = getRentalLoanTypeLabel(r);
                              return (
                                <React.Fragment key={r.id}>
                                  <tr
                                    data-watchlist-status={r.status}
                                    className={
                                      isOverdue
                                        ? 'bg-red-50/85 border-l-4 border-l-[#EF4444]'
                                        : ''
                                    }
                                  >
                                    <td className="py-3 pl-2.5 pr-2.5 font-mono-num text-xs whitespace-nowrap">
                                      <div className="font-bold text-[#0B1F3A]">#R{r.id}</div>
                                      <span
                                        className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-sans font-bold ${
                                          loanType === 'Booking Loan'
                                            ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                            : loanType === 'Customer Account'
                                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                                        }`}
                                      >
                                        {loanType === 'Booking Loan'
                                          ? `Booking #B${r.booking_id}`
                                          : loanType}
                                      </span>
                                      {r.booking_court_name && (
                                        <div className="text-[10px] font-sans text-slate-500 mt-0.5">
                                          {r.booking_court_name}
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-3 pr-2.5 whitespace-nowrap">
                                      <div className="font-medium text-[#0B1F3A] text-xs">
                                        {r.customer_name}
                                      </div>
                                      <div className="text-[11px] font-mono-num text-slate-500">
                                        {r.customer_phone}
                                      </div>
                                    </td>
                                    <td className="py-3 pr-2.5 text-xs space-y-1">
                                      {r.items.map((it) => (
                                        <div key={it.id} className="flex items-start gap-2">
                                          <SportIcon
                                            sport={it.equipment_sport_type ?? 'general'}
                                            className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0 mt-0.5"
                                          />
                                          <div>
                                            <div className="font-semibold text-[#0B1F3A] leading-snug">
                                              {it.qty}× {it.equipment_name}
                                            </div>
                                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                              <span className="font-mono-num text-[11px] text-slate-500">
                                                {formatMMK(it.unit_price)}/hr
                                              </span>
                                              {(it.returned_qty > 0 ||
                                                it.damaged_qty > 0 ||
                                                it.missing_qty > 0) && (
                                                <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                                  Ret {it.returned_qty}
                                                  {it.damaged_qty > 0 ? ` · Dmg ${it.damaged_qty}` : ''}
                                                  {it.missing_qty > 0 ? ` · Miss ${it.missing_qty}` : ''}
                                                </span>
                                              )}
                                            </div>
                                          </div>
                                        </div>
                                      ))}
                                    </td>
                                    <td
                                      className={`py-3 pr-2.5 font-mono-num text-[11px] whitespace-nowrap ${
                                        isOverdue ? 'text-[#B91C1C] font-bold' : 'text-slate-600'
                                      }`}
                                    >
                                      <div>{r.start_time.slice(0, 10)}</div>
                                      <div>
                                        {formatTime24To12(r.start_time.slice(11, 16))} –{' '}
                                        {formatTime24To12(r.end_time.slice(11, 16))}
                                      </div>
                                    </td>
                                    <td className="py-3 pr-2.5 text-right font-mono-num font-bold text-[#0B1F3A] whitespace-nowrap text-xs">
                                      {formatMMK(r.total_price)}
                                      <div className="text-[10px] font-sans uppercase text-slate-500">
                                        {r.payment_status}
                                      </div>
                                    </td>
                                    <td className="py-3 pr-2.5 whitespace-nowrap">
                                      <span className={rentalStatusClass(r.status)}>{r.status}</span>
                                    </td>
                                    <td className="py-3 text-right whitespace-nowrap">
                                      {canReturn ? (
                                        <div className="inline-flex flex-col items-end gap-1">
                                          <button
                                            type="button"
                                            onClick={() => openReturnDrawer(r)}
                                            className="px-2.5 py-1 rounded bg-[#0B1F3A] text-[#C6FF00] text-[11px] font-bold cursor-pointer"
                                          >
                                            {isOpenReturn ? 'Close Return' : 'Process Return'}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleMarkRentalLost(r.id)}
                                            className="px-2 py-0.5 rounded border border-red-300 text-[#B91C1C] hover:bg-red-50 text-[11px] font-semibold cursor-pointer"
                                          >
                                            Mark Lost
                                          </button>
                                        </div>
                                      ) : (
                                        <span className="text-xs text-slate-400">
                                          {r.returned_at ? r.returned_at.slice(0, 16) : '—'}
                                        </span>
                                      )}
                                    </td>
                                  </tr>

                                  {isOpenReturn && (
                                    <tr className="bg-[#F8FAFC]">
                                      <td colSpan={7} className="p-4 border-t border-b border-[#0B1F3A]/20">
                                        <div className="space-y-4">
                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="font-display text-lg font-bold uppercase text-[#0B1F3A]">
                                              Record Equipment Return · Rental #R{r.id} ({r.customer_name})
                                            </div>
                                            <div className="flex flex-wrap items-center gap-3 text-xs">
                                              <label className="flex items-center gap-1.5">
                                                <span className="font-semibold text-slate-600">
                                                  Return Time:
                                                </span>
                                                <input
                                                  type="text"
                                                  value={returnTimestampInput}
                                                  onChange={(e) => setReturnTimestampInput(e.target.value)}
                                                  className="px-2 py-1 rounded border border-slate-300 font-mono-num bg-white w-44"
                                                />
                                              </label>
                                              <label className="flex items-center gap-1.5">
                                                <span className="font-semibold text-slate-600">
                                                  Payment:
                                                </span>
                                                <select
                                                  value={returnPaymentStatus}
                                                  onChange={(e) =>
                                                    setReturnPaymentStatus(
                                                      e.target.value as 'paid' | 'unpaid'
                                                    )
                                                  }
                                                  className="px-2 py-1 rounded border border-slate-300 bg-white"
                                                >
                                                  <option value="paid">Paid</option>
                                                  <option value="unpaid">Unpaid</option>
                                                </select>
                                              </label>
                                            </div>
                                          </div>

                                          <div className="space-y-3">
                                            {r.items.map((it) => {
                                              const remaining = Math.max(
                                                0,
                                                it.qty - it.returned_qty - it.damaged_qty - it.missing_qty
                                              );
                                              const draft = returnItemDrafts[it.id] ?? {
                                                return_qty: remaining,
                                                damaged_qty: 0,
                                                missing_qty: 0,
                                                return_condition: 'good',
                                                condition_notes: '',
                                              };
                                              if (remaining === 0) {
                                                return (
                                                  <div
                                                    key={it.id}
                                                    className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex justify-between"
                                                  >
                                                    <span>
                                                      <strong>{it.equipment_name}</strong> ({it.qty} units)
                                                    </span>
                                                    <span>All units already settled</span>
                                                  </div>
                                                );
                                              }
                                              return (
                                                <div
                                                  key={it.id}
                                                  className="p-3.5 rounded-xl bg-white border border-[#DDE4EE] grid sm:grid-cols-6 gap-3 items-end"
                                                >
                                                  <div className="sm:col-span-2 min-w-0">
                                                    <div className="font-semibold text-xs text-[#0B1F3A] truncate">
                                                      {it.equipment_name}
                                                    </div>
                                                    <div className="text-[11px] font-mono-num text-slate-500 mt-0.5">
                                                      Ordered: {it.qty} · Remaining: <strong>{remaining}</strong>
                                                    </div>
                                                  </div>

                                                  <div>
                                                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                                                      Return Good
                                                    </label>
                                                    <input
                                                      type="number"
                                                      min={0}
                                                      max={remaining}
                                                      value={draft.return_qty}
                                                      onChange={(e) =>
                                                        setReturnItemDrafts((prev) => ({
                                                          ...prev,
                                                          [it.id]: {
                                                            ...draft,
                                                            return_qty: Math.max(
                                                              0,
                                                              Number(e.target.value) || 0
                                                            ),
                                                          },
                                                        }))
                                                      }
                                                      className="w-full min-h-[34px] px-2 rounded border border-slate-300 text-xs font-mono-num"
                                                    />
                                                  </div>

                                                  <div>
                                                    <label className="block text-[10px] font-bold uppercase text-amber-800 mb-1">
                                                      Damaged
                                                    </label>
                                                    <input
                                                      type="number"
                                                      min={0}
                                                      max={remaining}
                                                      value={draft.damaged_qty}
                                                      onChange={(e) =>
                                                        setReturnItemDrafts((prev) => ({
                                                          ...prev,
                                                          [it.id]: {
                                                            ...draft,
                                                            damaged_qty: Math.max(
                                                              0,
                                                              Number(e.target.value) || 0
                                                            ),
                                                          },
                                                        }))
                                                      }
                                                      className="w-full min-h-[34px] px-2 rounded border border-amber-300 text-xs font-mono-num"
                                                    />
                                                  </div>

                                                  <div>
                                                    <label className="block text-[10px] font-bold uppercase text-red-700 mb-1">
                                                      Missing
                                                    </label>
                                                    <input
                                                      type="number"
                                                      min={0}
                                                      max={remaining}
                                                      value={draft.missing_qty}
                                                      onChange={(e) =>
                                                        setReturnItemDrafts((prev) => ({
                                                          ...prev,
                                                          [it.id]: {
                                                            ...draft,
                                                            missing_qty: Math.max(
                                                              0,
                                                              Number(e.target.value) || 0
                                                            ),
                                                          },
                                                        }))
                                                      }
                                                      className="w-full min-h-[34px] px-2 rounded border border-red-300 text-xs font-mono-num"
                                                    />
                                                  </div>

                                                  <div>
                                                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                                                      Condition
                                                    </label>
                                                    <select
                                                      value={draft.return_condition}
                                                      onChange={(e) =>
                                                        setReturnItemDrafts((prev) => ({
                                                          ...prev,
                                                          [it.id]: {
                                                            ...draft,
                                                            return_condition: e.target.value,
                                                          },
                                                        }))
                                                      }
                                                      className="w-full min-h-[34px] px-2 rounded border border-slate-300 text-xs bg-white"
                                                    >
                                                      <option value="excellent">Excellent</option>
                                                      <option value="good">Good</option>
                                                      <option value="fair">Fair</option>
                                                      <option value="damaged">Damaged</option>
                                                    </select>
                                                  </div>

                                                  <div className="sm:col-span-6">
                                                    <input
                                                      type="text"
                                                      value={draft.condition_notes}
                                                      onChange={(e) =>
                                                        setReturnItemDrafts((prev) => ({
                                                          ...prev,
                                                          [it.id]: {
                                                            ...draft,
                                                            condition_notes: e.target.value,
                                                          },
                                                        }))
                                                      }
                                                      placeholder="Optional condition / damage inspection notes..."
                                                      className="w-full min-h-[34px] px-3 rounded border border-slate-300 text-xs bg-white"
                                                    />
                                                  </div>
                                                </div>
                                              );
                                            })}
                                          </div>

                                          <div className="flex justify-end gap-2">
                                            <button
                                              type="button"
                                              onClick={() => setReturningRentalId(null)}
                                              className="px-4 py-2 rounded border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                                            >
                                              Cancel
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handleSubmitReturn(r)}
                                              className="px-5 py-2 rounded bg-[#C6FF00] hover:bg-[#d8ff4d] text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
                                            >
                                              Confirm Equipment Return
                                            </button>
                                          </div>
                                        </div>
                                      </td>
                                    </tr>
                                  )}
                                </React.Fragment>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                    <ViewAllFooter
                      total={rentPreview.total}
                      visibleCount={rentPreview.visible.length}
                      limit={6}
                      expanded={rentExpanded}
                      onToggle={() => toggleListExpanded('staff-rent-list')}
                      itemLabel="equipment loans"
                    />
                    </>
                      );
                    })()}
                    </div>
                  </div>
                )}
            </div>
          </div>
        );
      })()}

      {/* EQUIPMENT DESK: EQUIPMENT CATALOGUE ONLY -> CLICK ITEM TO OPEN ISSUE LOAN SECTION */}
      {subPath === '/staff/equipment' && (() => {
        const eqCategories = Array.from(new Set(equipment.map((eq) => eq.category))).sort();
        const eqQ = equipQuery.trim().toLowerCase();
        const filteredEquipment = equipment.filter((eq) => {
          const matchSport =
            equipSportFilter === 'all' || eq.sport_type === equipSportFilter;
          const matchCat =
            equipCategoryFilter === 'all' || eq.category === equipCategoryFilter;
          const matchAvail = !equipOnlyAvailable || eq.available_qty > 0;
          const matchQuery =
            !eqQ ||
            eq.name.toLowerCase().includes(eqQ) ||
            eq.category.toLowerCase().includes(eqQ) ||
            eq.notes.toLowerCase().includes(eqQ);
          return matchSport && matchCat && matchAvail && matchQuery;
        });

        const totalMatchingUnitsFree = filteredEquipment.reduce(
          (sum, eq) => sum + Number(eq.available_qty || 0),
          0
        );

        return (
          <div className="space-y-6">
            {/* Equipment Catalogue Only */}
            <div className="bg-white border border-[#DDE4EE] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                    Sports Equipment Catalogue
                  </h2>
                  <p className="text-xs text-slate-500">
                    Click any equipment item a customer wants to rent to open the Issue Equipment Loan section.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="px-3 py-1.5 rounded-lg bg-[#ECFDF5] border border-emerald-300 text-xs font-mono-num font-bold text-emerald-800">
                    {filteredEquipment.length} Items · {totalMatchingUnitsFree} Units Available
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCheckInMode('watchlist');
                      onNavigate('/staff/bookings');
                    }}
                    className="px-3 py-1.5 rounded-lg border border-[#DDE4EE] hover:border-[#0B1F3A] bg-[#FAFBFD] text-xs font-semibold text-[#0B1F3A] cursor-pointer"
                  >
                    View Rent List →
                  </button>
                </div>
              </div>

              {/* Filter & Select Controls */}
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                <div className="min-w-0">
                  <label htmlFor="eq-filter-sport" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                    Select Sport Equipment
                  </label>
                  <select
                    id="eq-filter-sport"
                    value={equipSportFilter}
                    onChange={(e) => setEquipSportFilter(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                  >
                    <option value="all">All Sports &amp; General</option>
                    <option value="badminton">Badminton Equipment</option>
                    <option value="futsal">Futsal Equipment</option>
                    <option value="tennis">Tennis Equipment</option>
                    <option value="padel">Padel Equipment</option>
                    <option value="general">General &amp; Training Kit</option>
                  </select>
                </div>

                <div className="min-w-0">
                  <label htmlFor="eq-filter-cat" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                    Category
                  </label>
                  <select
                    id="eq-filter-cat"
                    value={equipCategoryFilter}
                    onChange={(e) => setEquipCategoryFilter(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                  >
                    <option value="all">All Categories</option>
                    {eqCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="min-w-0">
                  <label htmlFor="eq-filter-search" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                    Search Equipment
                  </label>
                  <input
                    id="eq-filter-search"
                    type="search"
                    value={equipQuery}
                    onChange={(e) => setEquipQuery(e.target.value)}
                    placeholder="e.g. racket, shuttle, ball..."
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                  />
                </div>

                <label className="min-h-[40px] px-3 rounded-lg border border-[#DDE4EE] bg-[#FAFBFD] flex items-center gap-2 text-xs font-semibold text-[#0B1F3A] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={equipOnlyAvailable}
                    onChange={(e) => setEquipOnlyAvailable(e.target.checked)}
                    className="w-4 h-4 accent-[#0B1F3A]"
                  />
                  Only Available in Stock
                </label>
              </div>

              {/* Equipment Image Cards */}
              {filteredEquipment.length === 0 ? (
                <div className="p-6 rounded-lg bg-[#FAFBFD] border border-dashed border-slate-300 text-center text-xs text-slate-500">
                  No equipment items match the selected filter.
                </div>
              ) : (() => {
                const equipExpanded = isListExpanded('staff-equipment');
                const equipPreview = sliceForPreview(filteredEquipment, equipExpanded, 8);
                return (
                <>
                  <div
                    data-testid="equipment-catalogue-grid"
                    className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4"
                  >
                    {equipPreview.visible.map((eq) => {
                      const inStock = eq.available_qty > 0;
                      return (
                        <button
                          key={eq.id}
                          type="button"
                          data-testid={`equip-card-${eq.id}`}
                          onClick={() => {
                            setFeedback(null);
                            setLoanEquipId(eq.id);
                            setLoanQty(1);
                            if (loanCustomerMode !== 'booking') {
                              resetDefaultLoanTimes();
                            }
                            onNavigate('/staff/equipment/issue');
                          }}
                          className="text-left rounded-xl border border-[#DDE4EE] hover:border-[#0B1F3A] hover:shadow-sm bg-white overflow-hidden transition-all flex flex-col cursor-pointer"
                        >
                          <div className="relative h-40 w-full bg-slate-100 overflow-hidden">
                            <img
                              src={resolveEquipmentImageUrl(eq)}
                              alt={eq.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            <span
                              className={`absolute top-2 right-2 px-2 py-0.5 rounded text-[10px] font-mono-num font-bold ${
                                inStock
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-red-600 text-white'
                              }`}
                            >
                              {inStock
                                ? `${eq.available_qty} / ${eq.total_qty} Free`
                                : 'Out of Stock'}
                            </span>
                          </div>
                          <div className="p-3.5 flex-1 flex flex-col justify-between gap-2 w-full">
                            <div>
                              <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase text-slate-500">
                                <span>
                                  {eq.sport_type === 'general' ? 'General' : sportLabel(eq.sport_type)} · {eq.category}
                                </span>
                                <span className="text-[#0B1F3A]">{eq.item_condition}</span>
                              </div>
                              <div className="font-semibold text-sm text-[#0B1F3A] mt-1 leading-snug">
                                {eq.name}
                              </div>
                              {eq.notes && (
                                <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                                  {eq.notes}
                                </div>
                              )}
                            </div>
                            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs font-mono-num">
                              <span className="font-bold text-[#0B1F3A]">
                                {equipRules?.fee_mode === 'free'
                                  ? 'Free Loan'
                                  : equipRules?.fee_mode === 'per_item'
                                    ? `${formatMMK(equipRules.fee_amount)}/item`
                                    : `${formatMMK(eq.hourly_price)}/hr`}
                              </span>
                              <span className="text-[11px] font-sans font-bold text-[#FF6B1A]">
                                {inStock ? 'Rent Item →' : 'Out of Stock'}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <ViewAllFooter
                    total={equipPreview.total}
                    visibleCount={equipPreview.visible.length}
                    limit={8}
                    expanded={equipExpanded}
                    onToggle={() => toggleListExpanded('staff-equipment')}
                    itemLabel="equipment items"
                  />
                </>
                );
              })()}
            </div>
          </div>
        );
      })()}

      {/* DEDICATED SECTION: ISSUE EQUIPMENT LOAN (NOT A POPUP BOX) */}
      {subPath === '/staff/equipment/issue' && (() => {
        const activeBookingsForLoan = bookings.filter(
          (b) => b.status === 'confirmed' || b.status === 'pending'
        );
        const bq = loanBookingQuery.trim().toLowerCase();
        const filteredLoanBookings = bq
          ? activeBookingsForLoan.filter(
              (b) =>
                `#b${b.id}`.includes(bq) ||
                (b.customer_name ?? '').toLowerCase().includes(bq) ||
                (b.court_name ?? '').toLowerCase().includes(bq)
            )
          : activeBookingsForLoan;
        const selectedBooking =
          activeBookingsForLoan.find((b) => b.id === loanBookingId) ?? null;

        const cq = loanCustomerQuery.trim().toLowerCase();
        const filteredLoanCustomers = cq
          ? customers.filter(
              (c) =>
                c.full_name.toLowerCase().includes(cq) ||
                c.phone.toLowerCase().includes(cq) ||
                c.email.toLowerCase().includes(cq)
            )
          : customers;
        const selectedLoanCustomer =
          customers.find((c) => c.id === loanCustomerId) ?? null;

        const selectedEquip =
          equipment.find((eq) => eq.id === loanEquipId) ?? equipment[0] ?? null;
        const hourlyRate = selectedEquip?.hourly_price ?? 0;
        const rawHoursComputed = computeLoanDurationHours();
        const loanHoursComputed = Math.max(1, rawHoursComputed || 1);
        const loanTotalPreview = equipRules
          ? calculateLoanFee(equipRules, hourlyRate, Math.max(1, loanQty), loanHoursComputed).subtotal
          : hourlyRate * Math.max(1, loanQty) * loanHoursComputed;
        const loanWindowPreview =
          loanStartDate && loanDueDate && loanStartTime && loanDueTime
            ? formatDateTimeRange12(
                `${loanStartDate} ${loanStartTime}:00`,
                `${loanDueDate} ${loanDueTime}:00`
              )
            : '';

        return (
          <div data-testid="staff-issue-loan-section" className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <button
                  type="button"
                  onClick={() => onNavigate('/staff/equipment')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B1F3A] hover:text-[#FF6B1A] mb-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Back to Equipment Catalogue</span>
                </button>
                <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                  Issue Equipment Loan
                </h2>
                <p className="text-xs text-slate-500">
                  Connect a customer account, walk-in guest, or facility booking and confirm exact start &amp; due return times.
                </p>
              </div>
              {selectedEquip && (
                <div className="flex items-center gap-3 bg-white border border-[#DDE4EE] rounded-xl px-3.5 py-2.5">
                  <img
                    src={resolveEquipmentImageUrl(selectedEquip)}
                    alt={selectedEquip.name}
                    referrerPolicy="no-referrer"
                    className="w-12 h-9 rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-100"
                  />
                  <div className="text-xs">
                    <div className="font-bold text-[#0B1F3A]">{selectedEquip.name}</div>
                    <div className="font-mono-num text-[11px] text-slate-500">
                      {selectedEquip.available_qty}/{selectedEquip.total_qty} free ·{' '}
                      {formatMMK(selectedEquip.hourly_price)}/hr
                    </div>
                  </div>
                </div>
              )}
            </div>

            {equipRules && (
              <div className="px-4 py-2.5 rounded-lg bg-white border border-[#DDE4EE] text-xs text-slate-600">
                {formatLoanRuleSummary(equipRules)}
              </div>
            )}

            <form
              onSubmit={handleIssueEquipment}
              data-testid="staff-issue-loan-form"
              className="bg-white border border-[#DDE4EE] rounded-xl p-5 sm:p-6 space-y-5"
            >
              <div className="grid md:grid-cols-2 gap-6 items-start">
                {/* Left: Connect Customer Account / Walk-In Customer / Court Booking */}
                <div className="space-y-3 min-w-0">
                  <div className="text-xs font-bold uppercase text-[#0B1F3A]">
                    1. Connect Customer Data
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        setLoanCustomerMode('registered');
                        resetDefaultLoanTimes();
                      }}
                      className={`flex-1 py-2 px-2 rounded text-[11px] sm:text-xs font-bold whitespace-nowrap cursor-pointer ${
                        loanCustomerMode === 'registered'
                          ? 'bg-[#0B1F3A] text-[#C6FF00]'
                          : 'text-slate-600 hover:text-[#0B1F3A]'
                      }`}
                    >
                      Customer Account
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLoanCustomerMode('walkin');
                        resetDefaultLoanTimes();
                      }}
                      className={`flex-1 py-2 px-2 rounded text-[11px] sm:text-xs font-bold whitespace-nowrap cursor-pointer ${
                        loanCustomerMode === 'walkin'
                          ? 'bg-[#0B1F3A] text-[#C6FF00]'
                          : 'text-slate-600 hover:text-[#0B1F3A]'
                      }`}
                    >
                      Walk-In Name
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLoanCustomerMode('booking');
                        if (selectedBooking) {
                          selectBookingForLoan(selectedBooking);
                        } else if (activeBookingsForLoan.length > 0) {
                          selectBookingForLoan(activeBookingsForLoan[0]);
                        }
                      }}
                      className={`flex-1 py-2 px-2 rounded text-[11px] sm:text-xs font-bold whitespace-nowrap cursor-pointer ${
                        loanCustomerMode === 'booking'
                          ? 'bg-[#0B1F3A] text-[#C6FF00]'
                          : 'text-slate-600 hover:text-[#0B1F3A]'
                      }`}
                    >
                      From Booking
                    </button>
                  </div>

                  {loanCustomerMode === 'registered' ? (
                    <div className="space-y-2 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor="eq-cust-search" className="block text-xs font-semibold text-[#0B1F3A]">
                          Search Customer Account
                        </label>
                        {selectedLoanCustomer && (
                          <span className="text-[11px] font-semibold text-emerald-700 max-w-full truncate">
                            Selected: {selectedLoanCustomer.full_name}
                          </span>
                        )}
                      </div>
                      <input
                        id="eq-cust-search"
                        type="search"
                        value={loanCustomerQuery}
                        onChange={(e) => setLoanCustomerQuery(e.target.value)}
                        placeholder="Type customer name, phone, or email..."
                        className="w-full min-w-0 min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                      />
                      <div
                        role="listbox"
                        aria-label="Matching customers"
                        className="max-h-60 overflow-y-auto border border-[#DDE4EE] rounded-lg divide-y divide-slate-100 bg-[#FAFBFD]"
                      >
                        {filteredLoanCustomers.length === 0 ? (
                          <div className="p-3 text-xs text-slate-500 text-center">
                            No customer accounts match. Switch to Walk-In Name if they have no account.
                          </div>
                        ) : (
                          filteredLoanCustomers.map((c) => {
                            const isPicked = c.id === loanCustomerId;
                            return (
                              <button
                                key={c.id}
                                type="button"
                                role="option"
                                aria-selected={isPicked}
                                onClick={() => setLoanCustomerId(c.id)}
                                className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                                  isPicked
                                    ? 'bg-[#0B1F3A] text-white'
                                    : 'hover:bg-slate-100 text-[#0B1F3A]'
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="font-semibold truncate">{c.full_name}</div>
                                  <div
                                    className={`font-mono-num text-[11px] truncate ${
                                      isPicked ? 'text-slate-300' : 'text-slate-500'
                                    }`}
                                  >
                                    {c.phone} · {c.email}
                                  </div>
                                </div>
                                {c.active_plan && (
                                  <span
                                    className={`shrink-0 max-w-[110px] truncate text-[10px] font-bold px-2 py-0.5 rounded ${
                                      isPicked
                                        ? 'bg-[#C6FF00] text-[#0B1F3A]'
                                        : 'bg-emerald-100 text-emerald-800'
                                    }`}
                                  >
                                    {c.active_plan}
                                  </span>
                                )}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  ) : loanCustomerMode === 'walkin' ? (
                    <div className="space-y-3 p-4 rounded-xl bg-[#FAFBFD] border border-[#DDE4EE]">
                      <div>
                        <label htmlFor="eq-walkin-name" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                          Walk-In Customer Name *
                        </label>
                        <input
                          id="eq-walkin-name"
                          type="text"
                          value={loanWalkinName}
                          onChange={(e) => setLoanWalkinName(e.target.value)}
                          placeholder="e.g. Ko Min Htet"
                          className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="eq-walkin-phone" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                          Phone Number
                        </label>
                        <input
                          id="eq-walkin-phone"
                          type="tel"
                          value={loanWalkinPhone}
                          onChange={(e) => setLoanWalkinPhone(e.target.value)}
                          placeholder="+95 9 ..."
                          className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-mono-num bg-white"
                        />
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Recorded under Walk-In Customer when the player does not have an account.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor="eq-booking-search" className="block text-xs font-semibold text-[#0B1F3A]">
                          Select Facility Booking (Syncs Exact Slot Times)
                        </label>
                        {selectedBooking && (
                          <span className="text-[11px] font-semibold text-emerald-700">
                            Synced #B{selectedBooking.id} · {selectedBooking.customer_name}
                          </span>
                        )}
                      </div>
                      <input
                        id="eq-booking-search"
                        type="search"
                        value={loanBookingQuery}
                        onChange={(e) => setLoanBookingQuery(e.target.value)}
                        placeholder="Search #B..., player name, or court..."
                        className="w-full min-w-0 min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                      />
                      <div
                        role="listbox"
                        aria-label="Active bookings for equipment loan"
                        className="max-h-60 overflow-y-auto border border-[#DDE4EE] rounded-lg divide-y divide-slate-100 bg-[#FAFBFD]"
                      >
                        {filteredLoanBookings.length === 0 ? (
                          <div className="p-3 text-xs text-slate-500 text-center">
                            No active bookings match.
                          </div>
                        ) : (
                          filteredLoanBookings.slice(0, 25).map((b) => {
                            const isPicked = b.id === loanBookingId;
                            return (
                              <button
                                key={b.id}
                                type="button"
                                role="option"
                                aria-selected={isPicked}
                                onClick={() => selectBookingForLoan(b)}
                                className={`w-full text-left px-3 py-2.5 text-xs cursor-pointer transition-colors ${
                                  isPicked
                                    ? 'bg-[#0B1F3A] text-white'
                                    : 'hover:bg-slate-100 text-[#0B1F3A]'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 font-semibold">
                                  <span className="truncate">
                                    #B{b.id} · {b.customer_name}
                                  </span>
                                  <span className="shrink-0 font-mono-num text-[11px] opacity-85">
                                    {b.court_name}
                                  </span>
                                </div>
                                <div
                                  className={`font-mono-num text-[11px] truncate mt-0.5 ${
                                    isPicked ? 'text-[#C6FF00]' : 'text-slate-500'
                                  }`}
                                >
                                  {formatDateTimeRange12(b.start_time, b.end_time)}
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Right: Equipment, Quantity, Start & Due Return Time (2 times), Fee Preview, Submit */}
                <div className="space-y-3.5 min-w-0">
                  <div className="text-xs font-bold uppercase text-[#0B1F3A]">
                    2. Equipment, Quantity &amp; Loan Times
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="sm:col-span-3 min-w-0">
                      <label htmlFor="eq-item" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                        Selected Equipment
                      </label>
                      <select
                        id="eq-item"
                        value={loanEquipId}
                        onChange={(e) => setLoanEquipId(Number(e.target.value))}
                        className="w-full max-w-full min-w-0 min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        {equipment.map((eq) => (
                          <option key={eq.id} value={eq.id}>
                            {eq.name} · {formatMMK(eq.hourly_price)}/hr ({eq.available_qty}/{eq.total_qty} free)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="min-w-0">
                      <label htmlFor="eq-qty" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                        Qty
                      </label>
                      <input
                        id="eq-qty"
                        type="number"
                        min={1}
                        max={Math.max(
                          1,
                          Math.min(
                            selectedEquip?.available_qty || 10,
                            equipRules?.max_items_per_customer ?? 50
                          )
                        )}
                        value={loanQty}
                        onChange={(e) => setLoanQty(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 text-xs font-mono-num"
                      />
                    </div>
                  </div>

                  {/* Two Explicit Times: Start Date/Time & Due Date/Time */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-[#FAFBFD] border border-[#DDE4EE]">
                    <div className="space-y-2 min-w-0">
                      <div className="text-[11px] font-bold uppercase text-slate-500">
                        Loan Start Time
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="min-w-0">
                          <label htmlFor="eq-start-date" className="block text-[11px] font-semibold text-[#0B1F3A] mb-1">
                            Start Date
                          </label>
                          <input
                            id="eq-start-date"
                            type="date"
                            value={loanStartDate}
                            onChange={(e) => {
                              const next = e.target.value;
                              setLoanStartDate(next);
                              if (!loanDueDate || loanDueDate < next) {
                                setLoanDueDate(next);
                              }
                            }}
                            className="w-full min-h-[38px] px-2 rounded-lg border border-slate-300 text-xs font-mono-num bg-white"
                          />
                        </div>
                        <div className="min-w-0">
                          <label htmlFor="eq-start-time" className="block text-[11px] font-semibold text-[#0B1F3A] mb-1">
                            Start Time
                          </label>
                          <input
                            id="eq-start-time"
                            type="time"
                            value={loanStartTime}
                            onChange={(e) => setLoanStartTime(e.target.value)}
                            className="w-full min-h-[38px] px-2 rounded-lg border border-slate-300 text-xs font-mono-num bg-white"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2 min-w-0">
                      <div className="text-[11px] font-bold uppercase text-slate-500">
                        Due Return Time
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="min-w-0">
                          <label htmlFor="eq-due-date" className="block text-[11px] font-semibold text-[#0B1F3A] mb-1">
                            Due Date
                          </label>
                          <input
                            id="eq-due-date"
                            type="date"
                            min={loanStartDate || todayStr}
                            value={loanDueDate}
                            onChange={(e) => setLoanDueDate(e.target.value)}
                            className="w-full min-h-[38px] px-2 rounded-lg border border-slate-300 text-xs font-mono-num bg-white"
                          />
                        </div>
                        <div className="min-w-0">
                          <label htmlFor="eq-due-time" className="block text-[11px] font-semibold text-[#0B1F3A] mb-1">
                            Due Time
                          </label>
                          <input
                            id="eq-due-time"
                            type="time"
                            value={loanDueTime}
                            onChange={(e) => setLoanDueTime(e.target.value)}
                            className="w-full min-h-[38px] px-2 rounded-lg border border-slate-300 text-xs font-mono-num bg-white"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-xs">
                      <span className="font-mono-num text-slate-600">
                        {loanWindowPreview || 'Select valid start & due times'}
                      </span>
                      <span
                        className={`font-mono-num font-bold ${
                          rawHoursComputed > 0 ? 'text-[#0B1F3A]' : 'text-red-600'
                        }`}
                      >
                        {rawHoursComputed > 0
                          ? `Duration: ${loanHoursComputed} hr${loanHoursComputed > 1 ? 's' : ''}`
                          : 'Due time must be after start time'}
                      </span>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="eq-loan-notes" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                      Reception Note (Optional)
                    </label>
                    <input
                      id="eq-loan-notes"
                      type="text"
                      value={loanNotes}
                      onChange={(e) => setLoanNotes(e.target.value)}
                      placeholder="e.g. Verified ID at counter"
                      className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#0B1F3A] text-white flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-300 font-mono-num">
                      {equipRules?.fee_mode === 'free'
                        ? `Free loan policy (${loanQty} unit × ${loanHoursComputed} hr)`
                        : equipRules?.fee_mode === 'per_item'
                          ? `${loanQty} unit × ${formatMMK(equipRules.fee_amount)}/item`
                          : `${loanQty} unit × ${loanHoursComputed} hr × ${formatMMK(hourlyRate)}/hr`}
                    </span>
                    <span className="font-mono-num text-lg font-bold text-[#C6FF00]">
                      {loanTotalPreview === 0 ? 'Free (0 MMK)' : formatMMK(loanTotalPreview)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onNavigate('/staff/equipment')}
                      className="min-h-[42px] px-4 rounded-lg border border-slate-300 bg-white hover:border-[#0B1F3A] text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!selectedEquip || selectedEquip.available_qty < 1 || rawHoursComputed <= 0}
                      className="flex-1 min-h-[42px] px-4 rounded-lg bg-[#C6FF00] hover:bg-[#d8ff4d] disabled:opacity-50 text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
                    >
                      Issue Equipment Loan ({loanTotalPreview === 0 ? 'Free' : formatMMK(loanTotalPreview)})
                    </button>
                  </div>
                </div>
              </div>
            </form>
          </div>
        );
      })()}

      {/* CLASSES SECTION: ALL CLASSES OVERVIEW */}
      {subPath === '/staff/classes' && (() => {
        const cq = classSearch.trim().toLowerCase();
        const filteredClasses = classes.filter((cls) => {
          if (classSportFilter !== 'all' && cls.sport_type !== classSportFilter) return false;
          if (classStatusFilter !== 'all' && cls.status !== classStatusFilter) return false;
          if (!cq) return true;
          const hay = `${cls.title} ${cls.coach_name} ${cls.court_name ?? ''} ${cls.sport_type}`.toLowerCase();
          return hay.includes(cq);
        });
        const scheduledCount = classes.filter((c) => c.status === 'scheduled').length;
        const totalEnrolled = classes
          .filter((c) => c.status === 'scheduled')
          .reduce((acc, c) => acc + Number(c.enrolled_count ?? 0), 0);
        const totalCapacity = classes
          .filter((c) => c.status === 'scheduled')
          .reduce((acc, c) => acc + Number(c.max_places ?? 0), 0);

        return (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-white border border-[#DDE4EE] rounded-xl px-4 py-3.5">
                <div className="text-xs font-medium text-slate-500">All Classes</div>
                <div className="font-mono-num text-2xl font-bold text-[#0B1F3A] mt-1">
                  {classes.length}
                </div>
              </div>
              <div className="bg-white border border-[#DDE4EE] rounded-xl px-4 py-3.5">
                <div className="text-xs font-medium text-slate-500">Active Scheduled</div>
                <div className="font-mono-num text-2xl font-bold text-emerald-700 mt-1">
                  {scheduledCount}
                </div>
              </div>
              <div className="bg-white border border-[#DDE4EE] rounded-xl px-4 py-3.5">
                <div className="text-xs font-medium text-slate-500">Enrolled Players</div>
                <div className="font-mono-num text-2xl font-bold text-[#0B1F3A] mt-1">
                  {totalEnrolled}
                </div>
              </div>
              <div className="bg-white border border-[#DDE4EE] rounded-xl px-4 py-3.5">
                <div className="text-xs font-medium text-slate-500">Open Spots</div>
                <div className="font-mono-num text-2xl font-bold text-[#FF6B1A] mt-1">
                  {Math.max(0, totalCapacity - totalEnrolled)}
                </div>
              </div>
            </div>

            {/* Full-Width Check All Classes & Enrolled Rosters */}
            <div className="bg-white border border-[#DDE4EE] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                    All Training Classes ({filteredClasses.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Check schedules, coach assignments, capacities, enrolled players, or cancel a session.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg">
                    {(['all', 'scheduled', 'cancelled'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setClassStatusFilter(st)}
                        className={`px-3 py-1 rounded text-xs font-semibold capitalize cursor-pointer ${
                          classStatusFilter === st
                            ? 'bg-[#0B1F3A] text-[#C6FF00]'
                            : 'text-slate-600 hover:text-[#0B1F3A]'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFeedback(null);
                      onNavigate('/staff/classes/create');
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-lg bg-[#C6FF00] hover:bg-[#d8ff4d] text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
                    <span>Create Class</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="search"
                  aria-label="Search classes by title, coach, or court"
                  value={classSearch}
                  onChange={(e) => setClassSearch(e.target.value)}
                  placeholder="Search title, coach, or court..."
                  className="min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs w-full sm:flex-1 sm:min-w-[200px]"
                />
                <select
                  aria-label="Filter classes by sport"
                  value={classSportFilter}
                  onChange={(e) => setClassSportFilter(e.target.value)}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="all">All Sports</option>
                  <option value="badminton">Badminton</option>
                  <option value="futsal">Futsal</option>
                  <option value="tennis">Tennis</option>
                  <option value="padel">Padel</option>
                </select>
              </div>

              {filteredClasses.length === 0 ? (
                <div className="p-8 rounded-lg bg-[#FAFBFD] border border-dashed border-slate-300 text-center text-xs text-slate-500">
                  No classes match the selected filters.
                </div>
              ) : (() => {
                const classesExpanded = isListExpanded('staff-classes');
                const classesPreview = sliceForPreview(filteredClasses, classesExpanded, 6);
                return (
                <>
                  <div className="space-y-3">
                    {classesPreview.visible.map((cls) => {
                      const enrolled = cls.enrolled_count ?? 0;
                      const isExpanded = expandedClassId === cls.id;
                      const roster = classEnrolmentsMap[cls.id] ?? [];
                      return (
                        <div
                          key={cls.id}
                          className="border border-[#DDE4EE] rounded-xl p-4 space-y-3 bg-[#FAFBFD]"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-sm text-[#0B1F3A]">
                                  {cls.title}
                                </span>
                                <span
                                  className={`ss-status-chip ss-status-${
                                    cls.status === 'scheduled' ? 'confirmed' : cls.status
                                  }`}
                                >
                                  {cls.status}
                                </span>
                              </div>
                              <div className="text-xs text-slate-600">
                                {sportLabel(cls.sport_type)} · <strong>{cls.court_name}</strong> · Coach:{' '}
                                {cls.coach_name}
                              </div>
                              <div className="font-mono-num text-xs text-slate-500">
                                {formatDateTimeRange12(cls.start_time, cls.end_time)} · Fee:{' '}
                                <strong className="text-[#0B1F3A]">{formatMMK(cls.price)}</strong> · Spots:{' '}
                                <strong className="text-[#0B1F3A]">
                                  {enrolled}/{cls.max_places}
                                </strong>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleToggleClassRoster(cls.id)}
                                className="min-h-[34px] px-3 rounded-lg border border-slate-300 bg-white hover:border-[#0B1F3A] text-xs font-semibold text-[#0B1F3A] cursor-pointer"
                              >
                                {isExpanded ? 'Hide Roster' : `Check Roster (${enrolled})`}
                              </button>
                              {cls.status === 'scheduled' && (
                                <button
                                  type="button"
                                  onClick={() => handleCancelClass(cls.id, cls.title)}
                                  className="min-h-[34px] px-3 rounded-lg border border-red-300 bg-white hover:bg-red-50 text-xs font-semibold text-[#B91C1C] cursor-pointer"
                                >
                                  Cancel Class
                                </button>
                              )}
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="pt-3 border-t border-slate-200">
                              {loadingRosterId === cls.id ? (
                                <div className="text-xs text-slate-500">Loading enrolled players...</div>
                              ) : roster.length === 0 ? (
                                <div className="text-xs text-slate-500">
                                  No customers enrolled in this class yet.
                                </div>
                              ) : (
                                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                  {roster.map((student) => (
                                    <div
                                      key={student.id}
                                      className="px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs flex items-center justify-between gap-2"
                                    >
                                      <div className="min-w-0">
                                        <div className="font-semibold text-[#0B1F3A] truncate">
                                          {student.full_name}
                                        </div>
                                        <div className="font-mono-num text-[11px] text-slate-500 truncate">
                                          {student.phone} · {student.email}
                                        </div>
                                      </div>
                                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold text-[10px] shrink-0">
                                        Enrolled
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <ViewAllFooter
                    total={classesPreview.total}
                    visibleCount={classesPreview.visible.length}
                    limit={6}
                    expanded={classesExpanded}
                    onToggle={() => toggleListExpanded('staff-classes')}
                    itemLabel="classes"
                  />
                </>
                );
              })()}
            </div>
          </div>
        );
      })()}

      {/* DEDICATED SECTION: CREATE TRAINING CLASS */}
      {subPath === '/staff/classes/create' && (() => {
        const activeCourts = courts.filter((c) => c.status === 'active');
        const selectedCourt = courts.find((c) => c.id === clsCourtId) ?? activeCourts[0] ?? null;
        const startHrNum = Number(clsHour) || 17;
        const durNum = Number(clsDurationHours) || 1;
        const endHrNum = Math.min(22, startHrNum + durNum);
        const startTimeLabel = formatTime24To12(`${String(startHrNum).padStart(2, '0')}:00`);
        const endTimeLabel = formatTime24To12(`${String(endHrNum).padStart(2, '0')}:00`);

        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <button
                  type="button"
                  onClick={() => onNavigate('/staff/classes')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B1F3A] hover:text-[#FF6B1A] mb-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Back to All Classes</span>
                </button>
                <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                  Create Training Class
                </h2>
                <p className="text-xs text-slate-500">
                  Schedule a new coaching clinic and lock its court slot against conflicting bookings.
                </p>
              </div>
            </div>

            <div className="grid lg:grid-cols-3 gap-6 items-start">
              <div className="min-w-0 lg:col-span-2 bg-white border border-[#DDE4EE] rounded-xl p-6">
                <form onSubmit={handleCreateClass} className="space-y-4">
                  <div>
                    <label htmlFor="cls-title" className="block text-xs font-semibold mb-1">
                      Class Title *
                    </label>
                    <input
                      id="cls-title"
                      type="text"
                      required
                      value={clsTitle}
                      onChange={(e) => setClsTitle(e.target.value)}
                      placeholder="e.g. Evening Badminton Footwork"
                      className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="min-w-0">
                      <label htmlFor="cls-coach" className="block text-xs font-semibold mb-1">
                        Coach Name *
                      </label>
                      <input
                        id="cls-coach"
                        type="text"
                        required
                        value={clsCoach}
                        onChange={(e) => setClsCoach(e.target.value)}
                        placeholder="Coach Name"
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                    <div className="min-w-0">
                      <label htmlFor="cls-court" className="block text-xs font-semibold mb-1">
                        Court
                      </label>
                      <select
                        id="cls-court"
                        value={clsCourtId}
                        onChange={(e) => setClsCourtId(Number(e.target.value))}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        {activeCourts.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({sportLabel(c.sport_type)})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="min-w-0">
                      <label htmlFor="cls-date" className="block text-xs font-semibold mb-1">
                        Date
                      </label>
                      <input
                        id="cls-date"
                        type="date"
                        min={todayStr}
                        value={clsDate}
                        onChange={(e) => setClsDate(e.target.value)}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs font-mono-num"
                      />
                    </div>
                    <div className="min-w-0">
                      <label htmlFor="cls-hr" className="block text-xs font-semibold mb-1">
                        Start Hour
                      </label>
                      <select
                        id="cls-hr"
                        value={clsHour}
                        onChange={(e) => setClsHour(e.target.value)}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs font-mono-num bg-white"
                      >
                        {Array.from({ length: 16 }, (_, i) => i + 6).map((h) => (
                          <option key={h} value={String(h)}>
                            {formatTime24To12(`${String(h).padStart(2, '0')}:00`)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label htmlFor="cls-dur" className="block text-xs font-semibold mb-1">
                        Duration
                      </label>
                      <select
                        id="cls-dur"
                        value={clsDurationHours}
                        onChange={(e) => setClsDurationHours(e.target.value as '1' | '2' | '3')}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs font-mono-num bg-white"
                      >
                        <option value="1">1 hr</option>
                        <option value="2">2 hrs</option>
                        <option value="3">3 hrs</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="cls-max" className="block text-xs font-semibold mb-1">
                        Max Places
                      </label>
                      <input
                        id="cls-max"
                        type="number"
                        min={1}
                        max={40}
                        value={clsMax}
                        onChange={(e) => setClsMax(e.target.value)}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                      />
                    </div>
                    <div>
                      <label htmlFor="cls-price" className="block text-xs font-semibold mb-1">
                        Fee (MMK)
                      </label>
                      <input
                        id="cls-price"
                        type="number"
                        min={0}
                        step={500}
                        value={clsPrice}
                        onChange={(e) => setClsPrice(e.target.value)}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      type="submit"
                      className="min-h-[42px] px-6 rounded-lg bg-[#C6FF00] hover:bg-[#d8ff4d] text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
                    >
                      Create Class &amp; Lock Court
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('/staff/classes')}
                      className="min-h-[42px] px-4 rounded-lg border border-slate-300 bg-white hover:border-[#0B1F3A] text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </div>

              {/* Session Summary Card */}
              <div className="min-w-0 bg-[#0B1F3A] text-white rounded-xl p-5 space-y-3">
                <div className="text-[11px] font-mono-num font-bold uppercase tracking-wider text-[#C6FF00]">
                  Session Preview
                </div>
                <div className="text-base font-bold">
                  {clsTitle.trim() || 'Untitled Training Class'}
                </div>
                <div className="space-y-2 text-xs pt-1 border-t border-white/15">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-300">Coach</span>
                    <span className="font-semibold">{clsCoach.trim() || '—'}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-300">Court</span>
                    <span className="font-semibold">
                      {selectedCourt ? `${selectedCourt.name} (${sportLabel(selectedCourt.sport_type)})` : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-300">Schedule</span>
                    <span className="font-mono-num">
                      {clsDate} · {startTimeLabel} – {endTimeLabel}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-300">Max Spots</span>
                    <span className="font-mono-num font-bold">{clsMax || '0'} players</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/15">
                    <span className="text-slate-300">Class Fee</span>
                    <span className="font-mono-num text-sm font-bold text-[#C6FF00]">
                      {formatMMK(Number(clsPrice) || 0)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MEMBERS SECTION: DIRECTORY & MEMBERSHIP RECORDS */}
      {subPath === '/staff/members' && (() => {
        const mq = memberSearch.trim().toLowerCase();
        const filteredCustomers = customers.filter((c) => {
          if (memberFilter === 'non_members' && c.active_plan) return false;
          if (memberFilter === 'active_members' && !c.active_plan) return false;
          if (!mq) return true;
          return `${c.full_name} ${c.email} ${c.phone} ${c.active_plan ?? ''}`
            .toLowerCase()
            .includes(mq);
        });
        const activeMembersCount = customers.filter((c) => Boolean(c.active_plan)).length;
        const payAsYouGoCount = customers.length - activeMembersCount;

        return (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-white border border-[#DDE4EE] rounded-xl px-4 py-3.5">
                <div className="text-xs font-medium text-slate-500">Customer Accounts</div>
                <div className="font-mono-num text-2xl font-bold text-[#0B1F3A] mt-1">
                  {customers.length}
                </div>
              </div>
              <div className="bg-white border border-[#DDE4EE] rounded-xl px-4 py-3.5">
                <div className="text-xs font-medium text-slate-500">Active Members</div>
                <div className="font-mono-num text-2xl font-bold text-emerald-700 mt-1">
                  {activeMembersCount}
                </div>
              </div>
              <div className="bg-white border border-[#DDE4EE] rounded-xl px-4 py-3.5">
                <div className="text-xs font-medium text-slate-500">Pay-As-You-Go Players</div>
                <div className="font-mono-num text-2xl font-bold text-[#0B1F3A] mt-1">
                  {payAsYouGoCount}
                </div>
              </div>
              <div className="bg-white border border-[#DDE4EE] rounded-xl px-4 py-3.5">
                <div className="text-xs font-medium text-slate-500">Expiring Within 14d</div>
                <div className="font-mono-num text-2xl font-bold text-[#FF6B1A] mt-1">
                  {expiring.length}
                </div>
              </div>
            </div>

            {/* Full-Width Customer Accounts Directory */}
            <div className="bg-white border border-[#DDE4EE] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                    Customer Accounts &amp; Membership Status
                  </h2>
                  <p className="text-xs text-slate-500">
                    Browse player accounts and upgrade any customer to a membership plan.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        { id: 'all', label: 'All Customers' },
                        { id: 'non_members', label: 'Non-Members' },
                        { id: 'active_members', label: 'Active Members' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setMemberFilter(f.id)}
                        className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                          memberFilter === f.id
                            ? 'bg-[#0B1F3A] text-[#C6FF00]'
                            : 'text-slate-600 hover:text-[#0B1F3A]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFeedback(null);
                      setUpgradeCustomerSearch('');
                      onNavigate('/staff/members/upgrade');
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-lg bg-[#C6FF00] hover:bg-[#d8ff4d] text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
                    <span>Upgrade Customer Account</span>
                  </button>
                </div>
              </div>

              <input
                type="search"
                aria-label="Search customers by name, phone, email, or plan"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Search customer name, phone, email, or active plan..."
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
              />

              {(() => {
                const custExpanded = isListExpanded('staff-customers');
                const custPreview = sliceForPreview(filteredCustomers, custExpanded, 6);
                return (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="text-[11px] uppercase text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-2 pr-3">Customer</th>
                          <th className="py-2 pr-3">Contact</th>
                          <th className="py-2 pr-3">Current Status</th>
                          <th className="py-2 pr-3">Expires</th>
                          <th className="py-2 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredCustomers.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-6 text-center text-xs text-slate-500">
                              No customer accounts match this filter.
                            </td>
                          </tr>
                        ) : (
                          custPreview.visible.map((c) => (
                            <tr key={c.id}>
                              <td className="py-3 pr-3 font-semibold text-xs text-[#0B1F3A]">
                                {c.full_name}
                              </td>
                              <td className="py-3 pr-3 text-xs">
                                <div className="font-mono-num text-slate-700">{c.phone}</div>
                                <div className="text-[11px] text-slate-500">{c.email}</div>
                              </td>
                              <td className="py-3 pr-3 text-xs">
                                {c.active_plan ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold text-[11px]">
                                    {c.active_plan}
                                    {c.active_discount_pct ? ` (${c.active_discount_pct}% off)` : ''}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-600 font-semibold text-[11px]">
                                    Pay-As-You-Go
                                  </span>
                                )}
                              </td>
                              <td className="py-3 pr-3 font-mono-num text-xs text-slate-600">
                                {c.active_expiry_date ?? '—'}
                              </td>
                              <td className="py-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFeedback(null);
                                    setUpgradeCustomerSearch('');
                                    setAssignCustomerId(c.id);
                                    onNavigate('/staff/members/upgrade');
                                  }}
                                  className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-300 hover:border-[#0B1F3A] text-[#0B1F3A] bg-white cursor-pointer"
                                >
                                  {c.active_plan ? 'Change / Upgrade' : 'Upgrade to Member'}
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  <ViewAllFooter
                    total={custPreview.total}
                    visibleCount={custPreview.visible.length}
                    limit={6}
                    expanded={custExpanded}
                    onToggle={() => toggleListExpanded('staff-customers')}
                    itemLabel="customer accounts"
                  />
                </>
                );
              })()}
            </div>

            {/* Expiring + Membership History */}
            <div className="grid lg:grid-cols-2 gap-6">
              <div className="min-w-0 bg-white border border-[#DDE4EE] rounded-xl p-5 space-y-3">
                <h2 className="font-display text-2xl font-bold uppercase text-[#FF6B1A]">
                  Expiring in Next 14 Days ({expiring.length})
                </h2>
                {expiring.length === 0 ? (
                  <p className="text-sm text-slate-500">No memberships expiring in the next 14 days.</p>
                ) : (() => {
                  const expExpanded = isListExpanded('staff-expiring');
                  const expPreview = sliceForPreview(expiring, expExpanded, 5);
                  return (
                  <>
                    <div className="divide-y divide-slate-100">
                      {expPreview.visible.map((m) => (
                        <div key={m.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                          <div>
                            <div className="font-semibold text-[#0B1F3A]">{m.customer_name}</div>
                            <div className="text-slate-500">
                              {m.plan_name} · {m.customer_phone}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono-num font-bold text-[#FF6B1A]">
                              Expires {m.expiry_date}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setFeedback(null);
                                setUpgradeCustomerSearch('');
                                setAssignCustomerId(m.user_id);
                                setAssignPlanId(m.plan_id);
                                onNavigate('/staff/members/upgrade');
                              }}
                              className="px-2.5 py-1 rounded border border-slate-300 hover:border-[#0B1F3A] text-[11px] font-semibold text-[#0B1F3A] cursor-pointer"
                            >
                              Renew
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <ViewAllFooter
                      total={expPreview.total}
                      visibleCount={expPreview.visible.length}
                      limit={5}
                      expanded={expExpanded}
                      onToggle={() => toggleListExpanded('staff-expiring')}
                      itemLabel="memberships"
                    />
                  </>
                  );
                })()}
              </div>

              <div className="min-w-0 bg-white border border-[#DDE4EE] rounded-xl p-5 space-y-3">
                <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                  Membership Records ({allMemberships.length})
                </h2>
                {(() => {
                  const memExpanded = isListExpanded('staff-memberships');
                  const memPreview = sliceForPreview(allMemberships, memExpanded, 6);
                  return (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="text-[11px] uppercase text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="py-2 pr-3">Customer</th>
                            <th className="py-2 pr-3">Plan</th>
                            <th className="py-2 pr-3">Period</th>
                            <th className="py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {memPreview.visible.map((m) => (
                            <tr key={m.id}>
                              <td className="py-2 pr-3 font-semibold text-[#0B1F3A]">{m.customer_name}</td>
                              <td className="py-2 pr-3">
                                {m.plan_name} ({m.discount_pct}%)
                              </td>
                              <td className="py-2 pr-3 font-mono-num text-slate-600">
                                {m.start_date} → {m.expiry_date}
                              </td>
                              <td className="py-2">
                                <span
                                  className={`ss-status-chip ${
                                    m.status === 'active'
                                      ? 'ss-status-confirmed'
                                      : m.status === 'expired'
                                        ? 'ss-status-pending'
                                        : 'ss-status-cancelled'
                                  }`}
                                >
                                  {m.status}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <ViewAllFooter
                      total={memPreview.total}
                      visibleCount={memPreview.visible.length}
                      limit={6}
                      expanded={memExpanded}
                      onToggle={() => toggleListExpanded('staff-memberships')}
                      itemLabel="membership records"
                    />
                  </>
                  );
                })()}
              </div>
            </div>
          </div>
        );
      })()}

      {/* DEDICATED SECTION: UPGRADE CUSTOMER ACCOUNT */}
      {subPath === '/staff/members/upgrade' && (() => {
        const uq = upgradeCustomerSearch.trim().toLowerCase();
        const pickerCustomers = uq
          ? customers.filter((c) =>
              `${c.full_name} ${c.phone} ${c.email} ${c.active_plan ?? ''}`
                .toLowerCase()
                .includes(uq)
            )
          : customers;
        const selectedCustomer = customers.find((c) => c.id === assignCustomerId) ?? null;
        const selectedPlan = plans.find((p) => p.id === assignPlanId) ?? null;
        const previewExpiry =
          selectedPlan && assignStartDate
            ? addDaysToIso(assignStartDate, selectedPlan.duration_days)
            : '';

        return (
          <div className="space-y-5">
            <div>
              <button
                type="button"
                onClick={() => onNavigate('/staff/members')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B1F3A] hover:text-[#FF6B1A] mb-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Back to Members</span>
              </button>
              <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                Upgrade Customer Account
              </h2>
              <p className="text-xs text-slate-500">
                Upgrading replaces any previous active pass and activates the selected membership plan immediately.
              </p>
            </div>

            <div className="grid lg:grid-cols-3 gap-6 items-start">
              <div className="min-w-0 lg:col-span-2 bg-white border border-[#DDE4EE] rounded-xl p-6">
                <form onSubmit={handleAssignMembership} className="space-y-4">
                  <div>
                    <label htmlFor="mem-cust-search" className="block text-xs font-semibold mb-1">
                      Find Customer (Optional filter)
                    </label>
                    <input
                      id="mem-cust-search"
                      type="search"
                      value={upgradeCustomerSearch}
                      onChange={(e) => {
                        const val = e.target.value;
                        setUpgradeCustomerSearch(val);
                        const ql = val.trim().toLowerCase();
                        if (ql) {
                          const firstMatch = customers.find((c) =>
                            `${c.full_name} ${c.phone} ${c.email} ${c.active_plan ?? ''}`
                              .toLowerCase()
                              .includes(ql)
                          );
                          if (firstMatch) setAssignCustomerId(firstMatch.id);
                        }
                      }}
                      placeholder="Filter by customer name, phone, or email..."
                      className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                    />
                  </div>

                  <div>
                    <label htmlFor="mem-cust" className="block text-xs font-semibold mb-1">
                      Customer Account
                    </label>
                    <select
                      id="mem-cust"
                      value={assignCustomerId}
                      onChange={(e) => setAssignCustomerId(Number(e.target.value))}
                      className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      {pickerCustomers.length === 0 ? (
                        <option value={assignCustomerId}>No customers match search</option>
                      ) : (
                        pickerCustomers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.full_name} · {c.phone} ({c.active_plan ? c.active_plan : 'Non-Member'})
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="min-w-0">
                      <label htmlFor="mem-plan" className="block text-xs font-semibold mb-1">
                        Select Membership Plan
                      </label>
                      <select
                        id="mem-plan"
                        value={assignPlanId}
                        onChange={(e) => setAssignPlanId(Number(e.target.value))}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        {plans.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} · {p.duration_days}d · {p.discount_pct}% off · {formatMMK(p.price)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="min-w-0">
                      <label htmlFor="mem-start" className="block text-xs font-semibold mb-1">
                        Start Date
                      </label>
                      <input
                        id="mem-start"
                        type="date"
                        value={assignStartDate}
                        onChange={(e) => setAssignStartDate(e.target.value)}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs font-mono-num"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      type="submit"
                      disabled={upgradingMember || !selectedCustomer || !selectedPlan}
                      className="min-h-[42px] px-6 rounded-lg bg-[#C6FF00] hover:bg-[#d8ff4d] disabled:opacity-50 text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
                    >
                      {upgradingMember
                        ? 'Activating...'
                        : selectedCustomer?.active_plan
                          ? 'Upgrade / Switch Membership Plan'
                          : 'Upgrade Account to Member'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('/staff/members')}
                      className="min-h-[42px] px-4 rounded-lg border border-slate-300 bg-white hover:border-[#0B1F3A] text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </div>

              <div className="min-w-0 space-y-4">
                {selectedCustomer && (
                  <div className="bg-white border border-[#DDE4EE] rounded-xl p-4 text-xs space-y-1.5">
                    <div className="text-[11px] font-mono-num font-bold uppercase tracking-wider text-slate-500">
                      Selected Customer
                    </div>
                    <div className="text-sm font-bold text-[#0B1F3A]">{selectedCustomer.full_name}</div>
                    <div className="font-mono-num text-slate-500">
                      {selectedCustomer.phone} · {selectedCustomer.email}
                    </div>
                    <div className="pt-1 border-t border-slate-100">
                      Current tier:{' '}
                      <strong className={selectedCustomer.active_plan ? 'text-emerald-700' : 'text-slate-700'}>
                        {selectedCustomer.active_plan ?? 'Pay-As-You-Go (No active plan)'}
                      </strong>
                    </div>
                  </div>
                )}

                {selectedPlan && (
                  <div className="p-5 rounded-xl bg-[#0B1F3A] text-white text-xs space-y-2">
                    <div className="text-[11px] font-mono-num font-bold uppercase tracking-wider text-[#C6FF00]">
                      Plan Summary
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-300">Selected Tier</span>
                      <span className="font-bold text-[#C6FF00]">{selectedPlan.name}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-300">Court Discount</span>
                      <span className="font-mono-num font-bold">{selectedPlan.discount_pct}% off bookings</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-300">Valid Until</span>
                      <span className="font-mono-num">{previewExpiry}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/15">
                      <span className="text-slate-300">Membership Fee</span>
                      <span className="font-mono-num text-base font-bold text-[#C6FF00]">
                        {formatMMK(selectedPlan.price)}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
