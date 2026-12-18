import { describe, expect, it } from 'vitest';
import {
  formatCaptureTime, formatSession, fromInputValue, splitSessions, toInputValue,
} from '../src/lib/timerange';

const at = (hms: string, day = '2026-12-18') => Date.parse(`${day}T${hms}Z`);

describe('sessions', () => {
  it('splits shooting into jobs at long breaks', () => {
    const times = [at('09:00:00'), at('09:10:00'), at('09:29:00'), at('11:00:00'), at('11:05:30'), null, at('15:00:00')];
    const s = splitSessions(times);
    expect(s.map((x) => [x.first, x.last])).toEqual([[0, 2], [3, 4], [6, 6]]);
    expect(formatSession(s[0])).toBe('18 Dec 09:00–09:29');
    expect(formatSession(s[1])).toBe('18 Dec 11:00–11:05');
    expect(formatSession(splitSessions([at('11:30:00'), at('11:30:40')])[0])).toBe('18 Dec 11:30');
  });

  it('shows both days when a job crosses midnight', () => {
    const s = splitSessions([at('23:50:00'), at('00:05:00', '2026-12-19')]);
    expect(s).toHaveLength(1);
    expect(formatSession(s[0])).toBe('18 Dec 23:50 – 19 Dec 00:05');
  });
});

describe('formatting', () => {
  it('shows the camera time exactly as written', () => {
    expect(formatCaptureTime(at('10:02:31'))).toBe('18 Dec 2026 · 10:02:31');
    expect(formatCaptureTime(null)).toBe('No capture time');
  });

  it('round-trips the from/to inputs', () => {
    const t = at('10:02:31') + 450;
    expect(toInputValue(t)).toBe('2026-12-18T10:02:31');
    expect(fromInputValue('2026-12-18T10:02:31')).toBe(at('10:02:31'));
    expect(fromInputValue('2026-12-18T10:02')).toBe(at('10:02:00'));
    expect(fromInputValue('')).toBe(null);
  });
});
