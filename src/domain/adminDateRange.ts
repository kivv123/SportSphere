export type ReportPeriod = 'daily' | 'monthly' | 'yearly';

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function addDaysToIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

export function shiftReferenceDate(
  dateStr: string,
  period: ReportPeriod,
  direction: -1 | 1
): string {
  const stepDays = period === 'daily' ? 1 : period === 'yearly' ? 365 : 30;
  return addDaysToIsoDate(dateStr, direction * stepDays);
}

export function readDateQueryParam(search: string, fallbackDate: string): string {
  const params = new URLSearchParams(search);
  const candidate = (params.get('date') ?? '').trim();
  return isValidIsoDate(candidate) ? candidate : fallbackDate;
}

export function buildSearchWithDateParam(search: string, date: string): string {
  const params = new URLSearchParams(search);
  if (isValidIsoDate(date)) {
    params.set('date', date);
  } else {
    params.delete('date');
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

export function formatPeriodWindowSummary(period: ReportPeriod, refDate: string): string {
  if (!isValidIsoDate(refDate)) return refDate;
  if (period === 'daily') {
    return `Single day · ${refDate}`;
  }
  if (period === 'yearly') {
    const start = addDaysToIsoDate(refDate, -364);
    return `${start} to ${refDate}`;
  }
  const start = addDaysToIsoDate(refDate, -29);
  return `${start} to ${refDate}`;
}

export interface KpiTrendInfo {
  text: string;
  direction: 'up' | 'down' | 'flat';
  tone: 'positive' | 'negative' | 'neutral';
}

export function periodComparisonPhrase(period: ReportPeriod): string {
  if (period === 'daily') return 'from yesterday';
  if (period === 'yearly') return 'from last year';
  return 'from last month';
}

export function computeKpiTrend(
  current: number,
  previous: number,
  period: ReportPeriod,
  options?: { unit?: 'pct' | 'pts'; lowerIsBetter?: boolean }
): KpiTrendInfo {
  const unit = options?.unit ?? 'pct';
  const lowerIsBetter = options?.lowerIsBetter ?? false;
  const suffix = periodComparisonPhrase(period);

  if (unit === 'pts') {
    const diffPts = Math.round((current - previous) * 10) / 10;
    if (Math.abs(diffPts) < 0.05) {
      return { text: `0 pts ${suffix}`, direction: 'flat', tone: 'neutral' };
    }
    const direction = diffPts > 0 ? 'up' : 'down';
    const sign = diffPts > 0 ? '+' : '';
    const tone = lowerIsBetter
      ? direction === 'up'
        ? 'negative'
        : 'positive'
      : direction === 'up'
        ? 'positive'
        : 'negative';
    return { text: `${sign}${diffPts} pts ${suffix}`, direction, tone };
  }

  if (previous === 0 && current === 0) {
    return { text: `0% ${suffix}`, direction: 'flat', tone: 'neutral' };
  }
  if (previous === 0 && current > 0) {
    return {
      text: `New ${suffix}`,
      direction: 'up',
      tone: lowerIsBetter ? 'negative' : 'positive',
    };
  }

  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) {
    return { text: `0% ${suffix}`, direction: 'flat', tone: 'neutral' };
  }
  const direction = pct > 0 ? 'up' : 'down';
  const sign = pct > 0 ? '+' : '';
  const tone = lowerIsBetter
    ? direction === 'up'
      ? 'negative'
      : 'positive'
    : direction === 'up'
      ? 'positive'
      : 'negative';

  return { text: `${sign}${pct}% ${suffix}`, direction, tone };
}

