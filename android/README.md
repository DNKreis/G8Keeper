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
- **End of access**: each instance shows the time left, in amber for the
  last 10 minutes. It is an estimate, as in the extension: without a
  choice, the shortest duration is assumed. Only the instance's id and the
  end time are stored in clear.
- **Reminder**: a notification 10 minutes before the end, with a **Knock**
  button. Android asks for the permission after the first successful
  sequence; it can be changed in the phone's settings. While the app is
  locked, the reminder does not name the instance.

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

1. On the phone, download `g8keeper-android.apk` from the
   [Android releases](https://github.com/DNKreis/G8Keeper/releases?q=%22Android+app%22&expanded=true).
2. Open it and allow the browser or file manager to install unknown apps.
   Play Protect may warn about an app it does not know.
3. In the extension: options → export. Copy the file to the phone, then
   **Import from the extension**. Delete the file afterwards.
4. **More** → **Add to home screen** for a shortcut; **Settings** →
   **Add the quick settings tile** for the tile (Android 13 or later;
   before, edit the quick settings panel).

**Update**: the app does not update by itself. Install the APK of the new
release over the old one, the configuration is kept.

**Checking the APK** (optional): every release is signed with the same key,
whose certificate has this SHA-256 digest.

```
7d3c29ef4bc92bbb09041794e4f6cdf1c19f5b098623d69123a35696e9b98fc7
```

```bash
apksigner verify --print-certs g8keeper-android.apk
```

The app is not registered with Google. Android is due to restrict such
installs worldwide in 2027: its advanced mode or ADB will then be needed.

## Build

Requires a JDK 25 (as in the CI) and the Android SDK (platform 37.2,
build tools 37.0.0), whose path goes in `ANDROID_HOME` or in
`local.properties` (`sdk.dir=…`).

```bash
cd android
./gradlew assembleRelease
```

The APK is in `app/build/outputs/apk/release/`. It is signed with the key
Android's tools create on the build machine (`~/.android/debug.keystore`):
it can be installed as is, but not over the published app, whose key is
different.

### Publishing a release (maintainers)

The app is versioned apart from the server and the extension: its tags are
`android-vX.Y.Z`.

1. Bump `versionCode` and `versionName` in `app/build.gradle.kts`, merge
   into `main`, then build from there.
2. Sign with G8Keeper's key, with `JAVA_HOME` and `ANDROID_HOME` set. The
   first run creates the key in `~/.android/g8keeper-release.p12`: keep a
   copy of it and of its password, no update is possible without them.

   ```powershell
   pwsh -File scripts/sign-release.ps1
   ```
3. Publish. **Never as "latest"**: the extension's download links point to
   the latest release.

   ```powershell
   git tag -a android-vX.Y.Z -m "Android app X.Y.Z"
   git push origin android-vX.Y.Z
   gh release create android-vX.Y.Z app/build/outputs/g8keeper-android.apk --verify-tag --latest=false --title "Android app X.Y.Z"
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
  reminder/          notification before the end of an access
  shortcut/, tile/   home screen shortcuts, quick settings tile
  ui/                screens
```
