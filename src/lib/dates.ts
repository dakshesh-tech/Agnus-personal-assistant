export function getTodayInTimezone(timeZone: string, now: Date = new Date()): string {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function getPreviousDateStr(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function getNextDateStr(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function getDayOfWeek(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  return d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
}

export function formatJournalDateHeading(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  return d.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatShortDate(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatMessageTime(timestampMs: number, timeZone: string): string {
  try {
    return new Date(timestampMs).toLocaleTimeString('en-US', {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return new Date(timestampMs).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    });
  }
}

export function getMonthLabel(year: number, monthIndex: number): string {
  const d = new Date(Date.UTC(year, monthIndex, 15));
  return d.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
}

export function getMonthGridCells(year: number, monthIndex: number): Array<{ date: string | null; day: number | null }> {
  const firstDay = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay(); // 0 = Sun
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cells: Array<{ date: string | null; day: number | null }> = [];

  for (let i = 0; i < firstDay; i++) {
    cells.push({ date: null, day: null });
  }
  const mm = String(monthIndex + 1).padStart(2, '0');
  for (let day = 1; day <= daysInMonth; day++) {
    const dd = String(day).padStart(2, '0');
    cells.push({ date: `${year}-${mm}-${dd}`, day });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ date: null, day: null });
  }
  return cells;
}

/**
 * Computes milliseconds remaining until the next 00:00:05 local midnight in the given timezone.
 */
export function getMsUntilNextMidnight(timeZone: string): number {
  const now = new Date();
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
    const h = Number(parts.hour === '24' ? '0' : parts.hour);
    const m = Number(parts.minute);
    const s = Number(parts.second);
    const elapsedSec = h * 3600 + m * 60 + s;
    const remainingSec = Math.max(5, 86400 - elapsedSec + 5);
    return remainingSec * 1000;
  } catch {
    return 60 * 60 * 1000;
  }
}
