/**
 * Reading the card: a folder picked with the File System Access API (read/write, Chrome,
 * Edge, Opera, Android Chrome), or files picked with a plain <input type=file> (Safari,
 * iPad, Firefox: read only).
 *
 * Files sharing a folder and base name (IMG_0001.CR3 + IMG_0001.JPG + IMG_0001.xmp) are
 * one shot.
 */

export const RAW_EXTS = new Set([
  'cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'raf', 'orf', 'rw2', 'pef', 'dng',
  'srw', '3fr', 'iiq', 'x3f', 'rwl', 'erf', 'mef', 'mos', 'kdc', 'gpr',
]);
export const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'heic', 'heif', 'hif', 'tif', 'tiff', 'png', 'webp', 'avif']);

export interface CardFile {
  name: string;
  /** Path relative to the opened folder, with "/" separators. */
  path: string;
  size: number;
  lastModified: number;
  getFile(): Promise<File>;
  /** Present when the folder was opened with the File System Access API. */
  dir?: FileSystemDirectoryHandle;
}

export interface Shot {
  /** Stable key: folder + base name (lower case). */
  key: string;
  base: string;
  folder: string;
  raw?: CardFile;
  image?: CardFile;
  sidecar?: CardFile;
}

export function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i + 1).toLowerCase();
}

export function baseOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i < 0 ? name : name.slice(0, i);
}

export function isJpeg(f: CardFile | undefined): boolean {
  return !!f && ['jpg', 'jpeg'].includes(extOf(f.name));
}

/** Group card files into shots. Files that are neither RAW, image nor XMP are ignored. */
export function groupShots(files: CardFile[]): Shot[] {
  const shots = new Map<string, Shot>();
  const sidecars: CardFile[] = [];
  for (const f of files) {
    const ext = extOf(f.name);
    if (f.name.startsWith('._')) continue; // macOS resource forks on FAT cards
    if (ext === 'xmp') {
      sidecars.push(f);
      continue;
    }
    const isRaw = RAW_EXTS.has(ext);
    if (!isRaw && !IMAGE_EXTS.has(ext)) continue;
    const folder = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
    const base = baseOf(f.name);
    const key = `${folder}/${base}`.toLowerCase();
    let shot = shots.get(key);
    if (!shot) {
      shot = { key, base, folder };
      shots.set(key, shot);
    }
    if (isRaw) {
      if (!shot.raw) shot.raw = f;
    } else if (!shot.image || (isJpeg(f) && !isJpeg(shot.image))) {
      // Prefer a JPEG as the display file.
      shot.image = f;
    }
  }
  for (const x of sidecars) {
    const folder = x.path.includes('/') ? x.path.slice(0, x.path.lastIndexOf('/')) : '';
    const shot = shots.get(`${folder}/${baseOf(x.name)}`.toLowerCase());
    if (shot) shot.sidecar = x;
  }
  return [...shots.values()];
}

/** The file whose name is shown and whose tags are written: the RAW when there is one. */
export function primaryFile(s: Shot): CardFile {
  return (s.raw ?? s.image)!;
}

const SKIP_DIRS = /^(\.|\$RECYCLE\.BIN$|System Volume Information$)/i;

export async function scanDirectory(
  root: FileSystemDirectoryHandle,
  onProgress?: (count: number) => void,
): Promise<CardFile[]> {
  const out: CardFile[] = [];
  async function walk(dir: FileSystemDirectoryHandle, prefix: string, depth: number) {
    if (depth > 6) return;
    // `values()` is part of the File System Access API but missing from older DOM typings.
    for await (const entry of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
      if (SKIP_DIRS.test(entry.name)) continue;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === 'directory') {
        await walk(entry as FileSystemDirectoryHandle, path, depth + 1);
      } else {
        const ext = extOf(entry.name);
        if (!RAW_EXTS.has(ext) && !IMAGE_EXTS.has(ext) && ext !== 'xmp') continue;
        const fh = entry as FileSystemFileHandle;
        const file = await fh.getFile();
        out.push({
          name: entry.name,
          path,
          size: file.size,
          lastModified: file.lastModified,
          getFile: () => fh.getFile(),
          dir,
        });
        if (out.length % 25 === 0) onProgress?.(out.length);
      }
    }
  }
  await walk(root, '', 0);
  return out;
}

export function filesFromList(list: FileList | File[]): CardFile[] {
  return Array.from(list).map((file) => {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    const path = rel || file.name;
    return {
      name: file.name,
      path,
      size: file.size,
      lastModified: file.lastModified,
      getFile: async () => file,
    };
  });
}

export function supportsFolderAccess(): boolean {
  return typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

type PermissionHandle = FileSystemHandle & {
  queryPermission?(d: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission?(d: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
};

/** Ask for write access to the card. Returns true when granted. */
export async function ensureWritable(handle: FileSystemDirectoryHandle, ask: boolean): Promise<boolean> {
  const h = handle as PermissionHandle;
  if (!h.queryPermission) return false;
  if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
  if (!ask || !h.requestPermission) return false;
  try {
    return (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
  } catch {
    return false;
  }
}

export async function writeFile(dir: FileSystemDirectoryHandle, name: string, data: BlobPart): Promise<void> {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await (fh as FileSystemFileHandle & {
    createWritable(): Promise<{ write(d: BlobPart): Promise<void>; close(): Promise<void> }>;
  }).createWritable();
  await w.write(data);
  await w.close();
}
