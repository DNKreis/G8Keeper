# G8Keeper Android app

**English** · [Français](README.fr.md)

Android app (11 or later) that plays the knock sequence of one or more
G8Keeper instances from a home screen shortcut or a quick settings tile,
and offers the trust duration choice. It is the phone counterpart of the
[browser extension](../extension/README.md). Kotlin and Jetpack Compose.

## How it works

- **Instances**: same fields and rules as the extension, except that the
  G8Keeper URL must be `https`. They are imported from an encrypted
  export of the extension, or typed by hand.
- **Knock**: from the app, a shortcut (one per instance) or the tile.
  A small window shows the progress, then the durations sent by the
  server. Closing it during the sequence cancels it; closing it
  afterwards lets the server apply its default duration.
- **One network**: the whole sequence goes through the same network and
  the same server address, since the server checks the client's IP. If the
  phone changes network halfway, the sequence stops. Requests are never
  silently repeated: a segment sent twice resets the sequence.
- **VPN**: a warning is shown, since the VPN's exit address is the one
  that gets allowed.
- **Probe**: when the app opens, 5 s after a successful knock, 3 s after a
  duration choice, or on demand. Any response at all means "reachable".
  There is no periodic probe.

## Security

- The configuration is encrypted (AES-256-GCM) by a key held in the
  Android Keystore, which only works after a fingerprint, a secure face
  unlock or the phone's PIN. A screen lock is therefore required.
  Removing it destroys the key: erase, then import again.
- Once unlocked, the app stays so for 5 minutes (adjustable). Turning the
  screen off always locks it. Until then, whoever holds the unlocked phone
  can open the access.
- Other apps can only open the main window, not start a sequence.
- Screenshots and backups are disabled. A shortcut only holds the
  instance's id, name and colour: the name is visible on the home screen.
- Lost phone: change `SEQUENCE_PATHS`.

## Installation

No APK is published: build it, then install it on the phone.

1. Build (see below) and copy
   `app/build/outputs/apk/release/app-release.apk` to the phone.
2. Open it from the file manager and allow that app to install unknown
   apps.
3. In the extension: options → export. Copy the file to the phone, then
   **Import from the extension**. Delete the file afterwards.
4. **More** → **Add to home screen** for a shortcut; **Settings** →
   **Add the quick settings tile** for the tile (Android 13 or later;
   before, edit the quick settings panel).

**Update**: install the new APK over the old one, the configuration is
kept. It must be signed with the same key: Android's tools create it on
the first build, in `~/.android/debug.keystore`. Keep a copy of that file.
Without it, the app has to be uninstalled and set up again.

## Build

Requires a JDK 21 and the Android SDK (platform 37.2, build tools 37.0.0),
whose path goes in `ANDROID_HOME` or in `local.properties`
(`sdk.dir=…`). Bump `versionCode` in `app/build.gradle.kts` for each
update.

```bash
cd android
./gradlew assembleRelease
```

## Tests

```bash
npm ci               # at the repository root: one test starts the real server
cd android
./gradlew lintDebug testDebugUnitTest
```

They run without a phone. The screens are drawn on a simulated one, with
pictures left in `app/build/screens`. The files in
[`contract/`](../contract/README.md) are shared with the tests of the
server and the extension, so that none of the three changes alone.

Not covered: the Keystore, the fingerprint dialog, the tile's panel and
network changes, to be tried on a real phone.

## Structure

```
app/src/main/java/io/github/dnkreis/g8keeper/
  MainActivity.kt    main window
  KnockActivity.kt   sequence window, closed to other apps
  protocol/          G8Keeper protocol, client side, and probe
  knock/             course of a sequence, network binding, probe results
  vault/             encrypted storage, unlocking, automatic lock
  transfer/          import of the extension's export
  validation/        input rules (same as SEQUENCE_PATHS)
  shortcut/, tile/   home screen shortcuts, quick settings tile
  ui/                screens
```
