import './styles.css';
import { startApp } from './ui/app';
import { runClientWindow } from './ui/client';
import { watchForUpdates } from './update';

if (new URLSearchParams(location.search).has('client')) {
  runClientWindow();
} else {
  startApp();
}

// Offline support and installability (PWA). Not in dev, where it would cache stale code.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('service worker', e));
  });
}
if (import.meta.env.PROD) watchForUpdates();
