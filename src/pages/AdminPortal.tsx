import React, { useEffect, useState, useCallback } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  CalendarDays,
  CreditCard,
  Download,
  Edit2,
  LayoutDashboard,
  MapPin,
  Minus,
  Package,
  Plus,
  Search,
  ShieldCheck,
  Tag,
  TrendingDown,
  TrendingUp,
  Users,
  Wrench,
} from 'lucide-react';
import { apiRequest, ApiError } from '../api/client';
import { formatMMK } from '../domain/bookingRules';
import {
  buildSearchWithDateParam,
  computeKpiTrend,
  readDateQueryParam,
  type ReportPeriod,
} from '../domain/adminDateRange';
import {
  AdminDateRangeSelector,
  ComplexEmeraldBackdrop,
} from '../components/AdminDateRangeSelector';
import {
  RevenueBarChart,
  CourtShareBars,
  WeeklyCapsuleChart,
  UtilisationGauge,
} from '../components/SvgCharts';
import { rentalStatusClass, SportIcon, sportLabel } from '../components/Icons';
import { ViewAllFooter } from '../components/ViewAllFooter';
import { sliceForPreview } from '../domain/listPreview';
import { EQUIPMENT_IMAGE_PRESETS, resolveEquipmentImageUrl } from '../utils/equipmentImages';
import type {
  AuditLogEntry,
  Court,
  Equipment,
  EquipmentCategory,
  EquipmentFeeMode,
  EquipmentMaintenanceRecord,
  EquipmentRental,
  EquipmentRentalStatus,
  EquipmentRules,
  Membership,
  MembershipPlan,
  SportClass,
  User,
  UserRole,
} from '../types';

function todayIsoDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

interface ReportSummary {
  period: string;
  label: string;
  kpis: {
    totalBookings: number;
    activeBookings: number;
    totalRevenue: number;
    utilisationPct: number;
    cancellations: number;
    noShows: number;
    activeMemberships: number;
  };
  previousKpis?: {
    totalBookings: number;
    activeBookings: number;
    totalRevenue: number;
    utilisationPct: number;
    cancellations: number;
    noShows: number;
  };
  busiestHours: Array<{ hour: string; count: number }>;
  busiestCourts: Array<{ name: string; sport: string; bookings: number; revenue: number; hours: number }>;
  chartSeries: Array<{ label: string; revenue: number; bookings: number }>;
}

interface EquipmentReportSummary {
  period: string;
  label: string;
  kpis: {
    totalRentals: number;
    activeRentals: number;
    totalRevenue: number;
    totalUnitsRented: number;
    overdueRentals: number;
    lostRentals?: number;
    cancelledRentals: number;
    damagedUnitsReported: number;
    openMaintenanceTickets: number;
  };
  previousKpis?: {
    totalRentals: number;
    activeRentals: number;
    totalRevenue: number;
    totalUnitsRented: number;
    overdueRentals: number;
    lostRentals: number;
    cancelledRentals: number;
    damagedUnitsReported: number;
  };
  byStatus: Record<EquipmentRentalStatus, number>;
  byEquipment: Array<{
    equipment_id: number;
    name: string;
    category: string;
    sport_type: string;
    rentals: number;
    units: number;
    revenue: number;
  }>;
  mostBorrowed?: Array<{
    equipment_id: number;
    name: string;
    category: string;
    sport_type: string;
    rentals: number;
    units: number;
    revenue: number;
  }>;
  overdueAndLostItems?: Array<{
    rental_id: number;
    status: EquipmentRentalStatus;
    customer_name: string;
    customer_phone: string;
    end_time: string;
    total_price: number;
    items: Array<{
      equipment_id: number;
      equipment_name: string;
      qty: number;
      outstanding_qty: number;
      missing_qty: number;
      damaged_qty: number;
    }>;
  }>;
  monthlyUsage?: Array<{
    month: string;
    rentals: number;
    units: number;
    overdue_count: number;
    lost_count: number;
    revenue: number;
  }>;
  byCategory: Array<{
    category: string;
    rentals: number;
    units: number;
    revenue: number;
  }>;
  chartSeries: Array<{ label: string; revenue: number; bookings: number }>;
}

interface AdminPortalProps {
  user: User;
  subPath: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}

function KpiTrendLine({
  current,
  previous,
  period,
  unit = 'pct',
  lowerIsBetter = false,
}: {
  current: number;
  previous: number | undefined;
  period: ReportPeriod;
  unit?: 'pct' | 'pts';
  lowerIsBetter?: boolean;
}) {
  if (previous === undefined) return null;
  const trend = computeKpiTrend(current, previous, period, { unit, lowerIsBetter });
  const colorClass =
    trend.tone === 'positive'
      ? 'text-[#15803D]'
      : trend.tone === 'negative'
        ? 'text-[#DC2626]'
        : 'text-slate-500';
  const Icon =
    trend.direction === 'up'
      ? TrendingUp
      : trend.direction === 'down'
        ? TrendingDown
        : Minus;

  return (
    <div
      data-testid="kpi-trend"
      className={`inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums tracking-tight whitespace-nowrap ${colorClass}`}
    >
      <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>{trend.text}</span>
    </div>
  );
}

export function AdminPortal({ user, subPath, onNavigate, onLogout }: AdminPortalProps) {
  const [users, setUsers] = useState<User[]>([]);
  const [courts, setCourts] = useState<Court[]>([]);
  const [plans, setPlans] = useState<MembershipPlan[]>([]);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [expiring, setExpiring] = useState<Membership[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [categories, setCategories] = useState<EquipmentCategory[]>([]);
  const [rentals, setRentals] = useState<EquipmentRental[]>([]);
  const [maintenanceQueue, setMaintenanceQueue] = useState<EquipmentMaintenanceRecord[]>([]);
  const [classes, setClasses] = useState<SportClass[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>('monthly');
  const [reportDate, setReportDate] = useState<string>(() =>
    readDateQueryParam(window.location.search, todayIsoDate())
  );
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [equipReport, setEquipReport] = useState<EquipmentReportSummary | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedLists, setExpandedLists] = useState<Record<string, boolean>>({});
  const isListExpanded = (key: string) => Boolean(expandedLists[key]);
  const toggleListExpanded = (key: string) =>
    setExpandedLists((prev) => ({ ...prev, [key]: !prev[key] }));

  // New user form
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('staff');
  const [newUserPass, setNewUserPass] = useState('');

  // New court form
  const [newCourtName, setNewCourtName] = useState('');
  const [newCourtSport, setNewCourtSport] = useState('badminton');
  const [newCourtPrice, setNewCourtPrice] = useState('15000');

  // Price editing map
  const [priceEdits, setPriceEdits] = useState<Record<number, string>>({});

  // New plan form
  const [newPlanName, setNewPlanName] = useState('');
  const [newPlanDays, setNewPlanDays] = useState('30');
  const [newPlanPrice, setNewPlanPrice] = useState('50000');
  const [newPlanDisc, setNewPlanDisc] = useState('15');

  // Equipment category management
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [editingCatId, setEditingCatId] = useState<number | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatDesc, setEditCatDesc] = useState('');

  // New equipment form
  const [newEqName, setNewEqName] = useState('');
  const [newEqCatId, setNewEqCatId] = useState('');
  const [newEqSport, setNewEqSport] = useState('badminton');
  const [newEqQty, setNewEqQty] = useState('5');
  const [newEqPrice, setNewEqPrice] = useState('2500');
  const [newEqCondition, setNewEqCondition] = useState('good');
  const [newEqNotes, setNewEqNotes] = useState('');
  const [newEqImageUrl, setNewEqImageUrl] = useState<string>(EQUIPMENT_IMAGE_PRESETS[0].url);

  // Edit equipment modal
  const [editingEq, setEditingEq] = useState<Equipment | null>(null);
  const [editEqName, setEditEqName] = useState('');
  const [editEqCatId, setEditEqCatId] = useState('');
  const [editEqSport, setEditEqSport] = useState('badminton');
  const [editEqQty, setEditEqQty] = useState('1');
  const [editEqPrice, setEditEqPrice] = useState('0');
  const [editEqCondition, setEditEqCondition] = useState('good');
  const [editEqNotes, setEditEqNotes] = useState('');
  const [editEqImageUrl, setEditEqImageUrl] = useState<string>(EQUIPMENT_IMAGE_PRESETS[0].url);

  // Rental history filter & Equipment Rules & Stock Fix state
  const [rentalStatusFilter, setRentalStatusFilter] = useState<'all' | EquipmentRentalStatus>('all');
  const [equipRules, setEquipRules] = useState<EquipmentRules | null>(null);
  const [ruleFeeMode, setRuleFeeMode] = useState<EquipmentFeeMode>('per_hour');
  const [ruleFeeAmount, setRuleFeeAmount] = useState('2000');
  const [ruleMaxHours, setRuleMaxHours] = useState('4');
  const [ruleMaxItems, setRuleMaxItems] = useState('5');
  const [savingRules, setSavingRules] = useState(false);

  const [confirmDeleteEqId, setConfirmDeleteEqId] = useState<number | null>(null);
  const [stockFixEq, setStockFixEq] = useState<Equipment | null>(null);
  const [stockFixAction, setStockFixAction] = useState<'stock_count' | 'write_off'>('stock_count');
  const [stockFixTotalQty, setStockFixTotalQty] = useState('0');
  const [stockFixDamagedWriteOff, setStockFixDamagedWriteOff] = useState('0');
  const [stockFixMissingWriteOff, setStockFixMissingWriteOff] = useState('0');
  const [stockFixReason, setStockFixReason] = useState('');
  const [savingStockFix, setSavingStockFix] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [uRes, cRes, pRes, mRes, expRes, catRes, eqRes, rulesRes, rentRes, maintRes, clsRes, audRes] =
        await Promise.all([
          apiRequest<{ users: User[] }>('/api/admin/users'),
          apiRequest<{ courts: Court[] }>('/api/admin/courts'),
          apiRequest<{ plans: MembershipPlan[] }>('/api/membership-plans'),
          apiRequest<{ memberships: Membership[] }>('/api/memberships'),
          apiRequest<{ expiring: Membership[] }>('/api/memberships/expiring'),
          apiRequest<{ categories: EquipmentCategory[] }>(
            '/api/equipment/categories?include_inactive=1'
          ),
          apiRequest<{ equipment: Equipment[] }>('/api/equipment?include_inactive=1'),
          apiRequest<{ rules: EquipmentRules }>('/api/equipment/rules'),
          apiRequest<{ rentals: EquipmentRental[] }>('/api/rentals'),
          apiRequest<{ records: EquipmentMaintenanceRecord[] }>('/api/equipment/maintenance'),
          apiRequest<{ classes: SportClass[] }>('/api/classes'),
          apiRequest<{ logs: AuditLogEntry[] }>('/api/admin/audit'),
        ]);
      setUsers(uRes.users);
      setCourts(cRes.courts);
      const map: Record<number, string> = {};
      cRes.courts.forEach((c) => {
        map[c.id] = String(c.hourly_price);
      });
      setPriceEdits(map);
      setPlans(pRes.plans);
      setMemberships(mRes.memberships);
      setExpiring(expRes.expiring);
      setCategories(catRes.categories);
      setNewEqCatId((prev) => {
        if (prev && catRes.categories.some((cat) => String(cat.id) === prev)) return prev;
        const firstActive = catRes.categories.find((cat) => cat.is_active === 1);
        return firstActive ? String(firstActive.id) : '';
      });
      setEquipment(eqRes.equipment);
      setEquipRules(rulesRes.rules);
      setRuleFeeMode(rulesRes.rules.fee_mode);
      setRuleFeeAmount(String(rulesRes.rules.fee_amount));
      setRuleMaxHours(String(rulesRes.rules.max_loan_hours));
      setRuleMaxItems(String(rulesRes.rules.max_items_per_customer));
      setRentals(rentRes.rentals);
      setMaintenanceQueue(maintRes.records);
      setClasses(clsRes.classes);
      setAuditLogs(audRes.logs);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to load admin data.',
      });
    }
  }, []);

  const loadReport = useCallback(async (period: ReportPeriod, refDate: string) => {
    try {
      const [summaryRes, eqRepRes] = await Promise.all([
        apiRequest<ReportSummary>(`/api/reports/summary?period=${period}&date=${refDate}`),
        apiRequest<EquipmentReportSummary>(`/api/reports/equipment?period=${period}&date=${refDate}`),
      ]);
      setReport(summaryRes);
      setEquipReport(eqRepRes);
    } catch {
      // handled cleanly
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    loadReport(reportPeriod, reportDate);
  }, [reportPeriod, reportDate, loadReport]);

  useEffect(() => {
    if (subPath !== '/admin' && subPath !== '/admin/reports') return;
    const nextSearch = buildSearchWithDateParam(window.location.search, reportDate);
    if (window.location.search !== nextSearch) {
      window.history.replaceState({}, '', `${window.location.pathname}${nextSearch}`);
    }
  }, [subPath, reportDate]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          full_name: newUserName,
          email: newUserEmail,
          phone: newUserPhone,
          role: newUserRole,
          password: newUserPass,
        }),
      });
      setFeedback({ type: 'ok', msg: `Created ${newUserRole} account for ${newUserName}.` });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPhone('');
      setNewUserPass('');
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to create user.',
      });
    }
  };

  const handleToggleUserActive = async (target: User) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: target.is_active === 1 ? 0 : 1 }),
      });
      setFeedback({ type: 'ok', msg: `Updated status for ${target.full_name}.` });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to update user.',
      });
    }
  };

  const handleCreateCourt = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/admin/courts', {
        method: 'POST',
        body: JSON.stringify({
          name: newCourtName,
          sport_type: newCourtSport,
          hourly_price: Number(newCourtPrice),
        }),
      });
      setFeedback({ type: 'ok', msg: `Added ${newCourtName}.` });
      setNewCourtName('');
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to add court.',
      });
    }
  };

  const handleUpdateCourt = async (
    court: Court,
    nextStatus?: 'active' | 'closed' | 'maintenance'
  ) => {
    setFeedback(null);
    try {
      const nextPrice = Number(priceEdits[court.id] ?? court.hourly_price);
      await apiRequest(`/api/admin/courts/${court.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          hourly_price: nextPrice,
          status: nextStatus ?? court.status,
        }),
      });
      setFeedback({ type: 'ok', msg: `Updated ${court.name}.` });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to update court.',
      });
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/membership-plans', {
        method: 'POST',
        body: JSON.stringify({
          name: newPlanName,
          duration_days: Number(newPlanDays),
          price: Number(newPlanPrice),
          discount_pct: Number(newPlanDisc),
          description: `${newPlanDisc}% discount on all court bookings for ${newPlanDays} days.`,
        }),
      });
      setFeedback({ type: 'ok', msg: `Created plan "${newPlanName}".` });
      setNewPlanName('');
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to create plan.',
      });
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/equipment/categories', {
        method: 'POST',
        body: JSON.stringify({ name: newCatName, description: newCatDesc }),
      });
      setFeedback({ type: 'ok', msg: `Created category "${newCatName}".` });
      setNewCatName('');
      setNewCatDesc('');
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to create category.',
      });
    }
  };

  const handleSaveCategory = async (catId: number) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/equipment/categories/${catId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editCatName, description: editCatDesc }),
      });
      setFeedback({ type: 'ok', msg: `Updated category "${editCatName}".` });
      setEditingCatId(null);
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to update category.',
      });
    }
  };

  const handleToggleCategoryActive = async (cat: EquipmentCategory) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/equipment/categories/${cat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: cat.is_active === 1 ? 0 : 1 }),
      });
      setFeedback({
        type: 'ok',
        msg: `${cat.is_active === 1 ? 'Deactivated' : 'Activated'} category "${cat.name}".`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to update category status.',
      });
    }
  };

  const handleAddEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const chosenCat = categories.find((c) => String(c.id) === newEqCatId);
      await apiRequest('/api/equipment', {
        method: 'POST',
        body: JSON.stringify({
          name: newEqName,
          category_id: chosenCat ? chosenCat.id : undefined,
          category: chosenCat ? chosenCat.name : 'General',
          sport_type: newEqSport,
          total_qty: Number(newEqQty),
          hourly_price: Number(newEqPrice),
          item_condition: newEqCondition,
          notes: newEqNotes,
          image_url: newEqImageUrl,
        }),
      });
      setFeedback({ type: 'ok', msg: `Added ${newEqName} to equipment inventory.` });
      setNewEqName('');
      setNewEqNotes('');
      await loadAll();
      await loadReport(reportPeriod, reportDate);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to add equipment.',
      });
    }
  };

  const openEditEquipment = (eq: Equipment) => {
    setEditingEq(eq);
    setEditEqName(eq.name);
    setEditEqCatId(eq.category_id ? String(eq.category_id) : '');
    setEditEqSport(eq.sport_type);
    setEditEqQty(String(eq.total_qty));
    setEditEqPrice(String(eq.hourly_price));
    setEditEqCondition(eq.item_condition);
    setEditEqNotes(eq.notes ?? '');
    setEditEqImageUrl(eq.image_url || EQUIPMENT_IMAGE_PRESETS[0].url);
  };

  const handleSaveEditEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEq) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/equipment/${editingEq.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editEqName,
          category_id: editEqCatId ? Number(editEqCatId) : undefined,
          sport_type: editEqSport,
          total_qty: Number(editEqQty),
          hourly_price: Number(editEqPrice),
          item_condition: editEqCondition,
          notes: editEqNotes,
          image_url: editEqImageUrl,
        }),
      });
      setFeedback({ type: 'ok', msg: `Updated equipment "${editEqName}".` });
      setEditingEq(null);
      await loadAll();
      await loadReport(reportPeriod, reportDate);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to update equipment.',
      });
    }
  };

  const handleToggleEquipmentActive = async (eq: Equipment) => {
    setFeedback(null);
    try {
      const nextActive = eq.is_active === 1 ? 0 : 1;
      await apiRequest(`/api/equipment/${eq.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: nextActive }),
      });
      setFeedback({
        type: 'ok',
        msg: `${nextActive === 1 ? 'Reactivated' : 'Deactivated'} "${eq.name}".`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to update equipment status.',
      });
    }
  };

  const handleSaveEquipmentRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRules(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ rules: EquipmentRules }>('/api/equipment/rules', {
        method: 'PUT',
        body: JSON.stringify({
          fee_mode: ruleFeeMode,
          fee_amount: Number(ruleFeeAmount || 0),
          max_loan_hours: Number(ruleMaxHours || 4),
          max_items_per_customer: Number(ruleMaxItems || 5),
        }),
      });
      setEquipRules(res.rules);
      setFeedback({
        type: 'ok',
        msg: `Saved equipment loan rules (${res.rules.fee_mode}, max ${res.rules.max_loan_hours}h, max ${res.rules.max_items_per_customer} items/customer).`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to save equipment loan rules.',
      });
    } finally {
      setSavingRules(false);
    }
  };

  const openStockFixModal = (eq: Equipment, action: 'stock_count' | 'write_off' = 'stock_count') => {
    setStockFixEq(eq);
    setStockFixAction(action);
    setStockFixTotalQty(String(eq.total_qty));
    setStockFixDamagedWriteOff(String(eq.damaged_qty));
    setStockFixMissingWriteOff(String(eq.missing_qty));
    setStockFixReason('');
  };

  const handleSubmitStockFix = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockFixEq) return;
    setSavingStockFix(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/equipment/${stockFixEq.id}/stock-fix`, {
        method: 'POST',
        body: JSON.stringify(
          stockFixAction === 'write_off'
            ? {
                action: 'write_off',
                damaged_writeoff_qty: Number(stockFixDamagedWriteOff || 0),
                missing_writeoff_qty: Number(stockFixMissingWriteOff || 0),
                reason: stockFixReason,
              }
            : {
                action: 'stock_count',
                new_total_qty: Number(stockFixTotalQty),
                reason: stockFixReason,
              }
        ),
      });
      setFeedback({
        type: 'ok',
        msg:
          stockFixAction === 'write_off'
            ? `Wrote off lost/damaged units for "${stockFixEq.name}" and logged to audit trail.`
            : `Updated physical stock count for "${stockFixEq.name}" and logged to audit trail.`,
      });
      setStockFixEq(null);
      await Promise.all([loadAll(), loadReport(reportPeriod, reportDate)]);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to update stock count.',
      });
    } finally {
      setSavingStockFix(false);
    }
  };

  const handleDeleteOrRetireEquipment = async (eq: Equipment) => {
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; retired?: boolean; deleted?: boolean }>(
        `/api/equipment/${eq.id}`,
        { method: 'DELETE' }
      );
      setConfirmDeleteEqId(null);
      setFeedback({
        type: 'ok',
        msg: res.retired
          ? `Retired "${eq.name}" from active catalogue (historical loan records preserved).`
          : `Deleted unused equipment item "${eq.name}".`,
      });
      await Promise.all([loadAll(), loadReport(reportPeriod, reportDate)]);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to delete or retire equipment.',
      });
    }
  };

  const handleUpdateMaintenance = async (
    ticketId: number,
    status: 'in_progress' | 'resolved',
    writeOff = false
  ) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/equipment/maintenance/${ticketId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, write_off: writeOff }),
      });
      setFeedback({
        type: 'ok',
        msg:
          status === 'in_progress'
            ? `Maintenance ticket #${ticketId} marked in progress.`
            : writeOff
              ? `Ticket #${ticketId} resolved and units written off from stock.`
              : `Ticket #${ticketId} resolved and units restored to active service.`,
      });
      await loadAll();
      await loadReport(reportPeriod, reportDate);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to update maintenance ticket.',
      });
    }
  };

  const handleCancelClass = async (classId: number) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/classes/${classId}/cancel`, { method: 'PATCH' });
      setFeedback({ type: 'ok', msg: `Class #${classId} cancelled.` });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to cancel class.',
      });
    }
  };

  const openMaintenanceCount = maintenanceQueue.filter((m) => m.status !== 'resolved').length;
  const overdueRentalsCount = rentals.filter((r) => r.status === 'Overdue').length;
  const activeEquipmentCount = equipment.filter((e) => e.is_active === 1).length;

  const menuGroups = [
    {
      title: 'Analytics',
      items: [
        { label: 'Overview', path: '/admin', icon: LayoutDashboard },
        { label: 'Reports', path: '/admin/reports', icon: BarChart3 },
      ],
    },
    {
      title: 'Operations',
      items: [
        { label: 'Courts & Prices', path: '/admin/courts', icon: MapPin },
        {
          label: 'Equipment',
          path: '/admin/equipment',
          icon: Package,
          badge:
            overdueRentalsCount + openMaintenanceCount > 0
              ? overdueRentalsCount + openMaintenanceCount
              : undefined,
        },
        { label: 'Classes', path: '/admin/classes', icon: CalendarDays },
      ],
    },
    {
      title: 'People & Access',
      items: [
        { label: 'Users', path: '/admin/users', icon: Users },
        {
          label: 'Memberships',
          path: '/admin/memberships',
          icon: CreditCard,
          badge: expiring.length > 0 ? expiring.length : undefined,
        },
        { label: 'Audit Log', path: '/admin/audit', icon: ShieldCheck },
      ],
    },
  ];

  const menuItems = menuGroups.flatMap((g) => g.items);

  const activeCourtsCount = courts.filter((c) => c.status === 'active').length;
  const scheduledClasses = classes.filter((c) => c.status === 'scheduled');
  const q = searchQuery.trim().toLowerCase();

  const initialsOf = (name: string) =>
    name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('');

  const filteredUsers = q
    ? users.filter(
        (u) =>
          u.full_name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.role.toLowerCase().includes(q)
      )
    : users;

  const filteredCourts = q
    ? courts.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.sport_type.toLowerCase().includes(q) ||
          c.status.toLowerCase().includes(q)
      )
    : courts;

  const filteredAuditLogs = q
    ? auditLogs.filter(
        (l) =>
          l.user_name.toLowerCase().includes(q) ||
          l.action.toLowerCase().includes(q) ||
          l.details.toLowerCase().includes(q)
      )
    : auditLogs;

  const filteredEquipment = q
    ? equipment.filter(
        (eq) =>
          eq.name.toLowerCase().includes(q) ||
          eq.category.toLowerCase().includes(q) ||
          eq.sport_type.toLowerCase().includes(q)
      )
    : equipment;

  const filteredClasses = q
    ? classes.filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.coach_name.toLowerCase().includes(q) ||
          (c.court_name ?? '').toLowerCase().includes(q)
      )
    : classes;

  const currentSectionTitle =
    menuItems.find((m) => m.path === subPath)?.label ?? 'Dashboard';

  const todayStr = todayIsoDate();

  return (
    <div className="bg-gradient-to-br from-[#EDF3EF] via-[#F4F7F9] to-[#E5EFE8] min-h-[calc(100vh-140px)]">
      <div className="max-w-[1360px] mx-auto px-3 sm:px-6 py-5">
        <div className="bg-white/75 backdrop-blur-xs border border-[#D4E0DA] rounded-2xl p-3 sm:p-4 flex flex-col lg:flex-row gap-4 items-start">
          {/* GROUPED COMPACT SIDEBAR (No vertical void) */}
          <aside className="w-full min-w-0 lg:w-60 shrink-0 bg-[#FAFBFD] border border-[#DDE4EE] rounded-xl p-3.5 space-y-5">
            <nav aria-label="Admin sidebar navigation" className="space-y-3.5">
              {menuGroups.map((group) => (
                <div key={group.title}>
                  <div className="text-[11px] font-semibold text-slate-400 px-2.5 mb-1">
                    {group.title}
                  </div>
                  <div className="flex flex-wrap lg:flex-col gap-1">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = subPath === item.path;
                      return (
                        <button
                          key={item.path}
                          type="button"
                          onClick={() => onNavigate(item.path)}
                          className={`shrink-0 lg:w-full flex items-center justify-between gap-2 px-3 py-2 min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#0B1F3A] text-white shadow-xs'
                              : 'text-slate-600 hover:bg-slate-100 hover:text-[#0B1F3A]'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2">
                            <Icon
                              className={`w-4 h-4 ${active ? 'text-[#C6FF00]' : 'text-slate-400'}`}
                            />
                            <span>{item.label}</span>
                          </span>
                          {item.badge !== undefined && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono-num font-bold ${
                                active
                                  ? 'bg-[#C6FF00] text-[#0B1F3A]'
                                  : 'bg-[#0B1F3A] text-white'
                              }`}
                            >
                              {item.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>

            {/* Yangon Complex Theme Card (tightly anchored right under nav) */}
            <div className="hidden lg:block relative overflow-hidden rounded-xl bg-gradient-to-br from-[#06182C] via-[#0A382E] to-[#136932] text-white p-4 space-y-2">
              <ComplexEmeraldBackdrop />
              <div className="relative z-10 text-xs font-bold tracking-wide text-[#C6FF00]">
                Yangon Complex
              </div>
              <div className="relative z-10 font-mono-num text-lg font-bold">06:00–22:00</div>
              <p className="relative z-10 text-xs text-slate-200 leading-relaxed">
                {activeCourtsCount} of {courts.length} courts open · {courts.length - activeCourtsCount} maint.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('/admin/courts')}
                className="relative z-10 w-full min-h-[34px] rounded-lg bg-[#C6FF00] hover:bg-[#d7ff4d] text-[#0B1F3A] text-xs font-bold cursor-pointer"
              >
                Manage Courts
              </button>
            </div>
          </aside>

          {/* MAIN CONTENT WORKSPACE */}
          <div className="flex-1 w-full min-w-0 space-y-4">
            {/* Top Search & Admin Identity Bar */}
            <div className="bg-white border border-[#DDE4EE] rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[200px] max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  aria-label="Search admin console"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search users, courts, equipment, classes, audit logs..."
                  className="w-full min-h-[36px] pl-9 pr-3 rounded-lg bg-[#F8FAFC] border border-slate-200 text-xs text-[#0B1F3A] placeholder:text-slate-400 focus:outline-2 focus:outline-[#0B1F3A]"
                />
              </div>

              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-[#0B1F3A] text-[#C6FF00] font-display font-bold text-xs flex items-center justify-center shrink-0">
                  {initialsOf(user.full_name)}
                </div>
                <div className="leading-tight">
                  <div className="text-xs font-bold text-[#0B1F3A]">{user.full_name}</div>
                  <div className="text-[11px] text-slate-500">{user.email}</div>
                </div>
              </div>
            </div>

            {subPath === '/admin' && q.length > 0 && (
              <div
                data-testid="admin-quick-search"
                className="bg-white border border-[#DDE4EE] rounded-xl p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#0B1F3A]">
                    Quick Matches for &ldquo;{searchQuery.trim()}&rdquo;
                  </div>
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="text-xs font-semibold text-slate-500 hover:text-[#0B1F3A] cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                  <button
                    type="button"
                    onClick={() => onNavigate('/admin/courts')}
                    className="text-left p-2.5 rounded-lg bg-[#F8FAFC] hover:bg-slate-100 border border-[#DDE4EE] cursor-pointer"
                  >
                    <div className="font-semibold text-[#0B1F3A]">Courts ({filteredCourts.length})</div>
                    <div className="text-slate-500 truncate mt-0.5">
                      {filteredCourts[0]?.name ?? 'No matching courts'}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('/admin/equipment')}
                    className="text-left p-2.5 rounded-lg bg-[#F8FAFC] hover:bg-slate-100 border border-[#DDE4EE] cursor-pointer"
                  >
                    <div className="font-semibold text-[#0B1F3A]">
                      Equipment ({filteredEquipment.length})
                    </div>
                    <div className="text-slate-500 truncate mt-0.5">
                      {filteredEquipment[0]?.name ?? 'No matching equipment'}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('/admin/users')}
                    className="text-left p-2.5 rounded-lg bg-[#F8FAFC] hover:bg-slate-100 border border-[#DDE4EE] cursor-pointer"
                  >
                    <div className="font-semibold text-[#0B1F3A]">Users ({filteredUsers.length})</div>
                    <div className="text-slate-500 truncate mt-0.5">
                      {filteredUsers[0]?.full_name ?? 'No matching users'}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('/admin/classes')}
                    className="text-left p-2.5 rounded-lg bg-[#F8FAFC] hover:bg-slate-100 border border-[#DDE4EE] cursor-pointer"
                  >
                    <div className="font-semibold text-[#0B1F3A]">
                      Classes ({filteredClasses.length})
                    </div>
                    <div className="text-slate-500 truncate mt-0.5">
                      {filteredClasses[0]?.title ?? 'No matching classes'}
                    </div>
                  </button>
                </div>
              </div>
            )}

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

            {/* Section Hero Banner (Operations & People & Access match Analytics header design) */}
            {subPath !== '/admin' && subPath !== '/admin/reports' && (() => {
              const activeUsersCount = users.filter((u) => u.is_active === 1).length;
              const staffAdminCount = users.filter(
                (u) => u.role === 'staff' || u.role === 'admin'
              ).length;
              const activeMemberPasses = memberships.filter((m) => m.status === 'active').length;

              const headerMeta: Record<
                string,
                {
                  group: string;
                  title: string;
                  subtitle: string;
                  secondaryAction?: { label: string; path: string };
                }
              > = {
                '/admin/courts': {
                  group: 'SportSphere Yangon · Operations',
                  title: 'Courts & Prices',
                  subtitle: `${activeCourtsCount} open · ${courts.length - activeCourtsCount} maint. or closed · ${courts.length} total courts`,
                  secondaryAction: { label: 'Court Reports', path: '/admin/reports' },
                },
                '/admin/equipment': {
                  group: 'SportSphere Yangon · Operations',
                  title: 'Equipment & Loans',
                  subtitle: `${activeEquipmentCount} active catalogue items · ${overdueRentalsCount} overdue loans · ${openMaintenanceCount} open maint.`,
                  secondaryAction: { label: 'Equipment Reports', path: '/admin/reports' },
                },
                '/admin/classes': {
                  group: 'SportSphere Yangon · Operations',
                  title: 'Training Classes',
                  subtitle: `${scheduledClasses.length} scheduled sessions · ${classes.length} total classes`,
                  secondaryAction: { label: 'Schedule Reports', path: '/admin/reports' },
                },
                '/admin/users': {
                  group: 'SportSphere Yangon · People & Access',
                  title: 'Users & Staff Access',
                  subtitle: `${activeUsersCount} active accounts · ${staffAdminCount} staff & administrators`,
                  secondaryAction: { label: 'Audit Log', path: '/admin/audit' },
                },
                '/admin/memberships': {
                  group: 'SportSphere Yangon · People & Access',
                  title: 'Memberships & Plans',
                  subtitle: `${plans.length} plans · ${activeMemberPasses} active passes · ${expiring.length} expiring soon`,
                  secondaryAction: { label: 'View Users', path: '/admin/users' },
                },
                '/admin/audit': {
                  group: 'SportSphere Yangon · People & Access',
                  title: 'Audit Log',
                  subtitle: `${auditLogs.length} recorded administrative & operational events`,
                  secondaryAction: { label: 'View Users', path: '/admin/users' },
                },
              };

              const meta = headerMeta[subPath] ?? {
                group: 'SportSphere Yangon · Administrative Management',
                title: currentSectionTitle,
                subtitle: 'Complex operations & access control',
              };

              return (
                <div
                  data-testid="admin-section-hero"
                  className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#06182C] via-[#0A382E] to-[#136932] text-white p-5"
                >
                  <ComplexEmeraldBackdrop />
                  <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="text-xs font-bold tracking-wide text-[#C6FF00]">
                        {meta.group}
                      </div>
                      <h1 className="font-display text-3xl font-extrabold uppercase text-white mt-0.5">
                        {meta.title}
                      </h1>
                      <p className="text-xs text-emerald-100/90 mt-0.5">{meta.subtitle}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onNavigate('/admin')}
                        className="px-3 py-2 min-h-[36px] rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white text-xs font-semibold cursor-pointer"
                      >
                        ← Overview
                      </button>
                      {meta.secondaryAction && (
                        <button
                          type="button"
                          onClick={() => onNavigate(meta.secondaryAction!.path)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[36px] rounded-lg bg-[#C6FF00] hover:bg-[#d7ff4d] text-[#0B1F3A] text-xs font-bold cursor-pointer"
                        >
                          <span>{meta.secondaryAction.label}</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* ADMIN OVERVIEW DASHBOARD */}
            {subPath === '/admin' && report && (
              <div className="space-y-4">
                {/* THEMED HERO BANNER (Navy-Forest-Green Gradient + Organic Hills/Ring Graphics) */}
                <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#06182C] via-[#0A382E] to-[#136932] text-white p-5 space-y-4">
                  <ComplexEmeraldBackdrop />

                  <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="text-xs font-bold tracking-wide text-[#C6FF00]">
                        SportSphere Yangon · Executive Analytics
                      </div>
                      <h1 className="font-display text-3xl font-extrabold uppercase text-white mt-0.5">
                        Executive Overview
                      </h1>
                      <p className="text-xs text-emerald-100/90 mt-0.5">
                        {report.label} · {activeCourtsCount} of {courts.length} courts active
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onNavigate('/admin/courts')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white text-xs font-bold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Court</span>
                      </button>
                      <a
                        href={`/api/reports/export.csv?period=${reportPeriod}&date=${reportDate}`}
                        className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white text-xs font-bold"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Export CSV</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => onNavigate('/admin/reports')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[36px] rounded-lg bg-[#C6FF00] hover:bg-[#d7ff4d] text-[#0B1F3A] text-xs font-bold cursor-pointer"
                      >
                        <span>Full Reports</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* SHARED HISTORICAL DATE-RANGE SELECTOR */}
                  <div className="relative z-10">
                    <AdminDateRangeSelector
                      period={reportPeriod}
                      onPeriodChange={setReportPeriod}
                      refDate={reportDate}
                      onRefDateChange={setReportDate}
                      todayDate={todayStr}
                      theme="dark"
                    />
                  </div>
                </div>

                {/* TIER 1: 4 COMPACT EXECUTIVE KPI CARDS */}
                <section aria-label="Key metrics" className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
                  <div className="bg-white border border-[#D4E0DA] rounded-xl p-4 flex flex-col justify-between gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-600 capitalize">
                        {reportPeriod} Court Revenue
                      </span>
                      <button
                        type="button"
                        aria-label="Open court revenue reports"
                        onClick={() => onNavigate('/admin/reports')}
                        className="w-7 h-7 rounded-lg border border-[#DDE4EE] text-[#0B1F3A] flex items-center justify-center shrink-0 cursor-pointer hover:border-[#0B1F3A]"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="space-y-1">
                      <div className="font-mono-num text-xl font-bold text-[#15803D] whitespace-nowrap">
                        {formatMMK(report.kpis.totalRevenue)}
                      </div>
                      <KpiTrendLine
                        current={report.kpis.totalRevenue}
                        previous={report.previousKpis?.totalRevenue}
                        period={reportPeriod}
                      />
                      <div className="text-xs text-slate-500">
                        {report.kpis.activeBookings} active bookings
                        {equipReport ? ` · +${formatMMK(equipReport.kpis.totalRevenue)} gear` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="bg-white border border-[#D4E0DA] rounded-xl p-4 flex flex-col justify-between gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-600">Total Bookings</span>
                      <button
                        type="button"
                        aria-label="Open booking reports"
                        onClick={() => onNavigate('/admin/reports')}
                        className="w-7 h-7 rounded-lg border border-[#DDE4EE] text-[#0B1F3A] flex items-center justify-center shrink-0 cursor-pointer hover:border-[#0B1F3A]"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="space-y-1">
                      <div className="font-mono-num text-xl font-bold text-[#0B1F3A]">
                        {report.kpis.totalBookings}
                      </div>
                      <KpiTrendLine
                        current={report.kpis.totalBookings}
                        previous={report.previousKpis?.totalBookings}
                        period={reportPeriod}
                      />
                      <div className="text-xs text-slate-500">
                        {report.kpis.cancellations} cancelled · {report.kpis.noShows} no-shows
                      </div>
                    </div>
                  </div>

                  <div className="bg-white border border-[#D4E0DA] rounded-xl p-4 flex flex-col justify-between gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-600">Court Utilisation</span>
                      <button
                        type="button"
                        aria-label="Manage courts"
                        onClick={() => onNavigate('/admin/courts')}
                        className="w-7 h-7 rounded-lg border border-[#DDE4EE] text-[#0B1F3A] flex items-center justify-center shrink-0 cursor-pointer hover:border-[#0B1F3A]"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="space-y-1">
                      <div className="font-mono-num text-xl font-bold text-[#0B1F3A]">
                        {report.kpis.utilisationPct}%
                      </div>
                      <KpiTrendLine
                        current={report.kpis.utilisationPct}
                        previous={report.previousKpis?.utilisationPct}
                        period={reportPeriod}
                        unit="pts"
                      />
                      <div className="text-xs text-slate-500">
                        {activeCourtsCount} active · {courts.length - activeCourtsCount} maint.
                      </div>
                    </div>
                  </div>

                  <div className="bg-white border border-[#D4E0DA] rounded-xl p-4 flex flex-col justify-between gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-600">
                        Memberships &amp; Gear
                      </span>
                      <button
                        type="button"
                        aria-label="Manage equipment"
                        onClick={() => onNavigate('/admin/equipment')}
                        className="w-7 h-7 rounded-lg border border-[#DDE4EE] text-[#0B1F3A] flex items-center justify-center shrink-0 cursor-pointer hover:border-[#0B1F3A]"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div>
                      <div className="font-mono-num text-xl font-bold text-[#0B1F3A]">
                        {report.kpis.activeMemberships} members
                      </div>
                      <div
                        className={`text-xs font-medium mt-0.5 ${
                          overdueRentalsCount > 0 ? 'text-[#EF4444]' : 'text-slate-500'
                        }`}
                      >
                        {overdueRentalsCount} overdue loans · {openMaintenanceCount} maint.
                      </div>
                    </div>
                  </div>
                </section>

                {/* TIER 2: FOCUSED ANALYTICS PAIR */}
                <section aria-label="Performance and facility analytics" className="grid lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-7 min-w-0 bg-white border border-[#D4E0DA] rounded-xl p-4 flex flex-col justify-between gap-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-bold text-[#0B1F3A]">
                          Booking &amp; Revenue Trend
                        </h2>
                        <p className="text-xs text-slate-500">
                          Latest 7 points within {report.label}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('/admin/reports')}
                        className="text-xs font-semibold text-[#15803D] hover:underline shrink-0 cursor-pointer"
                      >
                        Full Report →
                      </button>
                    </div>

                    <WeeklyCapsuleChart data={report.chartSeries} />

                    <div className="border-t border-[#E6ECF4] pt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                      <span>
                        Peak hour:{' '}
                        <strong className="font-mono-num text-[#0B1F3A]">
                          {report.busiestHours[0]?.hour ?? '—'}
                        </strong>{' '}
                        ({report.busiestHours[0]?.count ?? 0} bookings)
                      </span>
                      {equipReport && (
                        <span>
                          Equipment loans:{' '}
                          <strong className="font-mono-num text-[#0B1F3A]">
                            {equipReport.kpis.totalRentals} ({formatMMK(equipReport.kpis.totalRevenue)})
                          </strong>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="lg:col-span-5 min-w-0 bg-white border border-[#D4E0DA] rounded-xl p-4 flex flex-col justify-between gap-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-bold text-[#0B1F3A]">Top Performing Courts</h2>
                        <p className="text-xs text-slate-500">
                          Utilisation load &amp; revenue breakdown
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('/admin/courts')}
                        className="text-xs font-semibold text-[#15803D] hover:underline shrink-0 cursor-pointer"
                      >
                        Manage Courts →
                      </button>
                    </div>

                    <UtilisationGauge
                      utilisationPct={report.kpis.utilisationPct}
                      activeCourts={activeCourtsCount}
                      totalCourts={courts.length}
                      periodLabel={`${reportPeriod.charAt(0).toUpperCase() + reportPeriod.slice(1)} Court Load`}
                    />

                    <div className="border-t border-[#E6ECF4] pt-2.5 space-y-1.5">
                      {report.busiestCourts.slice(0, 3).map((c) => (
                        <div key={c.name} className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[#0B1F3A] truncate">{c.name}</span>
                          <span className="font-mono-num text-slate-600 shrink-0">
                            {c.bookings} bks · {formatMMK(c.revenue)}
                          </span>
                        </div>
                      ))}
                      {report.busiestCourts.length === 0 && (
                        <p className="text-xs text-slate-500">No court activity in this period.</p>
                      )}
                    </div>
                  </div>
                </section>

                {/* TIER 3: 3 SEPARATE FOCUSED OPERATIONAL CARDS (1 TOPIC EACH) */}
                <section aria-label="Operational queues" className="grid md:grid-cols-3 gap-4">
                  {/* Card 1: Expiring Memberships */}
                  <div className="min-w-0 bg-white border border-[#D4E0DA] rounded-xl p-4 flex flex-col justify-between gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-bold text-[#0B1F3A]">Expiring Memberships</h2>
                      <button
                        type="button"
                        onClick={() => onNavigate('/admin/memberships')}
                        className="text-xs font-semibold text-[#15803D] hover:underline cursor-pointer"
                      >
                        Manage →
                      </button>
                    </div>
                    {expiring.length > 0 ? (
                      <div className="divide-y divide-[#EEF2F7] flex-1">
                        {expiring.slice(0, 3).map((m) => (
                          <div key={m.id} className="py-2 first:pt-0 last:pb-0">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[#0B1F3A] truncate">
                                {m.customer_name}
                              </span>
                              <span className="font-mono-num text-[11px] font-semibold text-[#D94E0F] shrink-0">
                                {m.expiry_date}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">{m.plan_name}</div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 flex-1">
                        No memberships expiring within 14 days.
                      </p>
                    )}
                  </div>

                  {/* Card 2: Upcoming Classes */}
                  <div className="min-w-0 bg-white border border-[#D4E0DA] rounded-xl p-4 flex flex-col justify-between gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-bold text-[#0B1F3A]">Upcoming Classes</h2>
                      <button
                        type="button"
                        onClick={() => onNavigate('/admin/classes')}
                        className="text-xs font-semibold text-[#15803D] hover:underline cursor-pointer"
                      >
                        View All →
                      </button>
                    </div>
                    <div className="divide-y divide-[#EEF2F7] flex-1">
                      {scheduledClasses.slice(0, 3).map((cls) => (
                        <div
                          key={cls.id}
                          className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-7 h-7 rounded-md bg-[#F1F5F9] text-[#0B1F3A] flex items-center justify-center shrink-0">
                              <SportIcon sport={cls.sport_type} className="w-3.5 h-3.5" />
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[#0B1F3A] truncate">
                                {cls.title}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono-num truncate">
                                {cls.start_time.slice(0, 16)}
                              </div>
                            </div>
                          </div>
                          <span className="font-mono-num text-xs font-semibold text-[#0B1F3A] shrink-0">
                            {cls.enrolled_count}/{cls.max_places}
                          </span>
                        </div>
                      ))}
                      {scheduledClasses.length === 0 && (
                        <p className="text-xs text-slate-500 py-1">No scheduled classes.</p>
                      )}
                    </div>
                  </div>

                  {/* Card 3: Alerts & Audit Trail */}
                  <div className="min-w-0 bg-white border border-[#D4E0DA] rounded-xl p-4 flex flex-col justify-between gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-bold text-[#0B1F3A]">Recent Audit Trail</h2>
                      <button
                        type="button"
                        onClick={() => onNavigate('/admin/audit')}
                        className="text-xs font-semibold text-[#15803D] hover:underline cursor-pointer"
                      >
                        Full Log →
                      </button>
                    </div>

                    {(overdueRentalsCount > 0 || openMaintenanceCount > 0) && (
                      <button
                        type="button"
                        onClick={() => onNavigate('/admin/equipment')}
                        className="w-full text-left rounded-lg bg-amber-50 hover:bg-amber-100/80 border border-amber-200 px-3 py-2 flex items-center justify-between gap-2 text-xs text-amber-900 font-semibold cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-[#D94E0F] shrink-0" />
                          <span>
                            {overdueRentalsCount} overdue · {openMaintenanceCount} maint.
                          </span>
                        </span>
                        <span className="text-[#0B1F3A]">Review →</span>
                      </button>
                    )}

                    <div className="divide-y divide-[#EEF2F7] flex-1">
                      {filteredAuditLogs.slice(0, 3).map((log) => (
                        <div key={log.id} className="py-2 first:pt-0 last:pb-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#0B1F3A] truncate">
                              {log.user_name}
                            </span>
                            <span className="text-[11px] font-mono-num text-slate-400 shrink-0">
                              {log.created_at.slice(5, 16)}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 truncate">{log.details}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </section>
              </div>
            )}

      {/* USERS MANAGEMENT */}
      {subPath === '/admin/users' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateUser}
            className="bg-white border border-[#DDE4EE] rounded-lg p-5 grid sm:grid-cols-6 gap-3 items-end"
          >
            <div>
              <label htmlFor="u-name" className="block text-xs font-semibold mb-1">
                Full Name
              </label>
              <input
                id="u-name"
                type="text"
                required
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="u-email" className="block text-xs font-semibold mb-1">
                Email
              </label>
              <input
                id="u-email"
                type="email"
                required
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="u-phone" className="block text-xs font-semibold mb-1">
                Phone
              </label>
              <input
                id="u-phone"
                type="text"
                required
                value={newUserPhone}
                onChange={(e) => setNewUserPhone(e.target.value)}
                placeholder="+95 9 000 ..."
                className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="u-role" className="block text-xs font-semibold mb-1">
                Role
              </label>
              <select
                id="u-role"
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                className="w-full min-h-[40px] px-2 rounded border border-slate-300 text-sm bg-white"
              >
                <option value="staff">Staff</option>
                <option value="customer">Customer</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div>
              <label htmlFor="u-pass" className="block text-xs font-semibold mb-1">
                Password
              </label>
              <input
                id="u-pass"
                type="password"
                required
                minLength={6}
                value={newUserPass}
                onChange={(e) => setNewUserPass(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm"
              />
            </div>
            <button
              type="submit"
              className="min-h-[40px] px-4 rounded bg-[#C6FF00] text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
            >
              Add User
            </button>
          </form>

          {(() => {
            const usersExpanded = isListExpanded('admin-users');
            const usersPreview = sliceForPreview(filteredUsers, usersExpanded, 6);
            return (
              <div className="bg-white border border-[#DDE4EE] rounded-lg p-5">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="text-xs uppercase text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-2 pr-3">Name</th>
                        <th className="py-2 pr-3">Email</th>
                        <th className="py-2 pr-3">Phone</th>
                        <th className="py-2 pr-3">Role</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {usersPreview.visible.map((u) => (
                        <tr key={u.id}>
                          <td className="py-2.5 pr-3 font-medium text-[#0B1F3A]">{u.full_name}</td>
                          <td className="py-2.5 pr-3 font-mono-num text-xs">{u.email}</td>
                          <td className="py-2.5 pr-3 font-mono-num text-xs">{u.phone}</td>
                          <td className="py-2.5 pr-3 uppercase text-xs font-semibold">{u.role}</td>
                          <td className="py-2.5 pr-3 text-xs font-semibold">
                            <span className={u.is_active === 1 ? 'text-emerald-700' : 'text-[#EF4444]'}>
                              {u.is_active === 1 ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td className="py-2.5 text-right">
                            {u.id !== user.id && (
                              <button
                                type="button"
                                onClick={() => handleToggleUserActive(u)}
                                className="px-3 py-1 rounded border border-slate-300 hover:border-[#0B1F3A] text-xs font-semibold cursor-pointer"
                              >
                                {u.is_active === 1 ? 'Deactivate' : 'Activate'}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ViewAllFooter
                  total={usersPreview.total}
                  visibleCount={usersPreview.visible.length}
                  limit={6}
                  expanded={usersExpanded}
                  onToggle={() => toggleListExpanded('admin-users')}
                  itemLabel="accounts"
                />
              </div>
            );
          })()}
        </div>
      )}

      {/* COURTS & PRICING */}
      {subPath === '/admin/courts' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateCourt}
            className="bg-white border border-[#DDE4EE] rounded-lg p-5 grid sm:grid-cols-4 gap-4 items-end"
          >
            <div>
              <label htmlFor="c-name" className="block text-xs font-semibold mb-1">
                Court Name
              </label>
              <input
                id="c-name"
                type="text"
                required
                value={newCourtName}
                onChange={(e) => setNewCourtName(e.target.value)}
                placeholder="e.g. Badminton Court C"
                className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="c-sport" className="block text-xs font-semibold mb-1">
                Sport
              </label>
              <select
                id="c-sport"
                value={newCourtSport}
                onChange={(e) => setNewCourtSport(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm bg-white"
              >
                <option value="badminton">Badminton</option>
                <option value="futsal">Futsal</option>
                <option value="tennis">Tennis</option>
                <option value="padel">Padel</option>
              </select>
            </div>
            <div>
              <label htmlFor="c-price" className="block text-xs font-semibold mb-1">
                Hourly Price (MMK)
              </label>
              <input
                id="c-price"
                type="number"
                required
                min={0}
                step={500}
                value={newCourtPrice}
                onChange={(e) => setNewCourtPrice(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num"
              />
            </div>
            <button
              type="submit"
              className="min-h-[40px] px-4 rounded bg-[#C6FF00] text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
            >
              Add Court
            </button>
          </form>

          {(() => {
            const courtsExpanded = isListExpanded('admin-courts');
            const courtsPreview = sliceForPreview(filteredCourts, courtsExpanded, 6);
            return (
              <div className="bg-white border border-[#DDE4EE] rounded-lg p-5">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="text-xs uppercase text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-2 pr-3">Court</th>
                        <th className="py-2 pr-3">Sport</th>
                        <th className="py-2 pr-3">Hours</th>
                        <th className="py-2 pr-3">Hourly Price (MMK)</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 pr-3">Managed By</th>
                        <th className="py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {courtsPreview.visible.map((c) => (
                        <tr key={c.id}>
                          <td className="py-2.5 pr-3 font-semibold text-[#0B1F3A]">{c.name}</td>
                          <td className="py-2.5 pr-3">{sportLabel(c.sport_type)}</td>
                          <td className="py-2.5 pr-3 font-mono-num text-xs">
                            {c.open_time}–{c.close_time}
                          </td>
                          <td className="py-2.5 pr-3">
                            <input
                              type="number"
                              aria-label={`Hourly price for ${c.name}`}
                              value={priceEdits[c.id] ?? String(c.hourly_price)}
                              onChange={(e) =>
                                setPriceEdits((prev) => ({ ...prev, [c.id]: e.target.value }))
                              }
                              className="w-28 px-2 py-1 rounded border border-slate-300 font-mono-num text-xs"
                            />
                          </td>
                          <td className="py-2.5 pr-3 text-xs font-semibold uppercase">
                            <span
                              className={
                                c.status === 'active'
                                  ? 'text-emerald-700'
                                  : c.status === 'closed'
                                    ? 'text-slate-700'
                                    : 'text-[#D94E0F]'
                              }
                            >
                              {c.status === 'active' ? 'Open' : c.status}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-xs text-slate-600">
                            <div className="font-medium text-[#0B1F3A]">
                              {c.updated_by_name || 'Complex Reception'}
                            </div>
                            {c.status_updated_at && (
                              <div className="font-mono-num text-[10px] text-slate-400">
                                {c.status_updated_at.slice(0, 16)}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleUpdateCourt(c)}
                              className="px-2.5 py-1 rounded bg-[#0B1F3A] text-[#C6FF00] text-xs font-semibold cursor-pointer"
                            >
                              Save Price
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUpdateCourt(c, 'active')}
                              className={`px-2 py-1 rounded border text-xs font-semibold cursor-pointer ${
                                c.status === 'active'
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'border-emerald-300 text-emerald-800 hover:bg-emerald-50'
                              }`}
                            >
                              Open
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUpdateCourt(c, 'maintenance')}
                              className={`px-2 py-1 rounded border text-xs font-semibold cursor-pointer ${
                                c.status === 'maintenance'
                                  ? 'bg-[#D94E0F] text-white border-[#D94E0F]'
                                  : 'border-amber-300 text-[#9A3412] hover:bg-amber-50'
                              }`}
                            >
                              Maintain
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUpdateCourt(c, 'closed')}
                              className={`px-2 py-1 rounded border text-xs font-semibold cursor-pointer ${
                                c.status === 'closed'
                                  ? 'bg-slate-800 text-white border-slate-800'
                                  : 'border-slate-300 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              Close
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ViewAllFooter
                  total={courtsPreview.total}
                  visibleCount={courtsPreview.visible.length}
                  limit={6}
                  expanded={courtsExpanded}
                  onToggle={() => toggleListExpanded('admin-courts')}
                  itemLabel="courts"
                />
              </div>
            );
          })()}
        </div>
      )}

      {/* MEMBERSHIPS */}
      {subPath === '/admin/memberships' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreatePlan}
            className="bg-white border border-[#DDE4EE] rounded-lg p-5 grid sm:grid-cols-5 gap-3 items-end"
          >
            <div>
              <label htmlFor="p-name" className="block text-xs font-semibold mb-1">
                Plan Name
              </label>
              <input
                id="p-name"
                type="text"
                required
                value={newPlanName}
                onChange={(e) => setNewPlanName(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="p-days" className="block text-xs font-semibold mb-1">
                Duration (Days)
              </label>
              <input
                id="p-days"
                type="number"
                required
                min={1}
                value={newPlanDays}
                onChange={(e) => setNewPlanDays(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="p-price" className="block text-xs font-semibold mb-1">
                Price (MMK)
              </label>
              <input
                id="p-price"
                type="number"
                required
                min={0}
                value={newPlanPrice}
                onChange={(e) => setNewPlanPrice(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num"
              />
            </div>
            <div>
              <label htmlFor="p-disc" className="block text-xs font-semibold mb-1">
                Discount %
              </label>
              <input
                id="p-disc"
                type="number"
                required
                min={0}
                max={100}
                value={newPlanDisc}
                onChange={(e) => setNewPlanDisc(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num"
              />
            </div>
            <button
              type="submit"
              className="min-h-[40px] px-4 rounded bg-[#C6FF00] text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
            >
              Create Plan
            </button>
          </form>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3">
              <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                Membership Plans
              </h2>
              {(() => {
                const plansExpanded = isListExpanded('admin-plans');
                const plansPreview = sliceForPreview(plans, plansExpanded, 5);
                return (
                  <>
                    <div className="divide-y divide-slate-100">
                      {plansPreview.visible.map((p) => (
                        <div key={p.id} className="py-3 flex items-center justify-between text-sm">
                          <div>
                            <div className="font-semibold text-[#0B1F3A]">{p.name}</div>
                            <div className="text-xs text-slate-500">
                              {p.duration_days} days · {p.discount_pct}% court discount
                            </div>
                          </div>
                          <div className="font-mono-num font-bold text-[#0B1F3A]">
                            {formatMMK(p.price)}
                          </div>
                        </div>
                      ))}
                    </div>
                    <ViewAllFooter
                      total={plansPreview.total}
                      visibleCount={plansPreview.visible.length}
                      limit={5}
                      expanded={plansExpanded}
                      onToggle={() => toggleListExpanded('admin-plans')}
                      itemLabel="plans"
                    />
                  </>
                );
              })()}
            </div>

            <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3">
              <h2 className="font-display text-2xl font-bold uppercase text-[#FF6B1A]">
                Expiring in Next 14 Days ({expiring.length})
              </h2>
              {expiring.length === 0 ? (
                <p className="text-sm text-slate-500">No memberships expiring in the next 14 days.</p>
              ) : (() => {
                const expExpanded = isListExpanded('admin-expiring');
                const expPreview = sliceForPreview(expiring, expExpanded, 5);
                return (
                  <>
                    <div className="divide-y divide-slate-100">
                      {expPreview.visible.map((m) => (
                        <div key={m.id} className="py-2.5 flex items-center justify-between text-xs">
                          <div>
                            <div className="font-semibold text-[#0B1F3A]">{m.customer_name}</div>
                            <div className="text-slate-500">
                              {m.plan_name} · {m.customer_phone}
                            </div>
                          </div>
                          <span className="font-mono-num font-bold text-[#FF6B1A]">
                            {m.expiry_date}
                          </span>
                        </div>
                      ))}
                    </div>
                    <ViewAllFooter
                      total={expPreview.total}
                      visibleCount={expPreview.visible.length}
                      limit={5}
                      expanded={expExpanded}
                      onToggle={() => toggleListExpanded('admin-expiring')}
                      itemLabel="memberships"
                    />
                  </>
                );
              })()}
            </div>
          </div>

          <div className="bg-white border border-[#DDE4EE] rounded-lg p-5">
            <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A] mb-3">
              All Assigned Memberships
            </h2>
            {(() => {
              const memExpanded = isListExpanded('admin-memberships');
              const memPreview = sliceForPreview(memberships, memExpanded, 6);
              return (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="text-xs uppercase text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-2 pr-3">Customer</th>
                          <th className="py-2 pr-3">Plan</th>
                          <th className="py-2 pr-3">Discount</th>
                          <th className="py-2 pr-3">Start</th>
                          <th className="py-2 pr-3">Expiry</th>
                          <th className="py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {memPreview.visible.map((m) => (
                          <tr key={m.id}>
                            <td className="py-2.5 pr-3 font-medium text-[#0B1F3A]">{m.customer_name}</td>
                            <td className="py-2.5 pr-3">{m.plan_name}</td>
                            <td className="py-2.5 pr-3 font-mono-num">{m.discount_pct}%</td>
                            <td className="py-2.5 pr-3 font-mono-num text-xs">{m.start_date}</td>
                            <td className="py-2.5 pr-3 font-mono-num text-xs">{m.expiry_date}</td>
                            <td className="py-2.5 text-xs uppercase font-semibold">{m.status}</td>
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
                    onToggle={() => toggleListExpanded('admin-memberships')}
                    itemLabel="memberships"
                  />
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* EQUIPMENT INVENTORY, CATEGORIES, MAINTENANCE & RENTAL RECORDS */}
      {subPath === '/admin/equipment' && (
        <div className="space-y-6">
          {/* Inventory Monitoring KPIs */}
          {(() => {
            const activeItems = equipment.filter((e) => e.is_active === 1);
            const totalUnits = activeItems.reduce((acc, e) => acc + Number(e.total_qty || 0), 0);
            const availUnits = activeItems.reduce((acc, e) => acc + Number(e.available_qty || 0), 0);
            const requestedUnits = activeItems.reduce(
              (acc, e) => acc + Number(e.requested_qty ?? e.reserved_qty ?? 0),
              0
            );
            const issuedUnits = activeItems.reduce((acc, e) => acc + Number(e.issued_qty || 0), 0);
            const overdueUnits = activeItems.reduce((acc, e) => acc + Number(e.overdue_qty || 0), 0);
            const downUnits = equipment.reduce(
              (acc, e) =>
                acc +
                Number(e.damaged_qty || 0) +
                Number(e.maintenance_qty || 0) +
                Number(e.missing_qty || 0),
              0
            );
            return (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="bg-white border border-[#DDE4EE] rounded-lg p-3.5">
                  <div className="text-[11px] font-semibold uppercase text-slate-500">Total Stock</div>
                  <div className="font-mono-num text-2xl font-bold text-[#0B1F3A] mt-0.5">
                    {totalUnits}
                  </div>
                </div>
                <div className="bg-white border border-[#DDE4EE] rounded-lg p-3.5">
                  <div className="text-[11px] font-semibold uppercase text-emerald-700">
                    Available Now
                  </div>
                  <div className="font-mono-num text-2xl font-bold text-emerald-700 mt-0.5">
                    {availUnits}
                  </div>
                </div>
                <div className="bg-white border border-[#DDE4EE] rounded-lg p-3.5">
                  <div className="text-[11px] font-semibold uppercase text-amber-700">Requested</div>
                  <div className="font-mono-num text-2xl font-bold text-amber-700 mt-0.5">
                    {requestedUnits}
                  </div>
                </div>
                <div className="bg-white border border-[#DDE4EE] rounded-lg p-3.5">
                  <div className="text-[11px] font-semibold uppercase text-blue-700">Issued Out</div>
                  <div className="font-mono-num text-2xl font-bold text-blue-700 mt-0.5">
                    {issuedUnits}
                  </div>
                </div>
                <div className="bg-white border border-[#DDE4EE] rounded-lg p-3.5">
                  <div className="text-[11px] font-semibold uppercase text-[#EF4444]">Overdue</div>
                  <div className="font-mono-num text-2xl font-bold text-[#EF4444] mt-0.5">
                    {overdueUnits}
                  </div>
                </div>
                <div className="bg-white border border-[#DDE4EE] rounded-lg p-3.5">
                  <div className="text-[11px] font-semibold uppercase text-[#D94E0F]">
                    Dmg / Maint
                  </div>
                  <div className="font-mono-num text-2xl font-bold text-[#D94E0F] mt-0.5">
                    {downUnits}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Admin Equipment Loan Rules Card */}
          <form
            onSubmit={handleSaveEquipmentRules}
            data-testid="admin-equipment-rules-form"
            className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xl font-bold uppercase text-[#0B1F3A]">
                  Equipment Loan Rules &amp; Fee Policy
                </h2>
                <p className="text-xs text-slate-500">
                  Control complex-wide equipment loan pricing, maximum loan duration, and per-customer active item caps.
                </p>
              </div>
              {equipRules?.updated_at && (
                <span className="text-[11px] font-mono-num text-slate-500">
                  Last updated: {equipRules.updated_at.slice(0, 16)}
                </span>
              )}
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <div>
                <label htmlFor="rule-fee-mode" className="block text-xs font-semibold mb-1">
                  Loan Fee Mode
                </label>
                <select
                  id="rule-fee-mode"
                  value={ruleFeeMode}
                  onChange={(e) => setRuleFeeMode(e.target.value as EquipmentFeeMode)}
                  className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-xs font-semibold bg-white"
                >
                  <option value="per_hour">Hourly Item Rate</option>
                  <option value="per_item">Flat Fee Per Item</option>
                  <option value="free">Free (0 MMK)</option>
                </select>
              </div>

              <div>
                <label htmlFor="rule-fee-amount" className="block text-xs font-semibold mb-1">
                  Flat Item Fee (MMK)
                </label>
                <input
                  id="rule-fee-amount"
                  type="number"
                  min={0}
                  step={500}
                  disabled={ruleFeeMode !== 'per_item'}
                  value={ruleFeeAmount}
                  onChange={(e) => setRuleFeeAmount(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num disabled:bg-slate-100 disabled:text-slate-400"
                />
              </div>

              <div>
                <label htmlFor="rule-max-hours" className="block text-xs font-semibold mb-1">
                  Max Loan Time (Hours)
                </label>
                <input
                  id="rule-max-hours"
                  type="number"
                  min={1}
                  max={72}
                  required
                  value={ruleMaxHours}
                  onChange={(e) => setRuleMaxHours(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num"
                />
              </div>

              <div>
                <label htmlFor="rule-max-items" className="block text-xs font-semibold mb-1">
                  Max Items / Customer
                </label>
                <input
                  id="rule-max-items"
                  type="number"
                  min={1}
                  max={50}
                  required
                  value={ruleMaxItems}
                  onChange={(e) => setRuleMaxItems(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num"
                />
              </div>

              <button
                type="submit"
                disabled={savingRules}
                className="min-h-[40px] px-4 rounded bg-[#0B1F3A] hover:bg-[#132d52] disabled:opacity-60 text-[#C6FF00] text-xs font-bold uppercase cursor-pointer"
              >
                {savingRules ? 'Saving...' : 'Save Loan Rules'}
              </button>
            </div>
          </form>

          {/* Equipment Categories Manager */}
          <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-[#0B1F3A]" />
                <h2 className="font-display text-xl font-bold uppercase text-[#0B1F3A]">
                  Equipment Categories
                </h2>
              </div>
              <span className="text-xs text-slate-500">
                {categories.filter((c) => c.is_active === 1).length} active · {categories.length}{' '}
                total
              </span>
            </div>

            <form
              onSubmit={handleCreateCategory}
              className="grid sm:grid-cols-12 gap-3 items-end bg-[#F8FAFC] border border-slate-200 rounded-lg p-3.5"
            >
              <div className="sm:col-span-4">
                <label htmlFor="cat-name" className="block text-xs font-semibold mb-1">
                  New Category Name
                </label>
                <input
                  id="cat-name"
                  type="text"
                  required
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="e.g. Protective Gear"
                  className="w-full min-h-[38px] px-3 rounded border border-slate-300 text-sm bg-white"
                />
              </div>
              <div className="sm:col-span-6">
                <label htmlFor="cat-desc" className="block text-xs font-semibold mb-1">
                  Description
                </label>
                <input
                  id="cat-desc"
                  type="text"
                  value={newCatDesc}
                  onChange={(e) => setNewCatDesc(e.target.value)}
                  placeholder="Optional description shown in admin inventory"
                  className="w-full min-h-[38px] px-3 rounded border border-slate-300 text-sm bg-white"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="w-full min-h-[38px] px-3 rounded bg-[#0B1F3A] text-[#C6FF00] text-xs font-bold uppercase cursor-pointer"
                >
                  Add Category
                </button>
              </div>
            </form>

            {(() => {
              const catExpanded = isListExpanded('admin-categories');
              const catPreview = sliceForPreview(categories, catExpanded, 6);
              return (
                <>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {catPreview.visible.map((cat) => (
                      <div
                        key={cat.id}
                        className={`border rounded-lg p-3 flex flex-col justify-between gap-2 ${
                          cat.is_active === 1
                            ? 'border-slate-200 bg-white'
                            : 'border-slate-200 bg-slate-50 opacity-75'
                        }`}
                      >
                        {editingCatId === cat.id ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              aria-label={`Edit category name ${cat.name}`}
                              value={editCatName}
                              onChange={(e) => setEditCatName(e.target.value)}
                              className="w-full min-h-[34px] px-2.5 rounded border border-slate-300 text-xs font-semibold"
                            />
                            <input
                              type="text"
                              aria-label={`Edit category description ${cat.name}`}
                              value={editCatDesc}
                              onChange={(e) => setEditCatDesc(e.target.value)}
                              className="w-full min-h-[34px] px-2.5 rounded border border-slate-300 text-xs"
                            />
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleSaveCategory(cat.id)}
                                className="px-2.5 py-1 rounded bg-[#0B1F3A] text-[#C6FF00] text-[11px] font-bold cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingCatId(null)}
                                className="px-2.5 py-1 rounded border border-slate-300 text-[11px] font-semibold cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-[#0B1F3A] truncate">
                                  {cat.name}
                                </div>
                                {cat.description && (
                                  <div className="text-[11px] text-slate-500 line-clamp-1">
                                    {cat.description}
                                  </div>
                                )}
                              </div>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                                  cat.is_active === 1
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-slate-200 text-slate-600'
                                }`}
                              >
                                {cat.is_active === 1 ? 'Active' : 'Inactive'}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCatId(cat.id);
                                  setEditCatName(cat.name);
                                  setEditCatDesc(cat.description ?? '');
                                }}
                                className="px-2 py-1 rounded border border-slate-300 hover:border-[#0B1F3A] text-[11px] font-semibold cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleCategoryActive(cat)}
                                className="px-2 py-1 rounded border border-slate-300 hover:border-[#0B1F3A] text-[11px] font-semibold cursor-pointer"
                              >
                                {cat.is_active === 1 ? 'Deactivate' : 'Activate'}
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                  <ViewAllFooter
                    total={catPreview.total}
                    visibleCount={catPreview.visible.length}
                    limit={6}
                    expanded={catExpanded}
                    onToggle={() => toggleListExpanded('admin-categories')}
                    itemLabel="categories"
                  />
                </>
              );
            })()}
          </div>

          {/* Add New Equipment Form */}
          <form
            onSubmit={handleAddEquipment}
            className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3"
          >
            <h2 className="font-display text-xl font-bold uppercase text-[#0B1F3A]">
              Add New Equipment Item
            </h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-2 lg:col-span-3 min-w-0">
                <label htmlFor="ae-name" className="block text-xs font-semibold mb-1">
                  Equipment Name
                </label>
                <input
                  id="ae-name"
                  type="text"
                  required
                  value={newEqName}
                  onChange={(e) => setNewEqName(e.target.value)}
                  placeholder="e.g. Yonex Pro Racket"
                  className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm"
                />
              </div>
              <div className="lg:col-span-2 min-w-0">
                <label htmlFor="ae-cat" className="block text-xs font-semibold mb-1">
                  Category
                </label>
                <select
                  id="ae-cat"
                  value={newEqCatId}
                  onChange={(e) => setNewEqCatId(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded border border-slate-300 text-xs bg-white"
                >
                  {categories
                    .filter((c) => c.is_active === 1)
                    .map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="lg:col-span-2 min-w-0">
                <label htmlFor="ae-sport" className="block text-xs font-semibold mb-1">
                  Sport
                </label>
                <select
                  id="ae-sport"
                  value={newEqSport}
                  onChange={(e) => setNewEqSport(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded border border-slate-300 text-xs bg-white"
                >
                  <option value="badminton">Badminton</option>
                  <option value="futsal">Futsal</option>
                  <option value="tennis">Tennis</option>
                  <option value="padel">Padel</option>
                  <option value="general">General</option>
                </select>
              </div>
              <div className="lg:col-span-3 min-w-0">
                <label htmlFor="ae-img" className="block text-xs font-semibold mb-1">
                  Equipment Photo
                </label>
                <select
                  id="ae-img"
                  value={newEqImageUrl}
                  onChange={(e) => setNewEqImageUrl(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded border border-slate-300 text-xs bg-white"
                >
                  {EQUIPMENT_IMAGE_PRESETS.map((p) => (
                    <option key={p.url} value={p.url}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="lg:col-span-2 min-w-0">
                <label htmlFor="ae-cond" className="block text-xs font-semibold mb-1">
                  Condition
                </label>
                <select
                  id="ae-cond"
                  value={newEqCondition}
                  onChange={(e) => setNewEqCondition(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 rounded border border-slate-300 text-xs bg-white"
                >
                  <option value="excellent">Excellent</option>
                  <option value="good">Good</option>
                  <option value="fair">Fair</option>
                </select>
              </div>
              <div className="lg:col-span-2 min-w-0">
                <label htmlFor="ae-qty" className="block text-xs font-semibold mb-1">
                  Total Stock Qty
                </label>
                <input
                  id="ae-qty"
                  type="number"
                  min={1}
                  required
                  value={newEqQty}
                  onChange={(e) => setNewEqQty(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num"
                />
              </div>
              <div className="lg:col-span-2 min-w-0">
                <label htmlFor="ae-price" className="block text-xs font-semibold mb-1">
                  Rate/Hr (MMK)
                </label>
                <input
                  id="ae-price"
                  type="number"
                  min={0}
                  step={500}
                  required
                  value={newEqPrice}
                  onChange={(e) => setNewEqPrice(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-6 min-w-0">
                <label htmlFor="ae-notes" className="block text-xs font-semibold mb-1">
                  Specifications / Rental Notes
                </label>
                <input
                  id="ae-notes"
                  type="text"
                  value={newEqNotes}
                  onChange={(e) => setNewEqNotes(e.target.value)}
                  placeholder="Grip size, included shuttlecocks, sizing, etc."
                  className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm"
                />
              </div>
              <div className="lg:col-span-2">
                <button
                  type="submit"
                  className="w-full min-h-[40px] px-4 rounded bg-[#C6FF00] hover:bg-[#d8ff4d] text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
                >
                  Add Item
                </button>
              </div>
            </div>
          </form>

          {/* Edit Equipment Modal */}
          {editingEq && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="edit-eq-title"
              className="fixed inset-0 z-50 bg-[#0B1F3A]/55 flex items-center justify-center p-4"
            >
              <form
                onSubmit={handleSaveEditEquipment}
                className="bg-white border border-[#DDE4EE] rounded-xl max-w-xl w-full p-6 space-y-4 shadow-xl"
              >
                <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                  <h3 id="edit-eq-title" className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                    Edit Equipment · {editingEq.name}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setEditingEq(null)}
                    className="px-2.5 py-1 rounded border border-slate-300 text-xs font-semibold cursor-pointer"
                  >
                    Close
                  </button>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="ee-name" className="block text-xs font-semibold mb-1">
                      Equipment Name
                    </label>
                    <input
                      id="ee-name"
                      type="text"
                      required
                      value={editEqName}
                      onChange={(e) => setEditEqName(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="ee-cat" className="block text-xs font-semibold mb-1">
                      Category
                    </label>
                    <select
                      id="ee-cat"
                      value={editEqCatId}
                      onChange={(e) => setEditEqCatId(e.target.value)}
                      className="w-full min-h-[40px] px-2.5 rounded border border-slate-300 text-sm bg-white"
                    >
                      {categories.map((c) => (
                        <option key={c.id} value={String(c.id)}>
                          {c.name} {c.is_active === 0 ? '(Inactive)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ee-sport" className="block text-xs font-semibold mb-1">
                      Sport
                    </label>
                    <select
                      id="ee-sport"
                      value={editEqSport}
                      onChange={(e) => setEditEqSport(e.target.value)}
                      className="w-full min-h-[40px] px-2.5 rounded border border-slate-300 text-sm bg-white"
                    >
                      <option value="badminton">Badminton</option>
                      <option value="futsal">Futsal</option>
                      <option value="tennis">Tennis</option>
                      <option value="padel">Padel</option>
                      <option value="general">General</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ee-qty" className="block text-xs font-semibold mb-1">
                      Total Stock Quantity
                    </label>
                    <input
                      id="ee-qty"
                      type="number"
                      min={
                        editingEq.damaged_qty + editingEq.maintenance_qty + editingEq.missing_qty
                      }
                      required
                      value={editEqQty}
                      onChange={(e) => setEditEqQty(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label htmlFor="ee-price" className="block text-xs font-semibold mb-1">
                      Hourly Rate (MMK)
                    </label>
                    <input
                      id="ee-price"
                      type="number"
                      min={0}
                      step={500}
                      required
                      value={editEqPrice}
                      onChange={(e) => setEditEqPrice(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label htmlFor="ee-cond" className="block text-xs font-semibold mb-1">
                      Condition
                    </label>
                    <select
                      id="ee-cond"
                      value={editEqCondition}
                      onChange={(e) => setEditEqCondition(e.target.value)}
                      className="w-full min-h-[40px] px-2.5 rounded border border-slate-300 text-sm bg-white"
                    >
                      <option value="excellent">Excellent</option>
                      <option value="good">Good</option>
                      <option value="fair">Fair</option>
                      <option value="damaged">Damaged</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ee-img" className="block text-xs font-semibold mb-1">
                      Photo Preset
                    </label>
                    <select
                      id="ee-img"
                      value={editEqImageUrl}
                      onChange={(e) => setEditEqImageUrl(e.target.value)}
                      className="w-full min-h-[40px] px-2.5 rounded border border-slate-300 text-sm bg-white"
                    >
                      {EQUIPMENT_IMAGE_PRESETS.map((p) => (
                        <option key={p.url} value={p.url}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="ee-notes" className="block text-xs font-semibold mb-1">
                      Specifications / Notes
                    </label>
                    <input
                      id="ee-notes"
                      type="text"
                      value={editEqNotes}
                      onChange={(e) => setEditEqNotes(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingEq(null)}
                    className="px-4 py-2 min-h-[38px] rounded border border-slate-300 text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 min-h-[38px] rounded bg-[#0B1F3A] text-[#C6FF00] text-xs font-bold uppercase cursor-pointer"
                  >
                    Save Changes
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Inventory & Live Stock Breakdown Table */}
          {(() => {
            const equipExpanded = isListExpanded('admin-equipment');
            const equipPreview = sliceForPreview(filteredEquipment, equipExpanded, 6);
            return (
          <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                Equipment Stock Breakdown
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {filteredEquipment.length} items total
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs uppercase text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 pr-3">Equipment</th>
                    <th className="py-2 pr-3">Category / Sport</th>
                    <th className="py-2 pr-3 text-right">Rate / Hr</th>
                    <th className="py-2 pr-3 text-right">Avail</th>
                    <th className="py-2 pr-3 text-right">Req / Iss / Ovd</th>
                    <th className="py-2 pr-3 text-right">Dmg / Maint / Miss</th>
                    <th className="py-2 pr-3 text-right">Total</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {equipPreview.visible.map((eq) => {
                    const down =
                      Number(eq.damaged_qty || 0) +
                      Number(eq.maintenance_qty || 0) +
                      Number(eq.missing_qty || 0);
                    return (
                      <tr
                        key={eq.id}
                        className={eq.is_active === 0 ? 'bg-slate-50/80 opacity-75' : ''}
                      >
                        <td className="py-2.5 pr-3 font-medium text-[#0B1F3A]">
                          <div className="flex items-center gap-3">
                            <img
                              src={resolveEquipmentImageUrl(eq)}
                              alt={eq.name}
                              referrerPolicy="no-referrer"
                              className="w-12 h-9 object-cover rounded border border-slate-200 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-[#0B1F3A]">{eq.name}</div>
                              {eq.notes && (
                                <div className="text-[11px] text-slate-500 truncate max-w-[220px]">
                                  {eq.notes}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-xs text-slate-600">
                          <div>{eq.category}</div>
                          <div className="text-[11px] text-slate-400">
                            {sportLabel(eq.sport_type)} · {eq.item_condition}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono-num font-semibold text-[#0B1F3A] whitespace-nowrap">
                          {formatMMK(eq.hourly_price)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono-num font-bold text-emerald-700">
                          {eq.available_qty}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono-num text-xs text-slate-700 whitespace-nowrap">
                          {eq.requested_qty ?? eq.reserved_qty ?? 0} / {eq.issued_qty ?? 0} /{' '}
                          <span className={(eq.overdue_qty ?? 0) > 0 ? 'text-[#EF4444] font-bold' : ''}>
                            {eq.overdue_qty ?? 0}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono-num text-xs whitespace-nowrap">
                          <span className={down > 0 ? 'text-[#D94E0F] font-bold' : 'text-slate-400'}>
                            {eq.damaged_qty} / {eq.maintenance_qty} / {eq.missing_qty}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono-num font-semibold text-[#0B1F3A]">
                          {eq.total_qty}
                        </td>
                        <td className="py-2.5 pr-3 text-xs font-bold uppercase">
                          <span
                            className={
                              eq.is_active === 1 ? 'text-emerald-700' : 'text-slate-500'
                            }
                          >
                            {eq.is_active === 1 ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                          <button
                            type="button"
                            onClick={() => openEditEquipment(eq)}
                            aria-label={`Edit ${eq.name}`}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 hover:border-[#0B1F3A] text-xs font-semibold cursor-pointer"
                          >
                            <Edit2 className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openStockFixModal(eq, 'stock_count')}
                            className="px-2 py-1 rounded border border-[#0B1F3A] text-[#0B1F3A] hover:bg-slate-100 text-xs font-semibold cursor-pointer"
                          >
                            Stock Fix
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleEquipmentActive(eq)}
                            className={`px-2 py-1 rounded border text-xs font-semibold cursor-pointer ${
                              eq.is_active === 1
                                ? 'border-amber-300 text-amber-800 hover:bg-amber-50'
                                : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                            }`}
                          >
                            {eq.is_active === 1 ? 'Retire' : 'Activate'}
                          </button>
                          {confirmDeleteEqId === eq.id ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleDeleteOrRetireEquipment(eq)}
                                className="px-2 py-1 rounded bg-[#EF4444] text-white text-xs font-bold cursor-pointer"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteEqId(null)}
                                className="px-1.5 py-1 rounded border border-slate-300 text-xs cursor-pointer"
                              >
                                ✕
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteEqId(eq.id)}
                              className="px-2 py-1 rounded border border-red-200 text-[#EF4444] hover:bg-red-50 text-xs font-semibold cursor-pointer"
                            >
                              Delete
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ViewAllFooter
              total={equipPreview.total}
              visibleCount={equipPreview.visible.length}
              limit={6}
              expanded={equipExpanded}
              onToggle={() => toggleListExpanded('admin-equipment')}
              itemLabel="equipment items"
            />
          </div>
            );
          })()}

          {/* Physical Stock Count Fix & Write-Off Modal */}
          {stockFixEq && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="stock-fix-title"
              className="fixed inset-0 z-50 bg-[#0B1F3A]/55 flex items-center justify-center p-4"
            >
              <form
                onSubmit={handleSubmitStockFix}
                className="bg-white border border-[#DDE4EE] rounded-xl max-w-lg w-full p-6 space-y-4 shadow-xl"
              >
                <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                  <h3 id="stock-fix-title" className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                    Stock Count &amp; Write-Off · {stockFixEq.name}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setStockFixEq(null)}
                    className="px-2.5 py-1 rounded border border-slate-300 text-xs font-semibold cursor-pointer"
                  >
                    Close
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-2 text-center bg-[#FAFBFD] border border-[#DDE4EE] rounded-lg p-3 text-xs">
                  <div>
                    <div className="text-slate-500">Total</div>
                    <div className="font-mono-num font-bold text-[#0B1F3A]">{stockFixEq.total_qty}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Available</div>
                    <div className="font-mono-num font-bold text-emerald-700">{stockFixEq.available_qty}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Damaged</div>
                    <div className="font-mono-num font-bold text-[#D94E0F]">{stockFixEq.damaged_qty}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Lost/Miss</div>
                    <div className="font-mono-num font-bold text-[#EF4444]">{stockFixEq.missing_qty}</div>
                  </div>
                </div>

                <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setStockFixAction('stock_count')}
                    className={`flex-1 py-1.5 rounded text-xs font-bold cursor-pointer ${
                      stockFixAction === 'stock_count'
                        ? 'bg-[#0B1F3A] text-[#C6FF00]'
                        : 'text-slate-600'
                    }`}
                  >
                    Physical Stock Count Fix
                  </button>
                  <button
                    type="button"
                    onClick={() => setStockFixAction('write_off')}
                    className={`flex-1 py-1.5 rounded text-xs font-bold cursor-pointer ${
                      stockFixAction === 'write_off'
                        ? 'bg-[#EF4444] text-white'
                        : 'text-slate-600'
                    }`}
                  >
                    Write Off Lost / Broken
                  </button>
                </div>

                {stockFixAction === 'stock_count' ? (
                  <div>
                    <label htmlFor="sf-total-qty" className="block text-xs font-semibold mb-1">
                      Verified Physical Total Stock Count
                    </label>
                    <input
                      id="sf-total-qty"
                      type="number"
                      min={0}
                      required
                      value={stockFixTotalQty}
                      onChange={(e) => setStockFixTotalQty(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="sf-dmg-off" className="block text-xs font-semibold mb-1">
                        Damaged Units to Write Off (max {stockFixEq.damaged_qty})
                      </label>
                      <input
                        id="sf-dmg-off"
                        type="number"
                        min={0}
                        max={stockFixEq.damaged_qty}
                        value={stockFixDamagedWriteOff}
                        onChange={(e) => setStockFixDamagedWriteOff(e.target.value)}
                        className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num"
                      />
                    </div>
                    <div>
                      <label htmlFor="sf-miss-off" className="block text-xs font-semibold mb-1">
                        Lost Units to Write Off (max {stockFixEq.missing_qty})
                      </label>
                      <input
                        id="sf-miss-off"
                        type="number"
                        min={0}
                        max={stockFixEq.missing_qty}
                        value={stockFixMissingWriteOff}
                        onChange={(e) => setStockFixMissingWriteOff(e.target.value)}
                        className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm font-mono-num"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="sf-reason" className="block text-xs font-semibold mb-1">
                    Audit Log Reason
                  </label>
                  <input
                    id="sf-reason"
                    type="text"
                    required
                    value={stockFixReason}
                    onChange={(e) => setStockFixReason(e.target.value)}
                    placeholder={
                      stockFixAction === 'write_off'
                        ? 'e.g. Monthly stocktake write-off for unreturned/broken gear'
                        : 'e.g. Monthly shelf stocktake count correction'
                    }
                    className="w-full min-h-[40px] px-3 rounded border border-slate-300 text-sm"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setStockFixEq(null)}
                    className="px-4 py-2 rounded border border-slate-300 text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingStockFix}
                    className={`px-5 py-2 rounded text-xs font-bold uppercase cursor-pointer ${
                      stockFixAction === 'write_off'
                        ? 'bg-[#EF4444] text-white'
                        : 'bg-[#0B1F3A] text-[#C6FF00]'
                    }`}
                  >
                    {savingStockFix
                      ? 'Saving...'
                      : stockFixAction === 'write_off'
                        ? 'Confirm Write-Off'
                        : 'Apply Stock Count'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Maintenance & Damage Queue */}
          <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-[#D94E0F]" />
                <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                  Damage &amp; Maintenance Tickets
                </h2>
              </div>
              <span className="text-xs font-semibold text-[#D94E0F]">
                {openMaintenanceCount} open / in progress
              </span>
            </div>
            {maintenanceQueue.length === 0 ? (
              <p className="text-sm text-slate-500 py-3">
                No damaged, missing, or maintenance tickets recorded.
              </p>
            ) : (() => {
              const maintExpanded = isListExpanded('admin-maintenance');
              const maintPreview = sliceForPreview(maintenanceQueue, maintExpanded, 5);
              return (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="text-xs uppercase text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-2 pr-3">Ticket</th>
                          <th className="py-2 pr-3">Equipment</th>
                          <th className="py-2 pr-3">Issue</th>
                          <th className="py-2 pr-3 text-right">Qty</th>
                          <th className="py-2 pr-3">Reported</th>
                          <th className="py-2 pr-3">Notes</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {maintPreview.visible.map((m) => (
                          <tr key={m.id}>
                            <td className="py-2.5 pr-3 font-mono-num text-xs font-bold">#M{m.id}</td>
                            <td className="py-2.5 pr-3 font-semibold text-[#0B1F3A]">
                              {m.equipment_name}
                            </td>
                            <td className="py-2.5 pr-3 text-xs uppercase font-bold text-[#D94E0F]">
                              {m.issue_type}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono-num font-bold">{m.qty}</td>
                            <td className="py-2.5 pr-3 text-xs text-slate-500">
                              <div>{m.reported_by_name ?? 'System'}</div>
                              <div className="font-mono-num text-[11px]">{m.reported_at.slice(0, 16)}</div>
                            </td>
                            <td className="py-2.5 pr-3 text-xs text-slate-600 max-w-[240px]">{m.notes}</td>
                            <td className="py-2.5 pr-3 text-xs font-bold uppercase">
                              <span
                                className={
                                  m.status === 'resolved'
                                    ? 'text-emerald-700'
                                    : m.status === 'in_progress'
                                      ? 'text-blue-700'
                                      : 'text-[#D94E0F]'
                                }
                              >
                                {m.status.replace('_', ' ')}
                              </span>
                            </td>
                            <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                              {m.status !== 'resolved' ? (
                                <>
                                  {m.status === 'open' && (
                                    <button
                                      type="button"
                                      onClick={() => handleUpdateMaintenance(m.id, 'in_progress')}
                                      className="px-2.5 py-1 rounded border border-blue-300 text-blue-700 text-xs font-semibold cursor-pointer hover:bg-blue-50"
                                    >
                                      In Progress
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateMaintenance(m.id, 'resolved', false)}
                                    className="px-2.5 py-1 rounded bg-emerald-600 text-white text-xs font-semibold cursor-pointer hover:bg-emerald-700"
                                  >
                                    Restore Stock
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateMaintenance(m.id, 'resolved', true)}
                                    className="px-2.5 py-1 rounded border border-[#EF4444] text-[#EF4444] text-xs font-semibold cursor-pointer hover:bg-red-50"
                                  >
                                    Write Off
                                  </button>
                                </>
                              ) : (
                                <span className="text-xs text-slate-400">
                                  {m.resolved_by_name ?? 'Resolved'}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <ViewAllFooter
                    total={maintPreview.total}
                    visibleCount={maintPreview.visible.length}
                    limit={5}
                    expanded={maintExpanded}
                    onToggle={() => toggleListExpanded('admin-maintenance')}
                    itemLabel="maintenance tickets"
                  />
                </>
              );
            })()}
          </div>

          {/* Historical Equipment Rental Records */}
          <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                  Equipment Rental Records
                </h2>
                <p className="text-xs text-slate-500">
                  Preserves historical per-hour pricing recorded at booking/issue time.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    'all',
                    'Requested',
                    'Issued',
                    'Partially Returned',
                    'Returned',
                    'Overdue',
                    'Lost',
                    'Cancelled',
                  ] as const
                ).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setRentalStatusFilter(st)}
                    className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer ${
                      rentalStatusFilter === st
                        ? 'bg-[#0B1F3A] text-[#C6FF00]'
                        : 'bg-slate-100 text-slate-600 hover:text-[#0B1F3A]'
                    }`}
                  >
                    {st === 'all' ? 'All' : st}
                  </button>
                ))}
              </div>
            </div>

            {(() => {
              const filteredRentals = rentals.filter((r) => {
                if (rentalStatusFilter !== 'all' && r.status !== rentalStatusFilter) return false;
                if (!q) return true;
                return (
                  `#r${r.id}`.includes(q) ||
                  r.customer_name.toLowerCase().includes(q) ||
                  (r.customer_phone ?? '').toLowerCase().includes(q) ||
                  (r.booking_court_name ?? '').toLowerCase().includes(q) ||
                  r.items.some((it) => (it.equipment_name ?? '').toLowerCase().includes(q))
                );
              });
              if (filteredRentals.length === 0) {
                return <p className="text-sm text-slate-500 py-3">No rental records match this filter.</p>;
              }
              const rentalsExpanded = isListExpanded('admin-rentals');
              const rentalsPreview = sliceForPreview(filteredRentals, rentalsExpanded, 6);
              return (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="text-xs uppercase text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-2 pr-3">Rental</th>
                          <th className="py-2 pr-3">Customer</th>
                          <th className="py-2 pr-3">Facility Booking</th>
                          <th className="py-2 pr-3">Window</th>
                          <th className="py-2 pr-3">Items (Historical Price)</th>
                          <th className="py-2 pr-3 text-right">Total</th>
                          <th className="py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {rentalsPreview.visible.map((r) => (
                          <tr key={r.id}>
                            <td className="py-2.5 pr-3 font-mono-num text-xs font-bold text-[#0B1F3A]">
                              #R{r.id}
                            </td>
                            <td className="py-2.5 pr-3">
                              <div className="font-semibold text-[#0B1F3A]">{r.customer_name}</div>
                              <div className="text-[11px] font-mono-num text-slate-500">
                                {r.customer_phone}
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 text-xs">
                              {r.booking_id ? (
                                <span className="font-mono-num font-semibold text-[#0B1F3A]">
                                  #B{r.booking_id} · {r.booking_court_name ?? 'Court'}
                                </span>
                              ) : (
                                <span className="text-slate-400">Standalone</span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3 font-mono-num text-xs whitespace-nowrap">
                              <div>{r.start_time.slice(0, 16)}</div>
                              <div className="text-slate-400">
                                to {r.end_time.slice(11, 16)} ({r.hours}h)
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 text-xs space-y-0.5">
                              {r.items.map((it) => (
                                <div key={it.id} className="text-slate-700">
                                  <span className="font-mono-num font-semibold">{it.qty}x</span>{' '}
                                  {it.equipment_name}{' '}
                                  <span className="font-mono-num text-slate-500">
                                    @ {formatMMK(it.unit_price)}/hr
                                  </span>
                                  {(it.returned_qty > 0 || it.damaged_qty > 0 || it.missing_qty > 0) && (
                                    <span className="ml-1 text-[10px] font-mono-num text-slate-500">
                                      (ret {it.returned_qty}, dmg {it.damaged_qty}, miss {it.missing_qty})
                                    </span>
                                  )}
                                </div>
                              ))}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono-num font-bold text-[#0B1F3A] whitespace-nowrap">
                              <div>{formatMMK(r.total_price)}</div>
                              <div className="text-[10px] uppercase font-semibold text-slate-500">
                                {r.payment_status}
                              </div>
                            </td>
                            <td className="py-2.5">
                              <span className={rentalStatusClass(r.status)}>{r.status}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <ViewAllFooter
                    total={rentalsPreview.total}
                    visibleCount={rentalsPreview.visible.length}
                    limit={6}
                    expanded={rentalsExpanded}
                    onToggle={() => toggleListExpanded('admin-rentals')}
                    itemLabel="rental records"
                  />
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* CLASSES */}
      {subPath === '/admin/classes' && (() => {
        const classesExpanded = isListExpanded('admin-classes');
        const classesPreview = sliceForPreview(filteredClasses, classesExpanded, 6);
        return (
        <div className="bg-white border border-[#DDE4EE] rounded-lg p-5">
          <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A] mb-3">
            All Scheduled Classes
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2 pr-3">Class</th>
                  <th className="py-2 pr-3">Coach</th>
                  <th className="py-2 pr-3">Court</th>
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3 text-right">Places</th>
                  <th className="py-2 pr-3 text-right">Price</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {classesPreview.visible.map((cls) => (
                  <tr key={cls.id}>
                    <td className="py-2.5 pr-3 font-semibold text-[#0B1F3A]">{cls.title}</td>
                    <td className="py-2.5 pr-3 text-xs">{cls.coach_name}</td>
                    <td className="py-2.5 pr-3 text-xs">{cls.court_name}</td>
                    <td className="py-2.5 pr-3 font-mono-num text-xs">
                      {cls.start_time.slice(0, 16)}–{cls.end_time.slice(11, 16)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-num text-xs">
                      {cls.enrolled_count}/{cls.max_places}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-num">
                      {formatMMK(cls.price)}
                    </td>
                    <td className="py-2.5 text-right">
                      {cls.status === 'scheduled' ? (
                        <button
                          type="button"
                          onClick={() => handleCancelClass(cls.id)}
                          className="px-2.5 py-1 rounded border border-[#EF4444] text-[#EF4444] text-xs font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                      ) : (
                        <span className="text-xs uppercase text-slate-400">{cls.status}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ViewAllFooter
            total={classesPreview.total}
            visibleCount={classesPreview.visible.length}
            limit={6}
            expanded={classesExpanded}
            onToggle={() => toggleListExpanded('admin-classes')}
            itemLabel="classes"
          />
        </div>
        );
      })()}

      {/* REPORTS & CSV EXPORT */}
      {subPath === '/admin/reports' && report && (
        <div className="space-y-5">
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#06182C] via-[#0A382E] to-[#136932] text-white p-5 space-y-4">
            <ComplexEmeraldBackdrop />
            <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-xs font-bold tracking-wide text-[#C6FF00]">
                  SportSphere Yangon · Historical Reports &amp; Exports
                </div>
                <h1 className="font-display text-3xl font-extrabold uppercase text-white mt-0.5">
                  Reports · {report.label}
                </h1>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('/admin')}
                  className="px-3 py-2 min-h-[36px] rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white text-xs font-semibold cursor-pointer"
                >
                  ← Overview
                </button>
                <a
                  href={`/api/reports/export.csv?period=${reportPeriod}&date=${reportDate}`}
                  className="px-3.5 py-2 min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-[#C6FF00] hover:bg-[#d7ff4d] text-[#0B1F3A] text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Bookings CSV</span>
                </a>
                {equipReport && (
                  <a
                    href={`/api/reports/equipment/export.csv?period=${reportPeriod}&date=${reportDate}`}
                    className="px-3.5 py-2 min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white text-xs font-bold"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Equipment CSV</span>
                  </a>
                )}
              </div>
            </div>

            <div className="relative z-10">
              <AdminDateRangeSelector
                period={reportPeriod}
                onPeriodChange={setReportPeriod}
                refDate={reportDate}
                onRefDateChange={setReportDate}
                todayDate={todayStr}
                theme="dark"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white border border-[#DDE4EE] rounded-lg p-4 flex flex-col justify-between gap-1.5">
              <div className="text-xs text-slate-500">Total Bookings</div>
              <div className="font-mono-num text-2xl font-bold text-[#0B1F3A]">
                {report.kpis.totalBookings}
              </div>
              <KpiTrendLine
                current={report.kpis.totalBookings}
                previous={report.previousKpis?.totalBookings}
                period={reportPeriod}
              />
            </div>
            <div className="bg-white border border-[#DDE4EE] rounded-lg p-4 flex flex-col justify-between gap-1.5">
              <div className="text-xs text-slate-500">Revenue</div>
              <div className="font-mono-num text-xl font-bold text-[#0B1F3A]">
                {formatMMK(report.kpis.totalRevenue)}
              </div>
              <KpiTrendLine
                current={report.kpis.totalRevenue}
                previous={report.previousKpis?.totalRevenue}
                period={reportPeriod}
              />
            </div>
            <div className="bg-white border border-[#DDE4EE] rounded-lg p-4 flex flex-col justify-between gap-1.5">
              <div className="text-xs text-slate-500">Court Utilisation</div>
              <div className="font-mono-num text-2xl font-bold text-[#FF6B1A]">
                {report.kpis.utilisationPct}%
              </div>
              <KpiTrendLine
                current={report.kpis.utilisationPct}
                previous={report.previousKpis?.utilisationPct}
                period={reportPeriod}
                unit="pts"
              />
            </div>
            <div className="bg-white border border-[#DDE4EE] rounded-lg p-4 flex flex-col justify-between gap-1.5">
              <div className="text-xs text-slate-500">Cancellations</div>
              <div className="font-mono-num text-2xl font-bold text-[#EF4444]">
                {report.kpis.cancellations}
              </div>
              <KpiTrendLine
                current={report.kpis.cancellations}
                previous={report.previousKpis?.cancellations}
                period={reportPeriod}
                lowerIsBetter
              />
            </div>
            <div className="bg-white border border-[#DDE4EE] rounded-lg p-4 flex flex-col justify-between gap-1.5">
              <div className="text-xs text-slate-500">No-Shows</div>
              <div className="font-mono-num text-2xl font-bold text-slate-700">
                {report.kpis.noShows}
              </div>
              <KpiTrendLine
                current={report.kpis.noShows}
                previous={report.previousKpis?.noShows}
                period={reportPeriod}
                lowerIsBetter
              />
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3">
              <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                Revenue Trend ({reportPeriod})
              </h2>
              <RevenueBarChart data={report.chartSeries} />
            </div>

            <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3">
              <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                Revenue by Court
              </h2>
              <CourtShareBars courts={report.busiestCourts} />
            </div>
          </div>

          <div className="bg-white border border-[#DDE4EE] rounded-lg p-5">
            <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A] mb-3">
              Busiest Hours
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {report.busiestHours.map((h) => (
                <div
                  key={h.hour}
                  className="border border-slate-200 rounded-lg px-4 py-3 flex items-center justify-between"
                >
                  <span className="font-mono-num font-bold text-[#0B1F3A]">{h.hour}</span>
                  <span className="font-mono-num text-xs text-slate-600">{h.count} bookings</span>
                </div>
              ))}
            </div>
          </div>

          {/* EQUIPMENT RENTAL REPORTS (Daily / Monthly / Yearly) */}
          {equipReport && (
            <div className="space-y-5 pt-4 border-t-2 border-[#DDE4EE]">
              <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-[#DDE4EE] rounded-lg p-4">
                <div>
                  <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                    Equipment Rental Report ({reportPeriod})
                  </h2>
                  <p className="text-xs text-slate-500 font-mono-num">{equipReport.label}</p>
                </div>
                <a
                  href={`/api/reports/equipment/export.csv?period=${reportPeriod}&date=${reportDate}`}
                  className="px-4 py-2 min-h-[38px] inline-flex items-center gap-1.5 rounded bg-[#0B1F3A] text-[#C6FF00] text-xs font-bold uppercase"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Equipment CSV</span>
                </a>
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="bg-white border border-[#DDE4EE] rounded-lg p-4 flex flex-col justify-between gap-1.5">
                  <div className="text-xs text-slate-500">Total Rentals</div>
                  <div className="font-mono-num text-2xl font-bold text-[#0B1F3A]">
                    {equipReport.kpis.totalRentals}
                  </div>
                  <KpiTrendLine
                    current={equipReport.kpis.totalRentals}
                    previous={equipReport.previousKpis?.totalRentals}
                    period={reportPeriod}
                  />
                </div>
                <div className="bg-white border border-[#DDE4EE] rounded-lg p-4 flex flex-col justify-between gap-1.5">
                  <div className="text-xs text-slate-500">Equipment Revenue</div>
                  <div className="font-mono-num text-xl font-bold text-[#15803D]">
                    {formatMMK(equipReport.kpis.totalRevenue)}
                  </div>
                  <KpiTrendLine
                    current={equipReport.kpis.totalRevenue}
                    previous={equipReport.previousKpis?.totalRevenue}
                    period={reportPeriod}
                  />
                </div>
                <div className="bg-white border border-[#DDE4EE] rounded-lg p-4 flex flex-col justify-between gap-1.5">
                  <div className="text-xs text-slate-500">Units Rented</div>
                  <div className="font-mono-num text-2xl font-bold text-[#0B1F3A]">
                    {equipReport.kpis.totalUnitsRented}
                  </div>
                  <KpiTrendLine
                    current={equipReport.kpis.totalUnitsRented}
                    previous={equipReport.previousKpis?.totalUnitsRented}
                    period={reportPeriod}
                  />
                </div>
                <div className="bg-white border border-[#DDE4EE] rounded-lg p-4 flex flex-col justify-between gap-1.5">
                  <div className="text-xs text-slate-500">Overdue Rentals</div>
                  <div className="font-mono-num text-2xl font-bold text-[#EF4444]">
                    {equipReport.kpis.overdueRentals}
                  </div>
                  <KpiTrendLine
                    current={equipReport.kpis.overdueRentals}
                    previous={equipReport.previousKpis?.overdueRentals}
                    period={reportPeriod}
                    lowerIsBetter
                  />
                </div>
                <div className="bg-white border border-[#DDE4EE] rounded-lg p-4 flex flex-col justify-between gap-1.5">
                  <div className="text-xs text-slate-500">Damaged / Open Maint</div>
                  <div className="font-mono-num text-2xl font-bold text-[#D94E0F]">
                    {equipReport.kpis.damagedUnitsReported} /{' '}
                    {equipReport.kpis.openMaintenanceTickets}
                  </div>
                  <KpiTrendLine
                    current={equipReport.kpis.damagedUnitsReported}
                    previous={equipReport.previousKpis?.damagedUnitsReported}
                    period={reportPeriod}
                    lowerIsBetter
                  />
                </div>
              </div>

              <div className="bg-white border border-[#DDE4EE] rounded-lg p-4 flex flex-wrap items-center gap-3">
                <span className="text-xs font-bold uppercase text-slate-500 mr-1">
                  Status Breakdown:
                </span>
                {(
                  [
                    'Issued',
                    'Partially Returned',
                    'Returned',
                    'Overdue',
                    'Lost',
                    'Cancelled',
                    ...((equipReport.byStatus['Requested'] ?? 0) > 0
                      ? (['Requested'] as EquipmentRentalStatus[])
                      : []),
                  ] as EquipmentRentalStatus[]
                ).map((st) => (
                  <div key={st} className="inline-flex items-center gap-1.5">
                    <span className={rentalStatusClass(st)}>{st}</span>
                    <span className="font-mono-num text-xs font-bold text-[#0B1F3A]">
                      {equipReport.byStatus[st] ?? 0}
                    </span>
                  </div>
                ))}
              </div>

              <div className="grid lg:grid-cols-2 gap-6">
                <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3">
                  <h3 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                    Equipment Rental Revenue ({reportPeriod})
                  </h3>
                  <RevenueBarChart
                    data={equipReport.chartSeries}
                    emptyText="No equipment rental revenue data in this period."
                  />
                </div>

                <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-4">
                  <h3 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                    Top Equipment &amp; Category Revenue
                  </h3>
                  {equipReport.byEquipment.length === 0 ? (
                    <p className="text-sm text-slate-500 py-4">
                      No equipment rental activity recorded in this period.
                    </p>
                  ) : (
                    <div className="space-y-4">
                      <div className="space-y-2.5">
                        {equipReport.byEquipment.slice(0, 6).map((eq) => {
                          const maxRev = Math.max(
                            ...equipReport.byEquipment.map((item) => item.revenue),
                            1
                          );
                          const pct = Math.round((eq.revenue / maxRev) * 100);
                          return (
                            <div key={eq.equipment_id} className="space-y-1">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-semibold text-[#0B1F3A]">
                                  {eq.name}{' '}
                                  <span className="text-slate-400">({eq.category})</span>
                                </span>
                                <span className="font-mono-num text-slate-600">
                                  {eq.units} units · {formatMMK(eq.revenue)}
                                </span>
                              </div>
                              <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-[#15803D] rounded-full"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {equipReport.byCategory.length > 0 && (
                        <div className="pt-3 border-t border-slate-100">
                          <div className="text-xs font-bold uppercase text-slate-500 mb-2">
                            By Category
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            {equipReport.byCategory.map((cat) => (
                              <div
                                key={cat.category}
                                className="border border-slate-200 rounded px-3 py-2 text-xs flex items-center justify-between"
                              >
                                <span className="font-semibold text-[#0B1F3A] truncate">
                                  {cat.category}
                                </span>
                                <span className="font-mono-num text-slate-600 shrink-0 ml-2">
                                  {formatMMK(cat.revenue)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Most Borrowed Items & Equipment Usage by Month */}
              <div className="grid lg:grid-cols-2 gap-6">
                <div
                  data-testid="admin-report-most-borrowed"
                  className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3"
                >
                  <h3 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                    Most Borrowed Items ({reportPeriod})
                  </h3>
                  {!(equipReport.mostBorrowed && equipReport.mostBorrowed.length > 0) ? (
                    <p className="text-sm text-slate-500 py-3">
                      No equipment loans recorded in this period.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {equipReport.mostBorrowed.slice(0, 8).map((item, idx) => {
                        const maxUnits = Math.max(
                          ...(equipReport.mostBorrowed ?? []).map((x) => x.units),
                          1
                        );
                        const pct = Math.round((item.units / maxUnits) * 100);
                        return (
                          <div key={item.equipment_id} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-[#0B1F3A]">
                                #{idx + 1} {item.name}{' '}
                                <span className="text-slate-400">({item.category})</span>
                              </span>
                              <span className="font-mono-num text-slate-700 font-semibold">
                                {item.units} units · {item.rentals} loans
                              </span>
                            </div>
                            <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#0B1F3A] rounded-full"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div
                  data-testid="admin-report-monthly-usage"
                  className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3 overflow-x-auto"
                >
                  <h3 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                    Equipment Usage by Month (Last 12 Months)
                  </h3>
                  {!(equipReport.monthlyUsage && equipReport.monthlyUsage.length > 0) ? (
                    <p className="text-sm text-slate-500 py-3">
                      No monthly equipment usage recorded yet.
                    </p>
                  ) : (() => {
                    const monthlyExpanded = isListExpanded('admin-report-monthly');
                    const monthlyPreview = sliceForPreview(equipReport.monthlyUsage, monthlyExpanded, 6);
                    return (
                      <>
                        <table className="w-full text-xs text-left">
                          <thead className="uppercase text-slate-500 border-b border-slate-200">
                            <tr>
                              <th className="py-2 pr-3">Month</th>
                              <th className="py-2 pr-3 text-right">Loans</th>
                              <th className="py-2 pr-3 text-right">Units Out</th>
                              <th className="py-2 pr-3 text-right">Ovd / Lost</th>
                              <th className="py-2 text-right">Fees</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {monthlyPreview.visible.map((m) => (
                              <tr key={m.month}>
                                <td className="py-2 pr-3 font-mono-num font-bold text-[#0B1F3A]">
                                  {m.month}
                                </td>
                                <td className="py-2 pr-3 text-right font-mono-num">{m.rentals}</td>
                                <td className="py-2 pr-3 text-right font-mono-num font-semibold">
                                  {m.units}
                                </td>
                                <td className="py-2 pr-3 text-right font-mono-num">
                                  <span className={m.overdue_count + m.lost_count > 0 ? 'text-[#EF4444] font-bold' : 'text-slate-400'}>
                                    {m.overdue_count} / {m.lost_count}
                                  </span>
                                </td>
                                <td className="py-2 text-right font-mono-num font-semibold text-[#15803D]">
                                  {formatMMK(m.revenue)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <ViewAllFooter
                          total={monthlyPreview.total}
                          visibleCount={monthlyPreview.visible.length}
                          limit={6}
                          expanded={monthlyExpanded}
                          onToggle={() => toggleListExpanded('admin-report-monthly')}
                          itemLabel="months"
                        />
                      </>
                    );
                  })()}
                </div>
              </div>

              {/* Overdue & Lost Items Oversight Table */}
              <div
                data-testid="admin-report-overdue-lost"
                className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-2xl font-bold uppercase text-[#EF4444]">
                    Overdue &amp; Lost Equipment Items ({equipReport.overdueAndLostItems?.length ?? 0})
                  </h3>
                  <span className="text-xs text-slate-500">
                    Live loans currently overdue or marked lost requiring follow-up or write-off
                  </span>
                </div>
                {!(equipReport.overdueAndLostItems && equipReport.overdueAndLostItems.length > 0) ? (
                  <p className="text-sm text-slate-500 py-3">
                    No overdue or lost equipment loans at this time.
                  </p>
                ) : (() => {
                  const ovdExpanded = isListExpanded('admin-report-overdue');
                  const ovdPreview = sliceForPreview(equipReport.overdueAndLostItems, ovdExpanded, 5);
                  return (
                    <>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="uppercase text-slate-500 border-b border-slate-200">
                            <tr>
                              <th className="py-2 pr-3">Loan</th>
                              <th className="py-2 pr-3">Borrower</th>
                              <th className="py-2 pr-3">Due Time</th>
                              <th className="py-2 pr-3">Items &amp; Unreturned / Missing Qty</th>
                              <th className="py-2 pr-3 text-right">Fee</th>
                              <th className="py-2">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {ovdPreview.visible.map((row) => (
                              <tr key={row.rental_id}>
                                <td className="py-2.5 pr-3 font-mono-num font-bold text-[#0B1F3A]">
                                  #R{row.rental_id}
                                </td>
                                <td className="py-2.5 pr-3">
                                  <div className="font-semibold text-[#0B1F3A]">{row.customer_name}</div>
                                  <div className="font-mono-num text-[11px] text-slate-500">
                                    {row.customer_phone}
                                  </div>
                                </td>
                                <td className="py-2.5 pr-3 font-mono-num text-slate-600 whitespace-nowrap">
                                  {row.end_time.slice(0, 16)}
                                </td>
                                <td className="py-2.5 pr-3 space-y-0.5">
                                  {row.items.map((it) => (
                                    <div key={it.equipment_id} className="text-slate-700">
                                      <strong>{it.qty}× {it.equipment_name}</strong>{' '}
                                      <span className="font-mono-num text-[11px] text-[#EF4444]">
                                        ({it.outstanding_qty > 0 ? `${it.outstanding_qty} out` : ''}
                                        {it.missing_qty > 0 ? `${it.outstanding_qty > 0 ? ', ' : ''}${it.missing_qty} lost` : ''})
                                      </span>
                                    </div>
                                  ))}
                                </td>
                                <td className="py-2.5 pr-3 text-right font-mono-num font-bold">
                                  {formatMMK(row.total_price)}
                                </td>
                                <td className="py-2.5">
                                  <span className={rentalStatusClass(row.status)}>{row.status}</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <ViewAllFooter
                        total={ovdPreview.total}
                        visibleCount={ovdPreview.visible.length}
                        limit={5}
                        expanded={ovdExpanded}
                        onToggle={() => toggleListExpanded('admin-report-overdue')}
                        itemLabel="overdue/lost loans"
                      />
                    </>
                  );
                })()}
              </div>
            </div>
          )}
        </div>
      )}

      {/* AUDIT LOG */}
      {subPath === '/admin/audit' && (() => {
        const auditExpanded = isListExpanded('admin-audit');
        const auditPreview = sliceForPreview(filteredAuditLogs, auditExpanded, 8);
        return (
        <div className="bg-white border border-[#DDE4EE] rounded-lg p-5">
          <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A] mb-3">
            Security &amp; Operations Audit Log
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2 pr-3">Timestamp</th>
                  <th className="py-2 pr-3">Actor</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">Entity</th>
                  <th className="py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditPreview.visible.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 pr-3 font-mono-num text-xs text-slate-500 whitespace-nowrap">
                      {log.created_at}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-[#0B1F3A]">{log.user_name}</td>
                    <td className="py-2.5 pr-3 font-mono-num text-xs font-semibold text-[#FF6B1A]">
                      {log.action}
                    </td>
                    <td className="py-2.5 pr-3 text-xs text-slate-500">
                      {log.entity_type} {log.entity_id ? `#${log.entity_id}` : ''}
                    </td>
                    <td className="py-2.5 text-xs text-slate-700">{log.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ViewAllFooter
            total={auditPreview.total}
            visibleCount={auditPreview.visible.length}
            limit={8}
            expanded={auditExpanded}
            onToggle={() => toggleListExpanded('admin-audit')}
            itemLabel="audit events"
          />
        </div>
        );
      })()}
          </div>
        </div>
      </div>
    </div>
  );
}
