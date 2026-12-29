import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { setRegistration, setUpdateReady } from './utils/appUpdate';
import { freshAfterUpdate } from './hooks';
import './index.css';
import { Root } from './App';
import './components/InstallApp'; // capture the install prompt before any screen mounts

// New version → show the Update banner (UpdateBanner in AppLayout) instead of reloading by itself.
// Option 2: the page never reloads on its own (a reload drops the Bluetooth printer). Checks hourly so a phone or
// tablet left open all day still learns about a new version.
// Inside the SRBH POS Android app the app files come with the APK (new version = new APK): no service worker.
const inApp = /\bSRBHPOS\b/.test(navigator.userAgent);
const updateSW = inApp ? (_reload?: boolean) => Promise.resolve() : registerSW({
  immediate: true,
  onNeedRefresh: () => setUpdateReady(() => updateSW(true)),
  onRegisteredSW: (_url, reg) => {
    setRegistration(reg);
    if (reg) setInterval(() => { if (navigator.onLine) void reg.update().catch(() => undefined); }, 60 * 60_000);
  },
});
freshAfterUpdate();
createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);
document.getElementById('splash')?.remove();
