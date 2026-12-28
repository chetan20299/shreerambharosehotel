import { appVersion } from './appUpdate';

/** Android app (APK) update published by the admin (Firestore config/apkUpdate). */
export type ApkUpdate = { versionCode: number; versionName: string; url: string; notes: string; updatedAt?: string | null };

/** Website and Android app always have the same version (package.json). Android also needs it as one number: 2.17.0 → 21700 (same sum in build.gradle.kts). */
export const versionCodeOf = (v: string) => { const [a = 0, b = 0, c = 0] = v.split('.').map(Number); return a * 10_000 + b * 100 + c; };
export const APK_CODE = versionCodeOf(appVersion());

const driveId = (url: string) => url.match(/drive\.google\.com\/(?:file\/d\/|open\?(?:.*&)?id=|uc\?(?:.*&)?id=)([\w-]{10,})/)?.[1];

/**
 * The admin only pastes the link: the version number is given here, always higher than the one published before, so
 * every installed app sees "new version". Returns what to save, or the error message.
 */
export function nextApkUpdate(link: unknown, lastCode = 0): ApkUpdate | string {
  const url = String(link ?? '').trim();
  let host = '';
  try { const u = new URL(url); if (u.protocol === 'https:' && url.length <= 500) host = u.hostname; } catch { /* not a link */ }
  if (!host) return 'The link must start with https://';
  if (/(^|\.)(drive|docs)\.google\.com$/.test(host) && !driveId(url)) return 'This is not the link of a file. In Google Drive: Share → Copy link of the APK file.';
  return { versionCode: Math.max(lastCode + 1, APK_CODE), versionName: `v${appVersion()}`, url, notes: '' };
}

/** A Google Drive "share" link → direct download link (the app downloads the APK itself). Other links unchanged. */
export function directDownload(url: string) {
  const id = driveId(url);
  return id ? `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t` : url;
}

/** `doneUrl`: the link this phone already installed (or found to be the version it has) — never offered again. */
export const isNewer = (latest: ApkUpdate | null | undefined, installedCode: number | undefined, doneUrl?: string | null) =>
  !!latest && typeof installedCode === 'number' && latest.versionCode > installedCode && latest.url !== doneUrl;
