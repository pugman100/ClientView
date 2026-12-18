/**
 * Bracket stacking.
 *
 * Frames are sorted by capture time. A new stack starts when any of these is true:
 *  1. more than 2 seconds have passed since the previous frame ended (see allowedGapMs:
 *     a long exposure counts from the end of the exposure, plus the camera's
 *     long-exposure noise reduction);
 *  2. the focal length, aperture or orientation changes;
 *  3. the EV value repeats within the current stack (the exposure sequence restarted);
 *  4. the camera's bracket frame number does not increase, where it is present.
 *
 * This module is pure (no DOM) so it can be unit tested.
 */

export interface StackFrame {
  id: string;
  /** File name, used as a tie-breaker and for display. */
  name: string;
  /** Capture time in ms (DateTimeOriginal + SubSecTimeOriginal), or null if unknown. */
  time: number | null;
  /** Exposure compensation in EV, or null if unknown. */
  ev: number | null;
  focalLength: number | null;
  fNumber: number | null;
  orientation: number | null;
  /** Shutter time in seconds (ExposureTime), when known. */
  exposureTime?: number | null;
  /** Camera bracket frame number where the camera writes one. */
  bracketFrame?: number | null;
}

export type StackSizeSetting = 'auto' | 3 | 5 | 7 | 'none';

/** What the photographer chose for an irregular stack. */
export type IrregularChoice = 'keep' | 'split';

export interface Stack<F extends StackFrame = StackFrame> {
  /** Stable id: the id of the first frame. */
  id: string;
  /** 1-based position in the shoot. */
  number: number;
  /** Frames in capture order. */
  frames: F[];
  /** The frame shown on top: the 0 EV frame, else the middle exposure. */
  cover: F;
  /** True when cover is a real 0 EV frame. */
  coverIsZeroEv: boolean;
  /** Stack size differs from the expected size (and is not a single frame). */
  irregular: boolean;
  /** Lowest and highest EV in the stack, when known. */
  evMin: number | null;
  evMax: number | null;
}

export interface StackResult<F extends StackFrame = StackFrame> {
  stacks: Stack<F>[];
  /** The stack size that was expected (resolved from the setting). */
  expectedSize: number | null;
  fileCount: number;
  bracketCount: number;
  singleCount: number;
}

export const MAX_GAP_MS = 2000;
/** From this shutter time up, cameras may run long-exposure noise reduction. */
export const LONG_EXPOSURE_S = 1;

/**
 * Longest allowed pause between the capture time of `prev` and of the next frame.
 * Capture time is when the exposure starts, so the gap is counted from the end of the
 * exposure. From 1 s up, cameras with long-exposure noise reduction then take a dark
 * frame as long as the exposure itself before the next shot, so that time is allowed too.
 */
export function allowedGapMs(prev: StackFrame): number {
  const t = prev.exposureTime;
  if (t == null || !(t > 0)) return MAX_GAP_MS;
  const exposureMs = t * 1000;
  return MAX_GAP_MS + (t >= LONG_EXPOSURE_S ? 2 * exposureMs : exposureMs);
}
const EV_EPSILON = 0.01;

function sameNumber(a: number | null | undefined, b: number | null | undefined, eps = 0.001): boolean {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return Math.abs(a - b) < eps;
}

export function compareFrames(a: StackFrame, b: StackFrame): number {
  if (a.time != null && b.time != null && a.time !== b.time) return a.time - b.time;
  if (a.time == null && b.time != null) return 1;
  if (a.time != null && b.time == null) return -1;
  return a.name.localeCompare(b.name, undefined, { numeric: true });
}

export type SplitKind = 'no-time' | 'gap' | 'focal' | 'aperture' | 'orientation' | 'no-ev' | 'ev-repeat' | 'bracket';

export interface SplitReason {
  kind: SplitKind;
  /** Plain-language explanation, shown on the image so the photographer can see why. */
  text: string;
  /** For 'gap': seconds between the end of the previous exposure and this frame. */
  seconds?: number;
}

const fmtNum = (n: number | null | undefined) => (n == null ? '?' : String(Math.round(n * 10) / 10));

/** Why `next` does not join the stack built so far, or null when it joins. */
export function splitReason(current: StackFrame[], next: StackFrame): SplitReason | null {
  if (current.length === 0) return null;
  const prev = current[current.length - 1];

  // 1. time gap (unknown time never joins a stack)
  if (prev.time == null || next.time == null) {
    return { kind: 'no-time', text: 'No capture time in the file' };
  }
  if (next.time - prev.time > allowedGapMs(prev)) {
    const ended = prev.time + (prev.exposureTime ?? 0) * 1000;
    const seconds = Math.max(0, (next.time - ended) / 1000);
    return { kind: 'gap', seconds, text: `${seconds.toFixed(1)} s after the previous frame ended` };
  }

  // 2. camera settings change
  if (!sameNumber(prev.focalLength, next.focalLength)) {
    return { kind: 'focal', text: `Focal length changed (${fmtNum(prev.focalLength)} → ${fmtNum(next.focalLength)} mm)` };
  }
  if (!sameNumber(prev.fNumber, next.fNumber)) {
    return { kind: 'aperture', text: `Aperture changed (f/${fmtNum(prev.fNumber)} → f/${fmtNum(next.fNumber)})` };
  }
  if ((prev.orientation ?? 1) !== (next.orientation ?? 1)) {
    return { kind: 'orientation', text: 'Orientation changed' };
  }

  // 3. EV repeats within the stack. Without EV data we cannot tell frames apart: no stacking.
  if (next.ev == null || prev.ev == null) {
    return { kind: 'no-ev', text: 'No exposure compensation in the file' };
  }
  if (current.some((f) => f.ev != null && Math.abs(f.ev - next.ev!) < EV_EPSILON)) {
    return { kind: 'ev-repeat', text: `EV ${formatEv(next.ev)} is already in the previous stack` };
  }

  // 4. bracket frame number must increase where present
  if (prev.bracketFrame != null && next.bracketFrame != null && next.bracketFrame <= prev.bracketFrame) {
    return { kind: 'bracket', text: 'Bracket frame number restarted' };
  }
  return null;
}

/** Should `next` start a new stack, given the stack built so far? */
export function startsNewStack(current: StackFrame[], next: StackFrame): boolean {
  return splitReason(current, next) !== null;
}

/** Group sorted frames into raw groups using the rules above. */
export function groupFrames<F extends StackFrame>(frames: F[]): F[][] {
  const sorted = [...frames].sort(compareFrames);
  const groups: F[][] = [];
  let current: F[] = [];
  for (const f of sorted) {
    if (startsNewStack(current, f)) {
      groups.push(current);
      current = [];
    }
    current.push(f);
  }
  if (current.length) groups.push(current);
  return groups;
}

/** Most common group size above 1; ties go to the size seen first. 5 when there is none. */
export function autoStackSize(groups: { length: number }[]): number {
  const counts = new Map<number, number>();
  for (const g of groups) {
    if (g.length > 1) counts.set(g.length, (counts.get(g.length) ?? 0) + 1);
  }
  let best = 5;
  let bestCount = 0;
  for (const [size, count] of counts) {
    if (count > bestCount) {
      best = size;
      bestCount = count;
    }
  }
  return best;
}

/** The frame shown on top: 0 EV if present, else the middle exposure. */
export function pickCover<F extends StackFrame>(frames: F[]): { cover: F; isZero: boolean } {
  const zero = frames.find((f) => f.ev != null && Math.abs(f.ev) < EV_EPSILON);
  if (zero) return { cover: zero, isZero: true };
  const byEv = frames.every((f) => f.ev != null) ? [...frames].sort((a, b) => a.ev! - b.ev!) : frames;
  return { cover: byEv[Math.floor((byEv.length - 1) / 2)], isZero: false };
}

function makeStack<F extends StackFrame>(frames: F[], number: number, expected: number | null): Stack<F> {
  const { cover, isZero } = pickCover(frames);
  const evs = frames.map((f) => f.ev).filter((e): e is number => e != null);
  return {
    id: frames[0].id,
    number,
    frames,
    cover,
    coverIsZeroEv: isZero,
    irregular: expected != null && frames.length > 1 && frames.length !== expected,
    evMin: evs.length ? Math.min(...evs) : null,
    evMax: evs.length ? Math.max(...evs) : null,
  };
}

/**
 * Build the stacks for a shoot.
 * @param choices what the photographer chose for irregular stacks, keyed by stack id.
 */
export function buildStacks<F extends StackFrame>(
  frames: F[],
  setting: StackSizeSetting = 'auto',
  choices: Record<string, IrregularChoice> = {},
): StackResult<F> {
  let groups: F[][];
  let expected: number | null;
  if (setting === 'none') {
    groups = [...frames].sort(compareFrames).map((f) => [f]);
    expected = null;
  } else {
    groups = groupFrames(frames);
    expected = setting === 'auto' ? autoStackSize(groups) : setting;
  }

  // Apply "split into single images" for irregular stacks.
  const finalGroups: F[][] = [];
  for (const g of groups) {
    const irregular = expected != null && g.length > 1 && g.length !== expected;
    if (irregular && choices[g[0].id] === 'split') finalGroups.push(...g.map((f) => [f]));
    else finalGroups.push(g);
  }

  const stacks = finalGroups.map((g, i) => {
    const s = makeStack(g, i + 1, expected);
    // A kept irregular stack is no longer flagged.
    if (s.irregular && choices[s.id] === 'keep') s.irregular = false;
    return s;
  });
  const bracketCount = stacks.filter((s) => s.frames.length > 1).length;
  return {
    stacks,
    expectedSize: expected,
    fileCount: frames.length,
    bracketCount,
    singleCount: stacks.length - bracketCount,
  };
}

/** Format an EV value like "−2", "+1.3", "0". */
export function formatEv(ev: number | null): string {
  if (ev == null) return '?';
  const r = Math.round(ev * 10) / 10;
  if (r === 0) return '0';
  const s = Number.isInteger(r) ? String(Math.abs(r)) : Math.abs(r).toFixed(1);
  return (r < 0 ? '\u2212' : '+') + s;
}

export function summaryLine(r: StackResult, setting: StackSizeSetting): string {
  const files = `${r.fileCount} ${r.fileCount === 1 ? 'file' : 'files'}`;
  if (setting === 'none') return `${files} · no grouping — each file is its own image`;
  const images = `${r.stacks.length} ${r.stacks.length === 1 ? 'image' : 'images'}`;
  const b = `${r.bracketCount} bracket ${r.bracketCount === 1 ? 'stack' : 'stacks'}`;
  const s = `${r.singleCount} single ${r.singleCount === 1 ? 'image' : 'images'}`;
  return `${files} → ${images} (${b}, ${s})`;
}
