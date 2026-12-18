/**
 * Client window: a second browser window (drag it to the TV or external monitor) that
 * shows only the photo the photographer is on. Same-origin windows talk over a
 * BroadcastChannel; the preview is sent as a Blob.
 */
import { largePreview } from '../lib/previews';
import type { PhotoStack } from './state';
import { stackTags } from './state';

const CHANNEL = 'clientview';

type Msg =
  | { type: 'hello' }
  | { type: 'ping' }
  | { type: 'bye' }
  | { type: 'show'; blob: Blob; number: number; rating: number; label: string | null }
  | { type: 'tags'; number: number; rating: number; label: string | null };

export class ClientLink {
  private ch: BroadcastChannel | null = 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL) : null;
  private connected = false;
  private token = 0;
  onHello: (() => void) | null = null;

  constructor() {
    this.ch?.addEventListener('message', (e: MessageEvent<Msg>) => {
      if (e.data.type === 'hello') {
        this.connected = true;
        this.onHello?.();
      } else if (e.data.type === 'bye') this.connected = false;
    });
    // A client window left open from before a reload answers with hello.
    this.ch?.postMessage({ type: 'ping' } satisfies Msg);
  }

  open() {
    const url = new URL(location.href);
    url.search = '?client';
    url.hash = '';
    const w = window.open(url.toString(), 'clientview-client', 'popup,width=1280,height=800');
    if (!w) alertBlocked();
  }

  /** Send the cover of a stack (loads its large preview). */
  show(s: PhotoStack) {
    if (!this.connected || !this.ch) return;
    const token = ++this.token;
    largePreview(s.cover.shot, s.cover.meta.orientation).then((blob) => {
      if (blob && token === this.token) this.showBlob(blob, s);
    });
  }

  showBlob(blob: Blob, s: PhotoStack) {
    if (!this.connected || !this.ch) return;
    this.token++;
    const t = stackTags(s);
    this.ch.postMessage({ type: 'show', blob, number: s.number, rating: t.rating, label: t.label } satisfies Msg);
  }

  updateTags(s: PhotoStack) {
    if (!this.connected || !this.ch) return;
    const t = stackTags(s);
    this.ch.postMessage({ type: 'tags', number: s.number, rating: t.rating, label: t.label } satisfies Msg);
  }
}

function alertBlocked() {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = 'The browser blocked the client window. Allow pop-ups for this site and try again.';
  el.hidden = false;
}

/** Entry point for the client window itself (?client). */
export function runClientWindow() {
  document.title = 'ClientView · Client';
  document.body.className = 'client-window';
  document.body.innerHTML = `
    <img id="cw-img" alt="">
    <div id="cw-info"><span id="cw-num"></span><span id="cw-stars"></span><span id="cw-dot" class="label-dot"></span></div>
    <p id="cw-wait">Waiting for the photographer…<br><small>Click to go full screen</small></p>`;
  const img = document.getElementById('cw-img') as HTMLImageElement;
  const wait = document.getElementById('cw-wait')!;
  let url: string | null = null;
  const ch = new BroadcastChannel(CHANNEL);
  const setTags = (m: { number: number; rating: number; label: string | null }) => {
    document.getElementById('cw-num')!.textContent = String(m.number);
    document.getElementById('cw-stars')!.textContent = m.rating ? '★'.repeat(m.rating) : '';
    document.getElementById('cw-dot')!.className = `label-dot ${m.label ? 'c-' + m.label.toLowerCase() : ''}`;
  };
  ch.addEventListener('message', (e: MessageEvent<Msg>) => {
    const m = e.data;
    if (m.type === 'show') {
      const next = URL.createObjectURL(m.blob);
      img.src = next;
      if (url) URL.revokeObjectURL(url);
      url = next;
      wait.hidden = true;
      setTags(m);
    } else if (m.type === 'tags') setTags(m);
    else if (m.type === 'ping') ch.postMessage({ type: 'hello' } satisfies Msg);
  });
  ch.postMessage({ type: 'hello' } satisfies Msg);
  window.addEventListener('pagehide', () => ch.postMessage({ type: 'bye' } satisfies Msg));
  document.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  });
}
