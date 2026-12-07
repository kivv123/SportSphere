import React, { useEffect, useState, useCallback } from 'react';
import { apiRequest, ApiError } from '../api/client';
import {
  canCustomerCancelBooking,
  formatDateTimeRange12,
  formatHour12,
  formatMMK,
  pad2,
} from '../domain/bookingRules';
import { ComplexFloorPlan } from '../components/ComplexFloorPlan';
import { CourtDetailBooking } from '../components/CourtDetailBooking';
import { sportLabel } from '../components/Icons';
import { ViewAllFooter } from '../components/ViewAllFooter';
import { sliceForPreview } from '../domain/listPreview';
import type {
  Booking,
  CourtAvailabilityRow,
  Membership,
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

interface CustomerPortalProps {
  user: User;
  membership: Membership | null;
  subPath: string;
  onNavigate: (path: string) => void;
  onUserUpdated: (user: User) => void;
}

export function CustomerPortal({
  user,
  membership,
  subPath,
  onNavigate,
  onUserUpdated,
}: CustomerPortalProps) {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [classes, setClasses] = useState<SportClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Booking flow state
  const [searchDate, setSearchDate] = useState(tomorrowIsoDate());
  const [searchSport, setSearchSport] = useState('all');
  const [grid, setGrid] = useState<CourtAvailabilityRow[]>([]);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [submittingBooking, setSubmittingBooking] = useState(false);

  const courtDetailMatch = subPath.match(/^\/customer\/book\/(\d+)$/);
  const selectedCourtIdFromRoute = courtDetailMatch ? Number(courtDetailMatch[1]) : null;
  const isBookSection = subPath === '/customer/book' || selectedCourtIdFromRoute !== null;

  // My bookings & classes filters
  const [statusFilter, setStatusFilter] = useState('all');
  const [showAllBookings, setShowAllBookings] = useState(false);
  const [classSportFilter, setClassSportFilter] = useState('all');

  // Profile form
  const [profName, setProfName] = useState(user.full_name);
  const [profPhone, setProfPhone] = useState(user.phone);
  const [currPass, setCurrPass] = useState('');
  const [newPass, setNewPass] = useState('');

  const loadCustomerData = useCallback(async () => {
    setLoading(true);
    try {
      const [bResult, cResult] = await Promise.allSettled([
        apiRequest<{ bookings: Booking[] }>('/api/bookings'),
        apiRequest<{ classes: SportClass[] }>('/api/classes'),
      ]);

      if (cResult.status === 'fulfilled') {
        setClasses(cResult.value.classes);
      }
      if (bResult.status === 'fulfilled') {
        setBookings(bResult.value.bookings);
      } else {
        const err = bResult.reason;
        const isAuthErr = err instanceof ApiError && err.status === 401;
        if (!isAuthErr) {
          setFeedback({
            type: 'err',
            msg: err instanceof ApiError ? err.message : 'Unable to load your bookings.',
          });
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAvailability = useCallback(async () => {
    setAvailabilityLoading(true);
    try {
      const sportParam = selectedCourtIdFromRoute !== null ? 'all' : searchSport;
      const res = await apiRequest<{ grid: CourtAvailabilityRow[] }>(
        `/api/availability?date=${encodeURIComponent(searchDate)}&sport=${encodeURIComponent(
          sportParam
        )}`
      );
      setGrid(res.grid);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Failed to load availability.',
      });
    } finally {
      setAvailabilityLoading(false);
    }
  }, [searchDate, searchSport, selectedCourtIdFromRoute]);

  useEffect(() => {
    loadCustomerData();
  }, [loadCustomerData]);

  useEffect(() => {
    if (isBookSection) {
      loadAvailability();
    }
  }, [isBookSection, loadAvailability]);

  const handleConfirmCourtBooking = async (payload: {
    courtId: number;
    startHour: number;
    endHour: number;
    startTime: string;
    endTime: string;
    notes: string;
  }): Promise<boolean> => {
    setSubmittingBooking(true);
    setFeedback(null);
    const courtName =
      grid.find((g) => g.court.id === payload.courtId)?.court.name ?? `Court #${payload.courtId}`;
    try {
      await apiRequest<{ booking: Booking }>('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          court_id: payload.courtId,
          start_time: payload.startTime,
          end_time: payload.endTime,
          notes: payload.notes,
        }),
      });
      setFeedback({
        type: 'ok',
        msg: `Confirmed ${courtName} on ${formatDateTimeRange12(
          payload.startTime,
          payload.endTime
        )}.`,
      });
      await Promise.all([loadAvailability(), loadCustomerData()]);
      return true;
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Booking failed.',
      });
      return false;
    } finally {
      setSubmittingBooking(false);
    }
  };

  const handleCancelBooking = async (bookingId: number) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/bookings/${bookingId}/cancel`, { method: 'PATCH' });
      setFeedback({ type: 'ok', msg: `Booking #${bookingId} cancelled.` });
      await loadCustomerData();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Cannot cancel booking.',
      });
    }
  };

  const handleClassAction = async (classId: number, enrolled: boolean) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/classes/${classId}/enrol`, {
        method: enrolled ? 'DELETE' : 'POST',
      });
      setFeedback({
        type: 'ok',
        msg: enrolled ? 'Withdrew from class.' : 'Successfully enrolled in class.',
      });
      await loadCustomerData();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to update enrolment.',
      });
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await apiRequest<{ user: User }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: profName,
          phone: profPhone,
          current_password: currPass || undefined,
          new_password: newPass || undefined,
        }),
      });
      onUserUpdated(res.user);
      setCurrPass('');
      setNewPass('');
      setFeedback({ type: 'ok', msg: 'Profile updated successfully.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Profile update failed.',
      });
    }
  };

  const upcomingBookings = bookings
    .filter((b) => b.status === 'confirmed' || b.status === 'pending')
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
  const nextBooking = upcomingBookings[0] ?? null;
  const myClasses = classes.filter((c) => c.is_enrolled);
  const filteredBookings =
    statusFilter === 'all' ? bookings : bookings.filter((b) => b.status === statusFilter);

  const tabs = [
    { label: 'Dashboard', path: '/customer' },
    { label: 'Book Court', path: '/customer/book' },
    { label: 'My Bookings', path: '/customer/bookings' },
    { label: 'Classes', path: '/customer/classes' },
    { label: 'Profile', path: '/customer/profile' },
  ];

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#DDE4EE] pb-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold uppercase text-[#0B1F3A]">
            Player Portal · {user.full_name}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {user.email} · {user.phone}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-[#DDE4EE] rounded-lg">
          {tabs.map((t) => {
            const active =
              subPath === t.path ||
              (t.path === '/customer/book' && selectedCourtIdFromRoute !== null);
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

      {loading && subPath === '/customer' ? (
        <div className="bg-white border border-[#DDE4EE] rounded-lg p-8 text-sm text-slate-500">
          Loading player dashboard...
        </div>
      ) : null}

      {/* DASHBOARD */}
      {subPath === '/customer' && !loading && (
        <div className="space-y-6">
          <div className="grid md:grid-cols-3 gap-5">
            {/* Next Booking */}
            <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Next Scheduled Booking
              </div>
              {nextBooking ? (
                <>
                  <div className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                    {nextBooking.court_name}
                  </div>
                  <div className="font-mono-num text-sm text-slate-700">
                    {formatDateTimeRange12(nextBooking.start_time, nextBooking.end_time)}
                  </div>
                  <div className="text-xs text-slate-500">
                    Total: <span className="font-mono-num font-semibold text-[#0B1F3A]">{formatMMK(nextBooking.total_price)}</span> ·{' '}
                    {nextBooking.payment_status.toUpperCase()}
                  </div>
                </>
              ) : (
                <p className="text-sm text-slate-600">No upcoming court bookings yet.</p>
              )}
              <button
                type="button"
                onClick={() => onNavigate('/customer/book')}
                className="w-full min-h-[40px] rounded bg-[#C6FF00] hover:bg-[#d8ff4d] text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
              >
                Book Court
              </button>
            </div>

            {/* Membership Status */}
            <div className="bg-[#0B1F3A] text-white rounded-lg p-5 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#C6FF00]">
                Membership Status
              </div>
              {membership ? (
                <>
                  <div className="font-display text-2xl font-bold uppercase text-white">
                    {membership.plan_name}
                  </div>
                  <div className="font-mono-num text-sm text-[#C6FF00]">
                    {membership.discount_pct}% Automatic Court Discount
                  </div>
                  <div className="text-xs text-slate-300">
                    Valid until <span className="font-mono-num">{membership.expiry_date}</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="font-display text-2xl font-bold uppercase text-white">
                    Pay-As-You-Go Player
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    No membership needed to book courts. Ask reception staff to activate a pass
                    for 15%–25% off.
                  </p>
                </>
              )}
            </div>

            {/* Enrolled Classes */}
            <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-3 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Training Classes
                </div>
                <div className="font-mono-num text-3xl font-bold text-[#0B1F3A]">
                  {myClasses.length} <span className="text-sm font-sans font-normal text-slate-500">enrolled</span>
                </div>
                {myClasses.length > 0 ? (
                  <p className="text-xs text-slate-600">
                    Next: {myClasses[0].title} ({formatDateTimeRange12(myClasses[0].start_time, myClasses[0].end_time)})
                  </p>
                ) : (
                  <p className="text-xs text-slate-600">Browse coached training sessions across all courts and sports.</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/customer/classes')}
                className="w-full min-h-[40px] rounded bg-[#0B1F3A] text-[#C6FF00] text-xs font-bold uppercase cursor-pointer"
              >
                Browse Classes
              </button>
            </div>
          </div>

          {/* Recent Bookings Snapshot */}
          <div className="bg-white border border-[#DDE4EE] rounded-lg p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                Recent Activity
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('/customer/bookings')}
                className="text-xs font-semibold text-[#FF6B1A] hover:underline cursor-pointer"
              >
                View All Bookings →
              </button>
            </div>
            {bookings.length === 0 ? (
              <p className="text-sm text-slate-500">No bookings recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="text-xs uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2 pr-4">Court</th>
                      <th className="py-2 pr-4">Date &amp; Time</th>
                      <th className="py-2 pr-4 text-right">Total</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {bookings.slice(0, 5).map((b) => (
                      <tr key={b.id}>
                        <td className="py-2.5 pr-4 font-medium text-[#0B1F3A]">{b.court_name}</td>
                        <td className="py-2.5 pr-4 font-mono-num text-xs text-slate-600">
                          {formatDateTimeRange12(b.start_time, b.end_time)}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono-num font-semibold">
                          {formatMMK(b.total_price)}
                        </td>
                        <td className="py-2.5">
                          <span className={`ss-status-chip ss-status-${b.status}`}>
                            {b.status.replace('_', '-')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* BOOK COURT — STAGE 1: 2D COMPLEX MAP (NO CONFIRM PANEL HERE) */}
      {subPath === '/customer/book' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#DDE4EE] rounded-xl p-4 sm:p-5 space-y-3">
            <div className="font-mono-num text-xs font-bold text-[#FF6B1A]">
              STEP 1 OF 2 · CHOOSE DATE &amp; SPORT, THEN CLICK A COURT ON THE 2D MAP
            </div>
            <div className="grid sm:grid-cols-3 gap-4 items-end">
              <div>
                <label htmlFor="cust-book-date" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                  Booking Date
                </label>
                <input
                  id="cust-book-date"
                  type="date"
                  min={todayIsoDate()}
                  value={searchDate}
                  onChange={(e) => setSearchDate(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded border border-slate-300 text-sm font-mono-num"
                />
              </div>

              <div>
                <label htmlFor="cust-book-sport" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                  Sport Filter
                </label>
                <select
                  id="cust-book-sport"
                  value={searchSport}
                  onChange={(e) => setSearchSport(e.target.value)}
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
                onClick={loadAvailability}
                className="min-h-[42px] px-4 rounded bg-[#0B1F3A] text-white text-xs font-bold uppercase cursor-pointer"
              >
                Refresh Availability
              </button>
            </div>
          </div>

          <ComplexFloorPlan
            grid={grid}
            searchDate={searchDate}
            onSelectCourt={(courtId) => {
              setFeedback(null);
              onNavigate(`/customer/book/${courtId}`);
            }}
          />
        </div>
      )}

      {/* BOOK COURT — STAGE 2: CLICKED COURT 2D DESIGN + HOURLY SESSIONS + CUSTOM TIME + CONFIRM RESERVATION */}
      {selectedCourtIdFromRoute !== null && (() => {
        const detailRow = grid.find((g) => g.court.id === selectedCourtIdFromRoute) ?? null;
        if (availabilityLoading && !detailRow) {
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
                onClick={() => onNavigate('/customer/book')}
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
            searchDate={searchDate}
            minDate={todayIsoDate()}
            onChangeDate={(nextDate) => setSearchDate(nextDate)}
            onBackToMap={() => {
              setFeedback(null);
              onNavigate('/customer/book');
            }}
            membership={membership}
            onConfirmBooking={handleConfirmCourtBooking}
            submittingBooking={submittingBooking}
          />
        );
      })()}

      {/* MY BOOKINGS */}
      {subPath === '/customer/bookings' && (
        <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
              My Bookings History
            </h2>
            <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg">
              {(['all', 'confirmed', 'pending', 'completed', 'cancelled'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1 rounded text-xs font-semibold capitalize cursor-pointer ${
                    statusFilter === st ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {filteredBookings.length === 0 ? (
            <p className="text-sm text-slate-500 py-6">No bookings match this filter.</p>
          ) : (() => {
            const bookingsPreview = sliceForPreview(filteredBookings, showAllBookings, 5);
            return (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="text-xs uppercase text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-2 pr-4">ID</th>
                        <th className="py-2 pr-4">Court</th>
                        <th className="py-2 pr-4">Date &amp; Time</th>
                        <th className="py-2 pr-4 text-right">Base</th>
                        <th className="py-2 pr-4 text-right">Disc.</th>
                        <th className="py-2 pr-4 text-right">Total</th>
                        <th className="py-2 pr-4">Status</th>
                        <th className="py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {bookingsPreview.visible.map((b) => {
                        const cancelPolicy = canCustomerCancelBooking(b.start_time, new Date(), 2);
                        const canCancel =
                          (b.status === 'confirmed' || b.status === 'pending') && cancelPolicy.allowed;
                        return (
                          <tr key={b.id}>
                            <td className="py-3 pr-4 font-mono-num text-xs text-slate-500">#{b.id}</td>
                            <td className="py-3 pr-4 font-semibold text-[#0B1F3A]">
                              {b.court_name}
                              <div className="text-xs font-normal text-slate-500">
                                {sportLabel(b.sport_type ?? '')}
                              </div>
                              {b.notes && (
                                <div className="mt-1 text-[11px] font-normal text-slate-600">
                                  Note: {b.notes}
                                </div>
                              )}
                              {b.equipment_rental_id && (
                                <div className="mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#F2F5F9] border border-[#DDE4EE] text-[10px] font-mono-num text-[#0B1F3A]">
                                  <span>Loan #R{b.equipment_rental_id}</span>
                                  <span>·</span>
                                  <span>{b.equipment_rental_status}</span>
                                </div>
                              )}
                            </td>
                            <td className="py-3 pr-4 font-mono-num text-xs text-slate-700">
                              {formatDateTimeRange12(b.start_time, b.end_time)}
                            </td>
                            <td className="py-3 pr-4 text-right font-mono-num text-xs text-slate-500">
                              {formatMMK(b.base_price)}
                            </td>
                            <td className="py-3 pr-4 text-right font-mono-num text-xs text-emerald-700">
                              {b.discount_pct}%
                            </td>
                            <td className="py-3 pr-4 text-right font-mono-num font-semibold text-[#0B1F3A]">
                              {formatMMK(b.total_price + (b.equipment_rental_total ?? 0))}
                              {b.equipment_rental_total ? (
                                <div className="text-[10px] font-normal text-slate-500">
                                  Incl. gear
                                </div>
                              ) : null}
                            </td>
                            <td className="py-3 pr-4">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className={`ss-status-chip ss-status-${b.status}`}>
                                  {b.status.replace('_', '-')}
                                </span>
                                <span className={`ss-status-chip ss-pay-${b.payment_status}`}>
                                  {b.payment_status}
                                </span>
                              </div>
                            </td>
                            <td className="py-3 text-right">
                              {b.status === 'confirmed' || b.status === 'pending' ? (
                                canCancel ? (
                                  <button
                                    type="button"
                                    onClick={() => handleCancelBooking(b.id)}
                                    className="px-3 py-1.5 rounded border border-[#EF4444] text-[#EF4444] hover:bg-red-50 text-xs font-semibold cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                ) : (
                                  <span className="text-xs text-slate-400" title={cancelPolicy.reason}>
                                    Within 2h cutoff
                                  </span>
                                )
                              ) : (
                                <span className="text-xs text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <ViewAllFooter
                  total={bookingsPreview.total}
                  visibleCount={bookingsPreview.visible.length}
                  limit={5}
                  expanded={showAllBookings}
                  onToggle={() => setShowAllBookings((v) => !v)}
                  itemLabel="bookings"
                />
              </>
            );
          })()}
        </div>
      )}
      {/* MY CLASSES */}
      {subPath === '/customer/classes' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#DDE4EE] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                Coached Training Classes
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Enrol in upcoming sports clinics or manage your existing class spots.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['all', 'badminton', 'futsal', 'tennis', 'padel'] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setClassSportFilter(sp)}
                  className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                    classSportFilter === sp
                      ? 'bg-[#0B1F3A] text-[#C6FF00]'
                      : 'text-slate-600 hover:text-[#0B1F3A]'
                  }`}
                >
                  {sp === 'all' ? 'All Sports' : sportLabel(sp)}
                </button>
              ))}
            </div>
          </div>

          {(() => {
            const visibleClasses = classes.filter(
              (c) =>
                c.status !== 'cancelled' &&
                (classSportFilter === 'all' || c.sport_type === classSportFilter)
            );
            if (visibleClasses.length === 0) {
              return (
                <div className="bg-white border border-[#DDE4EE] rounded-lg p-8 text-center text-sm text-slate-600">
                  No coaching classes match this filter right now.
                </div>
              );
            }
            return (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
                {visibleClasses.map((cls) => {
                  const enrolled = cls.enrolled_count ?? 0;
                  const isFull = enrolled >= cls.max_places;
                  const pct = Math.min(100, Math.round((enrolled / cls.max_places) * 100));
                  return (
                    <div
                      key={cls.id}
                      className="bg-white border border-[#DDE4EE] rounded-lg p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs text-slate-500">
                          <span>
                            {sportLabel(cls.sport_type)} · {cls.court_name}
                          </span>
                          <span className="font-mono-num font-bold text-[#0B1F3A]">
                            {formatMMK(cls.price)}
                          </span>
                        </div>
                        <h3 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                          {cls.title}
                        </h3>
                        <p className="text-xs text-slate-600">{cls.coach_name}</p>
                        <p className="font-mono-num text-xs text-slate-700">
                          {formatDateTimeRange12(cls.start_time, cls.end_time)}
                        </p>
                      </div>
                      <div className="space-y-2">
                        <div className="flex justify-between text-xs font-mono-num">
                          <span>
                            {enrolled}/{cls.max_places} places
                          </span>
                          <span
                            className={
                              cls.is_enrolled
                                ? 'text-emerald-700 font-semibold'
                                : isFull
                                  ? 'text-[#EF4444] font-semibold'
                                  : 'text-[#0B1F3A] font-semibold'
                            }
                          >
                            {cls.is_enrolled ? 'Enrolled' : isFull ? 'Full' : 'Open'}
                          </span>
                        </div>
                        <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${isFull ? 'bg-[#EF4444]' : 'bg-[#22C55E]'}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        {cls.is_enrolled ? (
                          <button
                            type="button"
                            onClick={() => handleClassAction(cls.id, true)}
                            className="w-full min-h-[40px] rounded border border-[#EF4444] text-[#EF4444] hover:bg-red-50 text-xs font-bold uppercase cursor-pointer"
                          >
                            Cancel Enrolment
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isFull}
                            onClick={() => handleClassAction(cls.id, false)}
                            className="w-full min-h-[40px] rounded bg-[#C6FF00] hover:bg-[#d8ff4d] disabled:bg-slate-200 disabled:text-slate-500 text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
                          >
                            {isFull ? 'Class Full' : 'Enrol Now'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}

      {/* PROFILE */}
      {subPath === '/customer/profile' && (
        <div className="max-w-lg bg-white border border-[#DDE4EE] rounded-lg p-6">
          <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A] mb-4">
            Account Profile
          </h2>
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div>
              <label htmlFor="prof-name" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                Full Name
              </label>
              <input
                id="prof-name"
                type="text"
                required
                value={profName}
                onChange={(e) => setProfName(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label htmlFor="prof-phone" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                Phone Number
              </label>
              <input
                id="prof-phone"
                type="text"
                required
                value={profPhone}
                onChange={(e) => setProfPhone(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded border border-slate-300 text-sm"
              />
            </div>
            <div className="pt-2 border-t border-slate-200 space-y-3">
              <div className="text-xs font-semibold text-slate-500">
                Change Password (optional)
              </div>
              <div>
                <label htmlFor="curr-pass" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                  Current Password
                </label>
                <input
                  id="curr-pass"
                  type="password"
                  value={currPass}
                  onChange={(e) => setCurrPass(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label htmlFor="new-pass" className="block text-xs font-semibold text-[#0B1F3A] mb-1">
                  New Password
                </label>
                <input
                  id="new-pass"
                  type="password"
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded border border-slate-300 text-sm"
                />
              </div>
            </div>
            <button
              type="submit"
              className="min-h-[44px] px-6 rounded bg-[#0B1F3A] text-[#C6FF00] text-xs font-bold uppercase cursor-pointer"
            >
              Save Profile
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
