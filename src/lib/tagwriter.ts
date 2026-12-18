/**
 * Writing tags where Lightroom will find them on import:
 *  - RAW (and RAW+JPEG pairs): "<base>.xmp" sidecar next to the RAW, merged into any
 *    existing sidecar.
 *  - JPEG without a RAW: XMP packet inside the JPEG (Lightroom ignores sidecars for JPEGs).
 *    Only when the "write into JPEG files" setting is on.
 *  - Other images (HEIC, TIFF ...): sidecar, best effort.
 */
import { CardFile, Shot, baseOf, isJpeg, writeFile } from './files';
import { Tags, buildSidecar, embedXmpInJpeg, mergeXmp } from './xmp';
import { makeZip, ZipEntry } from './zip';

export type WriteResult = 'written' | 'no-access' | 'skipped';

export interface WriteOptions {
  embedInJpeg: boolean;
}

function sidecarName(shot: Shot): string {
  if (shot.sidecar) return shot.sidecar.name;
  return `${baseOf((shot.raw ?? shot.image)!.name)}.xmp`;
}

/** How tags for this shot reach Lightroom. */
export function writeMethod(shot: Shot, opts: WriteOptions): 'sidecar' | 'jpeg' | 'none' {
  if (shot.raw) return 'sidecar';
  if (isJpeg(shot.image)) return opts.embedInJpeg ? 'jpeg' : 'none';
  return 'sidecar';
}

export async function writeShotTags(shot: Shot, tags: Tags, opts: WriteOptions): Promise<WriteResult> {
  const target: CardFile | undefined = shot.raw ?? shot.image;
  if (!target?.dir) return 'no-access';
  const method = writeMethod(shot, opts);
  if (method === 'none') return 'skipped';

  if (method === 'sidecar') {
    const name = sidecarName(shot);
    let existing: string | null = null;
    try {
      const fh = await target.dir.getFileHandle(name);
      existing = await (await fh.getFile()).text();
    } catch {
      /* no sidecar yet */
    }
    await writeFile(target.dir, name, mergeXmp(existing, tags));
    if (!shot.sidecar) {
      const dir = target.dir;
      const folder = shot.folder;
      shot.sidecar = {
        name,
        path: folder ? `${folder}/${name}` : name,
        size: 0,
        lastModified: Date.now(),
        dir,
        getFile: async () => (await dir.getFileHandle(name)).getFile(),
      };
    }
    return 'written';
  }

  const file = await target.getFile();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const out = embedXmpInJpeg(bytes, tags);
  await writeFile(target.dir, target.name, out as BlobPart);
  return 'written';
}

/** A ZIP of sidecars, laid out like the card, for when the card cannot be written to. */
export async function sidecarZip(items: { shot: Shot; tags: Tags }[]): Promise<Uint8Array> {
  const entries: ZipEntry[] = [];
  for (const { shot, tags } of items) {
    let existing: string | null = null;
    if (shot.sidecar) existing = await (await shot.sidecar.getFile()).text().catch(() => null);
    const name = sidecarName(shot);
    entries.push({
      name: shot.folder ? `${shot.folder}/${name}` : name,
      data: existing ? mergeXmp(existing, tags) : buildSidecar(tags),
    });
  }
  return makeZip(entries);
}
