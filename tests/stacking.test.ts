import { describe, expect, it } from 'vitest';
import {
  autoStackSize, buildStacks, formatEv, groupFrames, pickCover, splitReason, StackFrame, summaryLine,
} from '../src/lib/stacking';

let counter = 0;
function frame(t: number, ev: number | null, extra: Partial<StackFrame> = {}): StackFrame {
  counter++;
  return {
    id: `f${counter}`,
    name: `IMG_${String(counter).padStart(4, '0')}.CR3`,
    time: t,
    ev,
    focalLength: 24,
    fNumber: 8,
    orientation: 1,
    ...extra,
  };
}

/** A 5-frame bracket starting at t (ms), 300 ms apart, camera order 0, -2, -1, +1, +2. */
function bracket(t: number, evs = [0, -2, -1, 1, 2], extra: Partial<StackFrame> = {}): StackFrame[] {
  return evs.map((ev, i) => frame(t + i * 300, ev, extra));
}

describe('grouping rules', () => {
  it('groups a 5-frame bracket', () => {
    const groups = groupFrames(bracket(0));
    expect(groups.map((g) => g.length)).toEqual([5]);
  });

  it('sorts by capture time before grouping', () => {
    const b = bracket(0);
    const groups = groupFrames([b[3], b[0], b[4], b[1], b[2]]);
    expect(groups[0].map((f) => f.id)).toEqual(b.map((f) => f.id));
  });

  it('starts a new stack after more than 2 seconds', () => {
    const a = frame(0, -2);
    const b = frame(2000, 0); // exactly 2 s: same stack
    const c = frame(4001, 2); // 2.001 s later: new stack
    expect(groupFrames([a, b, c]).map((g) => g.length)).toEqual([2, 1]);
  });

  it('counts the gap from the end of a long exposure', () => {
    // A 5-frame bracket at 1/4 s ... 4 s: each frame starts when the previous one has ended.
    const shutter = [0.25, 0.5, 1, 2, 4];
    let t = 0;
    const frames = shutter.map((s, i) => {
      const f = frame(t, i - 2, { exposureTime: s });
      t += s * 1000 + 500; // exposure + 0.5 s
      return f;
    });
    expect(groupFrames(frames).map((g) => g.length)).toEqual([5]);
  });

  it('allows for long-exposure noise reduction', () => {
    // 8 s exposure, then 8 s dark frame, then the next exposure 1 s later.
    const a = frame(0, 2, { exposureTime: 8 });
    const b = frame(17_000, 0, { exposureTime: 0.5 });
    expect(groupFrames([a, b]).length).toBe(1);
    // ...but a real pause after that still starts a new stack.
    const c = frame(20_000, 0, { exposureTime: 8 });
    expect(groupFrames([a, c]).length).toBe(2);
  });

  it('keeps the plain 2-second rule for short or unknown shutter times', () => {
    expect(groupFrames([frame(0, -1, { exposureTime: 1 / 125 }), frame(2100, 0)]).length).toBe(2);
    expect(groupFrames([frame(0, -1, { exposureTime: null }), frame(2100, 0)]).length).toBe(2);
  });

  it('starts a new stack when focal length, aperture or orientation changes', () => {
    expect(groupFrames([frame(0, -1), frame(300, 0, { focalLength: 35 })]).length).toBe(2);
    expect(groupFrames([frame(0, -1), frame(300, 0, { fNumber: 11 })]).length).toBe(2);
    expect(groupFrames([frame(0, -1), frame(300, 0, { orientation: 6 })]).length).toBe(2);
  });

  it('starts a new stack when the EV repeats (sequence restarted)', () => {
    // Two brackets shot back to back with no pause.
    const frames = [...bracket(0, [-1, 0, 1]), ...bracket(900, [-1, 0, 1])];
    expect(groupFrames(frames).map((g) => g.length)).toEqual([3, 3]);
  });

  it('starts a new stack when the bracket frame number does not increase', () => {
    const frames = [
      frame(0, -1, { bracketFrame: 1 }),
      frame(300, 0, { bracketFrame: 2 }),
      frame(600, 1, { bracketFrame: 1 }),
    ];
    expect(groupFrames(frames).map((g) => g.length)).toEqual([2, 1]);
  });

  it('never stacks frames with unknown time or EV', () => {
    expect(groupFrames([frame(0, 0), { ...frame(100, 1), time: null }]).length).toBe(2);
    expect(groupFrames([frame(0, null), frame(100, null)]).length).toBe(2);
  });
});

describe('why a frame was not stacked', () => {
  it('explains each rule in plain words', () => {
    const a = frame(0, -1, { exposureTime: 0.5 });
    expect(splitReason([a], frame(400, 0))).toBe(null);
    expect(splitReason([a], { ...frame(300, 0), time: null })?.kind).toBe('no-time');
    expect(splitReason([a], frame(300, null))?.text).toBe('No exposure compensation in the file');
    expect(splitReason([a], frame(300, 0, { focalLength: 35 }))?.text).toBe('Focal length changed (24 → 35 mm)');
    expect(splitReason([a], frame(300, 0, { fNumber: 11 }))?.text).toBe('Aperture changed (f/8 → f/11)');
    const gap = splitReason([a], frame(4000, 0))!;
    expect(gap.kind).toBe('gap');
    expect(gap.text).toBe('3.5 s after the previous frame ended');
    expect(splitReason([a], frame(300, -1))?.kind).toBe('ev-repeat');
  });
});

describe('stack size', () => {
  it('automatic uses the most common size above 1', () => {
    expect(autoStackSize([{ length: 3 }, { length: 3 }, { length: 5 }, { length: 1 }])).toBe(3);
  });

  it('automatic falls back to 5', () => {
    expect(autoStackSize([{ length: 1 }, { length: 1 }])).toBe(5);
    expect(autoStackSize([])).toBe(5);
  });

  it('flags irregular stacks and lets them be kept or split', () => {
    const full = bracket(0);
    const short = bracket(10_000, [0, -2, -1, 1]);
    const single = [frame(20_000, 0)];
    const frames = [...full, ...bracket(5000), ...short, ...single];

    const r = buildStacks(frames, 'auto');
    expect(r.expectedSize).toBe(5);
    expect(r.stacks.map((s) => s.frames.length)).toEqual([5, 5, 4, 1]);
    expect(r.stacks.map((s) => s.irregular)).toEqual([false, false, true, false]);

    const irregularId = r.stacks[2].id;
    const kept = buildStacks(frames, 'auto', { [irregularId]: 'keep' });
    expect(kept.stacks[2].irregular).toBe(false);
    expect(kept.stacks.length).toBe(4);

    const split = buildStacks(frames, 'auto', { [irregularId]: 'split' });
    expect(split.stacks.map((s) => s.frames.length)).toEqual([5, 5, 1, 1, 1, 1, 1]);
    expect(split.stacks.map((s) => s.number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('a fixed size changes what counts as irregular', () => {
    const frames = [...bracket(0, [-1, 0, 1]), ...bracket(5000, [-1, 0, 1])];
    expect(buildStacks(frames, 3).stacks.every((s) => !s.irregular)).toBe(true);
    expect(buildStacks(frames, 5).stacks.every((s) => s.irregular)).toBe(true);
  });

  it('no grouping makes every file its own image', () => {
    const frames = [...bracket(0), frame(9000, 0)];
    const r = buildStacks(frames, 'none');
    expect(r.stacks.length).toBe(6);
    expect(r.stacks.every((s) => !s.irregular)).toBe(true);
    expect(summaryLine(r, 'none')).toBe('6 files · no grouping — each file is its own image');
  });
});

describe('cover frame', () => {
  it('puts the 0 EV frame on top', () => {
    const b = bracket(0, [-2, -1, 0, 1, 2]);
    const { cover, isZero } = pickCover(b);
    expect(cover.ev).toBe(0);
    expect(isZero).toBe(true);
  });

  it('uses the middle exposure when there is no 0 EV frame', () => {
    const b = bracket(0, [1, -0.7, 0.3, -1.7]);
    const { cover, isZero } = pickCover(b);
    expect(isZero).toBe(false);
    expect(cover.ev).toBe(-0.7);
  });
});

describe('summary', () => {
  it('describes files, images, stacks and singles', () => {
    const frames = [...bracket(0), ...bracket(5000), frame(10_000, 0)];
    const r = buildStacks(frames, 'auto');
    expect(summaryLine(r, 'auto')).toBe('11 files → 3 images (2 bracket stacks, 1 single image)');
    expect(r.stacks[0].evMin).toBe(-2);
    expect(r.stacks[0].evMax).toBe(2);
  });

  it('formats EV values', () => {
    expect(formatEv(-2)).toBe('\u22122');
    expect(formatEv(0)).toBe('0');
    expect(formatEv(1 / 3)).toBe('+0.3');
    expect(formatEv(-0.0001)).toBe('0');
  });
});
