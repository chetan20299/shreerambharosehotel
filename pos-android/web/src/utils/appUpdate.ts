import { useSyncExternalStore } from 'react';

/**
 * App updates (service worker). A new version never reloads by itself (a reload drops the Bluetooth printer);
 * staff update when it suits them: the banner, or Settings → App update → Check for updates / Update now.
 */
let registration: ServiceWorkerRegistration | undefined;
let apply: (() => Promise<void>) | undefined;
let ready = false;
let intentional = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Called by main.tsx (vite-plugin-pwa). */
export const setRegistration = (r: ServiceWorkerRegistration | undefined) => { registration = r; };
export function setUpdateReady(fn: () => Promise<void>) { apply = fn; ready = true; emit(); }

export const useUpdateReady = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => ready);
/** Running app: version (package.json) + build time. */
export const appVersion = () => (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '');
export const appBuild = () => (typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : '');
/** Version live on the server (/version.json, never cached). null when it cannot be read. */
export async function liveVersion(): Promise<{ version: string; build: string } | null> {
  try { const r = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch { return null; }
}
/** The page is reloading on purpose (update / reload button): no "Leave site?" question. */
export const isIntentionalReload = () => intentional;

export type CheckResult = { status: 'ready' | 'latest' | 'offline' | 'unsupported'; live: { version: string; build: string } | null };

/**
 * Asks the server for a newer version now: reads /version.json (what is live) and lets the service worker
 * download it; waits (max 20 s) until the new version is ready to install.
 */
export async function checkForUpdate(): Promise<CheckResult> {
  if (!navigator.onLine) return { status: ready ? 'ready' : 'offline', live: null };
  const live = await liveVersion();
  if (ready) return { status: 'ready', live };
  const newer = !!live && !!appBuild() && live.build !== appBuild(); // the server has a different build than this phone
  if (registration) {
    await registration.update().catch(() => undefined);
    // Give the new version time to download (it appears as installing → waiting, then onNeedRefresh sets `ready`).
    for (let waited = 0; waited < 20_000 && !ready; waited += 300) {
      if (!registration.installing && !registration.waiting && (!newer || waited > 3_000)) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    if (ready || registration.waiting) return { status: 'ready', live };
  }
  // Newer build live but this browser could not fetch it through the service worker → "Reload app" gets it.
  return { status: newer ? 'unsupported' : 'latest', live };
}

/** The update animation in the middle of the screen (UpdateScreen.tsx): web = installing, apk = Android app download, done = first start of a new version. */
export type UpdateScreenKind = 'web' | 'apk' | 'done';
let screen: UpdateScreenKind | null = null;
export const showUpdate = (k: UpdateScreenKind | null) => { screen = k; emit(); };
export const useUpdateScreen = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => screen);

/** "Update now": the animation starts; it calls installUpdate() after a moment (never during a print). */
export const applyUpdate = () => showUpdate('web');
/** Installs the waiting version and restarts the app with it. */
export function installUpdate() {
  intentional = true;
  if (apply) void apply(); // (UpdateScreen reloads should the new version not take over by itself)
  else location.reload();
}
/** Restarts the app (fresh copy of the current version). */
export function reloadApp() { intentional = true; location.reload(); }

// Screen audit / dev only: pretend a new version is waiting (shows the banner and Settings state).
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __srbhUpdateReady: () => void }).__srbhUpdateReady = () => setUpdateReady(async () => undefined);
