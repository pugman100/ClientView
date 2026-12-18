/**
 * Tells the user when a newer version has been deployed. Browsers (and the GitHub Pages
 * cache) can keep serving the old app for a while, especially when it is installed to
 * the home screen; this checks version.json directly and offers a one-tap reload.
 */
declare const __BUILD_ID__: string;

async function latestBuild(): Promise<string | null> {
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return ((await res.json()) as { build?: string }).build ?? null;
  } catch {
    return null; // offline
  }
}

async function reloadToLatest() {
  const reg = await navigator.serviceWorker?.getRegistration();
  await reg?.update().catch(() => {});
  // Drop the cached app files so the reload fetches the new ones.
  if ('caches' in window) {
    for (const key of await caches.keys()) await caches.delete(key);
  }
  location.reload();
}

function showBanner() {
  if (document.getElementById('update-banner')) return;
  const bar = document.createElement('div');
  bar.id = 'update-banner';
  bar.setAttribute('role', 'status');
  bar.innerHTML = '<span>New version available</span>';
  const btn = document.createElement('button');
  btn.className = 'primary';
  btn.textContent = 'Update';
  btn.addEventListener('click', reloadToLatest);
  bar.append(btn);
  document.body.append(bar);
}

async function check() {
  const latest = await latestBuild();
  if (latest && latest !== __BUILD_ID__) showBanner();
}

export function watchForUpdates() {
  check();
  // Check again whenever the app comes back to the foreground, and every 10 minutes.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  setInterval(check, 10 * 60 * 1000);
}
