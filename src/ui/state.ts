import type { Shot } from '../lib/files';
import type { PhotoMeta } from '../lib/metadata';
import type { IrregularChoice, StackFrame, StackResult, StackSizeSetting, Stack } from '../lib/stacking';
import type { ColorLabel, Tags } from '../lib/xmp';

export type SaveStatus = 'clean' | 'pending' | 'saving' | 'saved' | 'local' | 'error';

export interface Photo extends StackFrame {
  shot: Shot;
  meta: PhotoMeta;
  tags: Tags;
  save: SaveStatus;
}

export type PhotoStack = Stack<Photo>;

export interface Filter {
  minRating: number;
  label: ColorLabel | 'none' | null;
  /** Capture time range (camera clock, see timerange.ts), inclusive. */
  from: number | null;
  to: number | null;
  /** "Show only these": a fixed set of stack ids. */
  onlyIds: Set<string> | null;
}

export interface AppState {
  cardName: string | null;
  root: FileSystemDirectoryHandle | null;
  writable: boolean;
  photos: Photo[];
  setting: StackSizeSetting;
  choices: Record<string, IrregularChoice>;
  result: StackResult<Photo> | null;
  /** Stacks currently shown (after filtering). */
  visible: PhotoStack[];
  selection: Set<string>;
  anchor: string | null;
  focus: string | null;
  filter: Filter;
  embedInJpeg: boolean;
}

export const state: AppState = {
  cardName: null,
  root: null,
  writable: false,
  photos: [],
  setting: (localStorage.getItem('cv.setting') as StackSizeSetting | null) ?? 'auto',
  choices: {},
  result: null,
  visible: [],
  selection: new Set(),
  anchor: null,
  focus: null,
  filter: { minRating: 0, label: null, from: null, to: null, onlyIds: null },
  embedInJpeg: localStorage.getItem('cv.embedInJpeg') !== 'false',
};

/** The tags shown for a stack: those of its top (0 EV) frame. */
export function stackTags(s: PhotoStack): Tags {
  return s.cover.tags;
}
