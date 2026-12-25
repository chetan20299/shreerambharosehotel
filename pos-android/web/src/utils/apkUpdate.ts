/** Android app (APK) update published by the admin (Firestore config/apkUpdate). */
export type ApkUpdate = { versionCode: number; versionName: string; url: string; notes: string; updatedAt?: string | null };

/** Checks an admin's "publish new app version" form. Returns the clean value, or the error message. */
export function checkApkUpdate(b: Record<string, unknown>): ApkUpdate | string {
  const versionCode = Number(b.versionCode), versionName = String(b.versionName ?? '').trim(), url = String(b.url ?? '').trim(), notes = String(b.notes ?? '').trim();
  if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 1_000_000) return 'Version code must be a whole number from 1 to 1000000';
  if (!versionName || versionName.length > 20) return 'Version name is required (max 20 characters)';
  let ok = false;
  try { ok = new URL(url).protocol === 'https:' && url.length <= 500; } catch { /* not a link */ }
  if (!ok) return 'The download link must start with https://';
  if (notes.length > 200) return 'Notes: max 200 characters';
  return { versionCode, versionName, url, notes };
}

/** A Google Drive "share" link → direct download link (the app downloads the APK itself). Other links unchanged. */
export function directDownload(url: string) {
  const id = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:.*&)?id=)([\w-]{10,})/)?.[1];
  return id ? `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t` : url;
}

export const isNewer = (latest: ApkUpdate | null | undefined, installedCode: number | undefined) =>
  !!latest && typeof installedCode === 'number' && latest.versionCode > installedCode;
