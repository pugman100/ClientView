/**
 * Capture times are camera clock times stored as if they were UTC (see metadata.ts),
 * so everything here formats and parses in UTC to show exactly what the camera wrote.
 */

/** A run of shooting with no break longer than `gap`: usually one job. */
export interface Session {
  start: number;
  end: number;
  /** Indexes into the sorted list passed to splitSessions (inclusive). */
  first: number;
  last: number;
}

export const SESSION_GAP_MS = 20 * 60 * 1000;

/** Split sorted capture times into sessions wherever there is a break longer than `gap`. */
export function splitSessions(times: (number | null)[], gap = SESSION_GAP_MS): Session[] {
  const out: Session[] = [];
  let cur: Session | null = null;
  times.forEach((t, i) => {
    if (t == null) return;
    if (cur && t - cur.end <= gap) {
      cur.end = t;
      cur.last = i;
    } else {
      cur = { start: t, end: t, first: i, last: i };
      out.push(cur);
    }
  });
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDate(t: number): string {
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function formatTime(t: number, seconds = true): string {
  const d = new Date(t);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${seconds ? ':' + pad(d.getUTCSeconds()) : ''}`;
}

/** "18 Dec 2026 · 10:02:31" */
export function formatCaptureTime(t: number | null): string {
  return t == null ? 'No capture time' : `${formatDate(t)} · ${formatTime(t)}`;
}

/** "18 Dec 10:02–10:47", with the end date when the session crosses midnight. */
export function formatSession(s: Session): string {
  const sameDay = formatDate(s.start) === formatDate(s.end);
  const startDay = formatDate(s.start).replace(/ \d{4}$/, '');
  const endDay = formatDate(s.end).replace(/ \d{4}$/, '');
  if (sameDay && formatTime(s.start, false) === formatTime(s.end, false)) {
    return `${startDay} ${formatTime(s.start, false)}`;
  }
  return sameDay
    ? `${startDay} ${formatTime(s.start, false)}–${formatTime(s.end, false)}`
    : `${startDay} ${formatTime(s.start, false)} – ${endDay} ${formatTime(s.end, false)}`;
}

/** Value for <input type="datetime-local" step="1">. */
export function toInputValue(t: number): string {
  return new Date(t - (t % 1000)).toISOString().slice(0, 19);
}

/** Parse an <input type="datetime-local"> value; null when empty or invalid. */
export function fromInputValue(v: string): number | null {
  if (!v) return null;
  const t = Date.parse(v.length === 16 ? `${v}:00Z` : `${v}Z`);
  return Number.isNaN(t) ? null : t;
}
