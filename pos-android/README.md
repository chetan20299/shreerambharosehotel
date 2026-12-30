# Ram Bharose POS — Android app (RawBT printing)

A second version of the app, kept apart from the main website (`web/`, which is not changed by anything here).

| Folder | What it is |
|---|---|
| `web/` | Copy of the website + direct printing through the app (built-in / Bluetooth), setup + update screens; in a browser: Web Bluetooth or RawBT |
| `functions/src/` | Copy of the shared order/shift logic the web copy imports |
| `android/` | Android app (APK): full-screen web view of `web/`, bundled inside the APK |

Same Firebase project, logins and data as the website.

## How printing works
- **In the Android app** every slip (bill, customer copy, shift report, test print) is sent as ESC/POS bytes straight to the
  chosen printer, and the real result comes back: the POS machine's **built-in printer** (vendor NYX printer service,
  `net.nyx.printerservice` / `com.incar.printerservice`) or a paired **Bluetooth** printer (classic SPP). The Bluetooth link
  stays open between bills and reopens by itself once if it dropped. Errors (paper out, cover open, overheating, Bluetooth off,
  printer off / out of range…) show steps to fix + Retry. Bills are marked printed automatically. Print station works.
- **Chrome on Android** (web copy, if hosted): Settings → Printer → Bluetooth (Web Bluetooth) or RawBT app, as before.
- **Laptop / iPhone**: exactly as the main website.

## One-time setup on a device
1. Install `release/RamBharosePOS-vX.apk` (allow "Install unknown apps" for the file manager / WhatsApp once).
2. Open **Ram Bharose POS**, log in. The **App setup** screen lists what is missing: choose the printer (built-in is chosen
   by itself on the POS machine), allow Bluetooth (for a Bluetooth printer), allow app updates.
3. Settings → Printer → **Test print**.

## Build (Windows)
Tools on this PC: JDK `C:\Java\jdk-18.0.1.1`, Android SDK `D:\Android\sdk`, Gradle `D:\Android\gradle-8.7`.
```bash
cd pos-android/web && npm ci && npm run build          # web copy → web/dist
cd ../android
export JAVA_HOME="C:/Java/jdk-18.0.1.1" GRADLE_USER_HOME="D:/Android/gradle-home" JAVA_TOOL_OPTIONS="-Djava.net.preferIPv4Stack=true"
/d/Android/gradle-8.7/bin/gradle assembleRelease        # → android/app/build/outputs/apk/release/app-release.apk
```
(`./gradlew assembleRelease` works too where Java can download Gradle.) `local.properties` holds `sdk.dir`.

**Signing key**: `android/keystore/srbh-pos.jks` + `keystore.properties` (password). Never committed.
**Back it up** (e.g. a private Drive folder): without it an update cannot be installed over the old app
(the old app would have to be uninstalled first, which logs everyone out on that device).

## Updating
- Change both places when a fix should reach both versions: `web/src/...` (website) and `pos-android/web/src/...` (app).
- New app version:
  1. Website and app always have the same version: set the same `version` in `web/package.json` and `pos-android/web/package.json`.
     The APK's version name and code (2.23.0 → 22300) come from there; the APK build and a unit test fail if they differ.
  2. Rebuild and upload the APK to Google Drive as a **new file**, shared as "Anyone with the link".
  3. As admin, on the website or in the app: Settings → App update → paste the Drive link → Save. Nothing else to fill in.

  Every installed app shows "New app version … Update"; Update downloads it and Android asks to install.
  Always use a new link: a phone does not offer a link again that it has already installed.
  First start after an update: all web view files and saved lists of the old version are deleted and the app opens fresh (login, unsent orders and the printer stay).
- The app's web files come with the APK: website deploys do not change the app.

## Tests
- `cd web && npx vitest run` — unit tests (includes `src/tests/rawbt.test.ts`).
- `node e2e/app-check.mjs` with the mock server running (`npx vite --config vite.mock.config.ts --port 5180`) —
  app / Android Chrome / laptop print flows, setup, update, share + download bridge.
- `node e2e/emulator-check.mjs` — the real APK on a running emulator (mock build installed with adb).
- `AUDIT_URL=http://localhost:5180 AUDIT_UA="… SRBHPOS/1.0.0" node e2e/screen-audit.mjs phone` — every screen in app mode.
