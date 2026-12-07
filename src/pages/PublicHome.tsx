import React from 'react';
import { formatMMK, formatTime24To12 } from '../domain/bookingRules';
import { SportIcon, sportLabel } from '../components/Icons';
import { PitchMarkings } from '../components/ComplexFloorPlan';
import type { Court, MembershipPlan, SportClass, User } from '../types';

interface PublicHomeProps {
  courts: Court[];
  plans: MembershipPlan[];
  classes: SportClass[];
  freeSlotsTodayBySport?: Record<string, number>;
  complexInfo: { name: string; address: string; phone: string; hours: string };
  user: User | null;
  onNavigate: (path: string) => void;
}

export function PublicHome({
  courts,
  plans,
  classes,
  freeSlotsTodayBySport = {},
  complexInfo,
  user,
  onNavigate,
}: PublicHomeProps) {
  const sportSummary = (['badminton', 'futsal', 'tennis', 'padel'] as const).map((sport) => {
    const matching = courts.filter((c) => c.sport_type === sport);
    const activeCount = matching.filter((c) => c.status === 'active').length;
    const maintOrClosed = matching.length - activeCount;
    const minPrice = matching.length > 0 ? Math.min(...matching.map((c) => c.hourly_price)) : 0;
    const maxPrice = matching.length > 0 ? Math.max(...matching.map((c) => c.hourly_price)) : 0;
    const openTime = matching[0]?.open_time ?? '06:00';
    const closeTime = matching[0]?.close_time ?? '22:00';
    const freeSlots = freeSlotsTodayBySport[sport] ?? 0;
    const indoorCount = matching.filter(
      (c) => sport === 'badminton' || c.name.toLowerCase().includes('indoor')
    ).length;
    const outdoorCount = matching.length - indoorCount;
    return {
      sport,
      total: matching.length,
      activeCount,
      maintOrClosed,
      minPrice,
      maxPrice,
      openTime,
      closeTime,
      freeSlots,
      indoorCount,
      outdoorCount,
    };
  });

  const bookTarget = user
    ? user.role === 'customer'
      ? '/customer/book'
      : user.role === 'staff'
        ? '/staff/book'
        : '/admin/courts'
    : '/login';

  return (
    <div className="bg-[#F2F5F9]">
      {/* Dark Navy Hero with Court-Line SVG Backdrop and Diagonal Cut */}
      <section className="bg-court-lines text-white pt-14 pb-24 sm:pt-20 sm:pb-28 clip-diagonal-bottom">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 grid lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-6">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#C6FF00]">
              Bahan Township, Yangon ·{' '}
              <span className="whitespace-nowrap">Open Daily 06:00 – 22:00</span>
            </p>
            <h1
              className="font-display text-4xl sm:text-6xl font-extrabold uppercase leading-[0.98] text-white"
              style={{ textWrap: 'balance' }}
            >
              Book Courts, Track Classes &amp; Play Without Phone Tag
            </h1>
            <p className="text-base sm:text-lg text-slate-200 max-w-2xl leading-relaxed">
              SportSphere replaces paper logs and messaging queues with live court availability,
              clash-protected slot reservations, automatic member discounts, and coached group
              sessions across {courts.length || 15} Yangon fields &amp; courts.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                onClick={() => onNavigate(bookTarget)}
                className="px-6 py-3 min-h-[44px] rounded bg-[#C6FF00] hover:bg-[#d8ff4d] text-[#0B1F3A] font-bold text-sm uppercase tracking-wide transition-colors cursor-pointer"
              >
                Check Live Slots
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/classes')}
                className="px-6 py-3 min-h-[44px] rounded border border-white/30 hover:border-white text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                View Class Timetable
              </button>
            </div>
          </div>

          {/* Right column: High-Impact Facility Photograph + Complex Snapshot */}
          <div className="lg:col-span-5 space-y-4">
            <div className="relative rounded-xl overflow-hidden border border-white/15 bg-[#132D52] aspect-video">
              <img
                src="/src/assets/images/hero_sports_complex_1794832701132.jpg"
                alt="SportSphere Yangon indoor multi-sport complex arena"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0B1F3A]/90 via-[#0B1F3A]/20 to-transparent" />
              <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-xs">
                <span className="font-display text-lg font-bold uppercase tracking-wide text-white">
                  Complex Snapshot
                </span>
                <span className="font-mono-num text-[#C6FF00] font-semibold">
                  {courts.length || 15} COURTS · 4 SPORTS
                </span>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2.5">
              <div className="bg-[#132D52] rounded-lg p-3 border border-white/15">
                <div className="font-mono-num text-2xl font-bold text-[#C6FF00]">
                  {courts.filter((c) => c.status === 'active').length}
                </div>
                <div className="text-[11px] text-slate-300 mt-0.5">Active Courts</div>
              </div>
              <div className="bg-[#132D52] rounded-lg p-3 border border-white/15">
                <div className="font-mono-num text-2xl font-bold text-white">
                  {classes.length}
                </div>
                <div className="text-[11px] text-slate-300 mt-0.5">Classes Open</div>
              </div>
              <div className="bg-[#132D52] rounded-lg p-3 border border-white/15">
                <div className="font-mono-num text-2xl font-bold text-[#FF6B1A]">25%</div>
                <div className="text-[11px] text-slate-300 mt-0.5">Max Discount</div>
              </div>
              <div className="bg-[#132D52] rounded-lg p-3 border border-white/15">
                <div className="font-mono-num text-xl font-bold text-white">12,000</div>
                <div className="text-[11px] text-slate-300 mt-0.5">MMK / Hr Start</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Sports Offered */}
      <section className="max-w-[1280px] mx-auto px-4 sm:px-6 py-14">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-[#FF6B1A] mb-1">
              Sports &amp; Courts Offered
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold uppercase text-[#0B1F3A]">
              Pick Your Game
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/courts')}
            className="text-sm font-semibold text-[#0B1F3A] underline underline-offset-4 hover:text-[#FF6B1A] transition-colors cursor-pointer"
          >
            Full court list and prices →
          </button>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {sportSummary.map((item) => {
            const surfaceThemes: Record<
              string,
              { bg: string; subtitle: string }
            > = {
              badminton: {
                bg: 'bg-gradient-to-br from-[#0B5E53] to-[#08423B]',
                subtitle: `${item.total} AC courts`,
              },
              futsal: {
                bg: 'bg-gradient-to-br from-[#166534] to-[#0F4724]',
                subtitle: `${item.indoorCount} indoor, ${item.outdoorCount} outdoor`,
              },
              tennis: {
                bg: 'bg-gradient-to-br from-[#1D4ED8] to-[#132D52]',
                subtitle: `${item.total} hardcourts`,
              },
              padel: {
                bg: 'bg-gradient-to-br from-[#4338CA] to-[#1E1B4B]',
                subtitle: `${item.total} glass courts`,
              },
            };
            const theme = surfaceThemes[item.sport] ?? surfaceThemes.badminton;
            const metaText =
              item.maintOrClosed > 0
                ? `${theme.subtitle} · ${item.maintOrClosed} under maintenance`
                : `${theme.subtitle} · ${formatTime24To12(item.openTime)} – ${formatTime24To12(item.closeTime)}`;

            return (
              <div
                key={item.sport}
                className="bg-white border border-[#DDE4EE] rounded-xl overflow-hidden flex flex-col justify-between transition-all duration-200 hover:-translate-y-0.5 hover:border-[#0B1F3A]/35 hover:shadow-md"
              >
                <div>
                  {/* Court Line Blueprint Header */}
                  <div
                    className={`relative h-36 px-5 py-4 flex items-center justify-center overflow-hidden shadow-[inset_0_-10px_24px_rgba(0,0,0,0.16)] ${theme.bg}`}
                  >
                    <PitchMarkings
                      sport={item.sport}
                      className="w-full h-full text-white/90 pointer-events-none"
                    />
                  </div>

                  {/* Details Body */}
                  <div className="p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display text-2xl font-extrabold uppercase tracking-tight text-[#0B1F3A] leading-none">
                        {sportLabel(item.sport)}
                      </h3>
                      <span className="text-slate-400 shrink-0" aria-hidden="true">
                        <SportIcon sport={item.sport} className="w-4 h-4" />
                      </span>
                    </div>

                    <p className="text-xs text-slate-500 leading-snug">{metaText}</p>

                    <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                      <div className="inline-flex items-baseline whitespace-nowrap">
                        {item.maxPrice > item.minPrice && (
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mr-1">
                            From
                          </span>
                        )}
                        <span className="text-lg font-extrabold tracking-tight text-[#0B1F3A] tabular-nums">
                          {item.minPrice.toLocaleString('en-US')}
                        </span>
                        <span className="text-[10px] font-semibold uppercase text-slate-500 ml-1">
                          MMK/hr
                        </span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                          item.freeSlots > 5
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : item.freeSlots > 0
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                        }`}
                      >
                        {item.freeSlots} {item.freeSlots === 1 ? 'slot' : 'slots'} free
                      </span>
                    </div>
                  </div>
                </div>

                <div className="px-5 pb-5">
                  <button
                    type="button"
                    onClick={() => onNavigate(bookTarget)}
                    className="w-full min-h-[42px] px-4 py-2 rounded-lg bg-[#0B1F3A] hover:bg-[#132D52] text-[#C6FF00] text-xs font-bold uppercase tracking-wide flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>Book {sportLabel(item.sport)}</span>
                    <span aria-hidden="true">→</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* How It Works */}
      <section className="bg-white border-y border-[#DDE4EE] py-14">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6">
          <h2 className="font-display text-3xl sm:text-4xl font-extrabold uppercase text-[#0B1F3A] mb-8">
            How Booking Works
          </h2>
          <div className="grid md:grid-cols-3 gap-8">
            <div className="space-y-2">
              <div className="font-mono-num text-sm font-bold text-[#FF6B1A]">01. Choose Sport &amp; Date</div>
              <h3 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                Search Live Slot Grid
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Pick Badminton, Futsal, Tennis, or Padel. Free hours appear in electric lime;
                booked or coached class hours are blocked automatically.
              </p>
            </div>
            <div className="space-y-2">
              <div className="font-mono-num text-sm font-bold text-[#FF6B1A]">02. Lock Your Slot</div>
              <h3 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                Zero Double-Bookings
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Every reservation runs inside an atomic database transaction so two players or
                walk-in reception staff can never claim the same court hour.
              </p>
            </div>
            <div className="space-y-2">
              <div className="font-mono-num text-sm font-bold text-[#FF6B1A]">03. Pay at Reception</div>
              <h3 className="font-display text-2xl font-bold uppercase text-[#0B1F3A]">
                Auto Member Discounts
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Active members receive 15%–25% off automatically. Non-members book at standard MMK
                hourly rates and settle at the front desk.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Class Timetable Preview */}
      <section className="max-w-[1280px] mx-auto px-4 sm:px-6 py-14">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
          <div>
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold uppercase text-[#0B1F3A]">
              Upcoming Training Classes
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              Group coaching sessions block their assigned court automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/classes')}
            className="text-sm font-semibold text-[#0B1F3A] underline underline-offset-4 hover:text-[#FF6B1A] cursor-pointer"
          >
            All Scheduled Classes
          </button>
        </div>

        <div className="grid md:grid-cols-3 gap-5">
          {classes.slice(0, 3).map((cls) => {
            const enrolled = cls.enrolled_count ?? 0;
            const pct = Math.min(100, Math.round((enrolled / cls.max_places) * 100));
            const isFull = enrolled >= cls.max_places;
            return (
              <div
                key={cls.id}
                className="bg-white border border-[#DDE4EE] rounded-lg p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="text-xs text-slate-500 font-medium">
                    {sportLabel(cls.sport_type)} <span aria-hidden="true">·</span> {cls.court_name}
                  </div>
                  <h3 className="font-display text-2xl font-bold uppercase text-[#0B1F3A] leading-tight">
                    {cls.title}
                  </h3>
                  <p className="text-xs text-slate-600">
                    {cls.coach_name} <span aria-hidden="true">·</span>{' '}
                    <span className="font-mono-num">
                      {cls.start_time.slice(0, 16)}–{cls.end_time.slice(11, 16)}
                    </span>
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono-num font-semibold text-[#0B1F3A]">
                      {enrolled} / {cls.max_places} places filled
                    </span>
                    <span className="font-mono-num font-bold text-[#0B1F3A]">
                      {formatMMK(cls.price)}
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${isFull ? 'bg-[#EF4444]' : 'bg-[#22C55E]'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Membership Plans & Opening Hours */}
      <section className="bg-[#0B1F3A] text-white py-16 clip-diagonal-top">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 space-y-12">
          <div>
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold uppercase text-white">
              Optional Membership Plans
            </h2>
            <p className="text-sm text-slate-300 mt-1">
              Play pay-as-you-go anytime, or save on every court booking with a complex pass.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {plans.map((plan) => (
              <div
                key={plan.id}
                className="bg-[#132D52] border border-white/15 rounded-lg p-6 flex flex-col justify-between gap-5"
              >
                <div className="space-y-2">
                  <div className="font-mono-num text-xs font-semibold text-[#C6FF00]">
                    {plan.duration_days} DAYS · {plan.discount_pct}% COURT DISCOUNT
                  </div>
                  <h3 className="font-display text-2xl font-bold uppercase text-white">
                    {plan.name}
                  </h3>
                  <p className="text-sm text-slate-300">{plan.description}</p>
                </div>
                <div className="pt-4 border-t border-white/10 flex items-baseline justify-between">
                  <span className="font-mono-num text-2xl font-bold text-white">
                    {formatMMK(plan.price)}
                  </span>
                  <span className="text-xs text-slate-300">Assign at reception</span>
                </div>
              </div>
            ))}
          </div>

          <div className="pt-8 border-t border-white/15 grid sm:grid-cols-3 gap-6 text-sm text-slate-300">
            <div>
              <div className="font-semibold text-white mb-1">Location</div>
              <p>{complexInfo.address}</p>
            </div>
            <div>
              <div className="font-semibold text-white mb-1">Opening Hours</div>
              <p className="font-mono-num">{complexInfo.hours}</p>
            </div>
            <div>
              <div className="font-semibold text-white mb-1">Reception &amp; Phone Bookings</div>
              <p className="font-mono-num">{complexInfo.phone}</p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
