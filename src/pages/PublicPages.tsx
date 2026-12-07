import React, { useState } from 'react';
import { formatDateTimeRange12, formatMMK, formatTime24To12 } from '../domain/bookingRules';
import { SportIcon, sportLabel } from '../components/Icons';
import { apiRequest, ApiError } from '../api/client';
import type { Court, SportClass, User } from '../types';

export function PublicCourtsPage({
  courts,
  user,
  onNavigate,
}: {
  courts: Court[];
  user: User | null;
  onNavigate: (path: string) => void;
}) {
  const [sportFilter, setSportFilter] = useState<string>('all');
  const filtered =
    sportFilter === 'all' ? courts : courts.filter((c) => c.sport_type === sportFilter);

  const bookPath = user?.role === 'staff' ? '/staff/book' : user ? '/customer/book' : '/login';

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-extrabold uppercase text-[#0B1F3A]">
            Book Court · Courts &amp; Hourly Prices
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            All {courts.length} courts across Badminton, Futsal, Tennis, and Padel in Yangon.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-[#DDE4EE] rounded-lg">
          {(['all', 'badminton', 'futsal', 'tennis', 'padel'] as const).map((sp) => (
            <button
              key={sp}
              type="button"
              onClick={() => setSportFilter(sp)}
              className={`px-3 py-1.5 rounded text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                sportFilter === sp
                  ? 'bg-[#0B1F3A] text-[#C6FF00]'
                  : 'text-slate-600 hover:text-[#0B1F3A]'
              }`}
            >
              {sp === 'all' ? 'All Sports' : sportLabel(sp)}
            </button>
          ))}
        </div>
      </div>

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filtered.map((court) => {
          const sportImgMap: Record<string, string> = {
            badminton: '/src/assets/images/sport_badminton_1794832702036.jpg',
            futsal: '/src/assets/images/sport_futsal_1794832702201.jpg',
            basketball: '/src/assets/images/sport_basketball_1794832703439.jpg',
            tennis: '/src/assets/images/sport_tennis_1794832703162.jpg',
            padel: '/src/assets/images/sport_padel_court_1796033348996.jpg',
          };
          return (
            <div
              key={court.id}
              className="bg-white border border-[#DDE4EE] rounded-lg overflow-hidden flex flex-col justify-between"
            >
              <div>
                <div className="relative h-40 bg-[#0B1F3A]">
                  <img
                    src={sportImgMap[court.sport_type]}
                    alt={`${court.name} — ${sportLabel(court.sport_type)}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0B1F3A]/80 via-transparent to-transparent" />
                  <div className="absolute top-3 right-3">
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded ${
                        court.status === 'active'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-[#FF6B1A] text-white'
                      }`}
                    >
                      {court.status === 'active' ? 'Active' : 'Maintenance'}
                    </span>
                  </div>
                  <div className="absolute bottom-2.5 left-3 w-9 h-9 rounded-lg bg-[#0B1F3A]/90 text-[#C6FF00] flex items-center justify-center border border-white/15">
                    <SportIcon sport={court.sport_type} className="w-5 h-5" />
                  </div>
                </div>
                <div className="p-5 space-y-2">
                  <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                    {court.name}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {sportLabel(court.sport_type)} <span aria-hidden="true">·</span>{' '}
                    {formatTime24To12(court.open_time)} – {formatTime24To12(court.close_time)}
                  </p>
                  <p className="text-sm text-slate-600">{court.notes}</p>
                </div>
              </div>

              <div className="px-5 pb-5 pt-3 border-t border-slate-100 flex items-center justify-between">
                <div>
                  <div className="font-mono-num text-lg font-bold text-[#0B1F3A]">
                    {formatMMK(court.hourly_price)}
                  </div>
                  <div className="text-xs text-slate-500">per hour</div>
                </div>
                <button
                  type="button"
                  disabled={court.status !== 'active'}
                  onClick={() => onNavigate(bookPath)}
                  className="px-4 py-2 min-h-[40px] rounded bg-[#C6FF00] hover:bg-[#d8ff4d] disabled:bg-slate-200 disabled:text-slate-400 text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
                >
                  {court.status === 'active' ? 'Check Slots' : 'Unavailable'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function PublicClassesPage({
  classes,
  user,
  onNavigate,
  onRefresh,
}: {
  classes: SportClass[];
  user: User | null;
  onNavigate: (path: string) => void;
  onRefresh: () => void;
}) {
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const handleEnrol = async (classId: number) => {
    if (!user) {
      onNavigate('/login');
      return;
    }
    setBusyId(classId);
    setFeedback(null);
    try {
      await apiRequest(`/api/classes/${classId}/enrol`, { method: 'POST' });
      setFeedback({ type: 'ok', msg: 'Enrolment confirmed. See you on court.' });
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to enrol.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleWithdraw = async (classId: number) => {
    setBusyId(classId);
    setFeedback(null);
    try {
      await apiRequest(`/api/classes/${classId}/enrol`, { method: 'DELETE' });
      setFeedback({ type: 'ok', msg: 'Class enrolment cancelled.' });
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof ApiError ? err.message : 'Unable to cancel enrolment.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div>
        <h1 className="font-display text-4xl font-extrabold uppercase text-[#0B1F3A]">
          Coached Classes Timetable
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Structured training clinics across all four sports. Enrolment closes once places reach
          capacity.
        </p>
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

      {classes.length === 0 ? (
        <div className="bg-white border border-[#DDE4EE] rounded-lg p-8 text-center text-slate-600">
          No classes are currently scheduled.
        </div>
      ) : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
          {classes.map((cls) => {
            const enrolled = cls.enrolled_count ?? 0;
            const pct = Math.min(100, Math.round((enrolled / cls.max_places) * 100));
            const isFull = enrolled >= cls.max_places;

            return (
              <div
                key={cls.id}
                className="bg-white border border-[#DDE4EE] rounded-lg p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>
                      {sportLabel(cls.sport_type)} <span aria-hidden="true">·</span> {cls.court_name}
                    </span>
                    <span className="font-mono-num font-bold text-[#0B1F3A]">
                      {formatMMK(cls.price)}
                    </span>
                  </div>
                  <h2 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                    {cls.title}
                  </h2>
                  <p className="text-sm text-slate-600">{cls.coach_name}</p>
                  <p className="font-mono-num text-xs text-slate-700">
                    {formatDateTimeRange12(cls.start_time, cls.end_time)}
                  </p>
                </div>

                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="font-mono-num font-semibold text-[#0B1F3A]">
                        {enrolled} / {cls.max_places} enrolled
                      </span>
                      <span className={isFull ? 'text-[#EF4444] font-semibold' : 'text-emerald-700 font-semibold'}>
                        {isFull ? 'Class Full' : `${cls.max_places - enrolled} spots left`}
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${isFull ? 'bg-[#EF4444]' : 'bg-[#22C55E]'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {cls.is_enrolled ? (
                    <button
                      type="button"
                      disabled={busyId === cls.id}
                      onClick={() => handleWithdraw(cls.id)}
                      className="w-full min-h-[42px] rounded border border-[#EF4444] text-[#EF4444] hover:bg-red-50 text-xs font-bold uppercase cursor-pointer"
                    >
                      Cancel Enrolment
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isFull || busyId === cls.id}
                      onClick={() => handleEnrol(cls.id)}
                      className="w-full min-h-[42px] rounded bg-[#C6FF00] hover:bg-[#d8ff4d] disabled:bg-slate-200 disabled:text-slate-500 text-[#0B1F3A] text-xs font-bold uppercase cursor-pointer"
                    >
                      {!user ? 'Sign In to Enrol' : isFull ? 'Full' : 'Enrol in Class'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
