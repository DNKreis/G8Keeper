# G8Keeper browser extension

**English** · [Français](README.fr.md)

Chrome and Firefox extension (Manifest V3) that plays the knock sequence
of one or more G8Keeper instances, offers the trust duration choice and
monitors access to the protected resources.

One source tree ([WXT](https://wxt.dev) + TypeScript), two builds.

## How it works

- **Instances** (options page): name, colour, G8Keeper URL, 3 to 5
  segments of at least 8 characters among `A-Z a-z 0-9 - _` (`SEQUENCE_PATHS`), delay between two knocks, probe URL. When
  an instance is saved, the extension asks for access to the G8Keeper
  and probe hosts, and to them only: no host permission is granted at
  install time. Permissions are given back once no instance uses them.
- **Knock** (popup): each segment is requested with `GET`, without cache
  or cookies, from the background script. Closing the popup does not stop
  the sequence. The server returns the same 404 for every successful step
  and every error: only reaching `/success` proves success.
- **Trust duration**: after a success, the popup offers the durations
  read from the `/success` page (the
  `<script type="application/json" id="g8keeper-decision">` block, see
  `src/views/successPage.ts`). With no choice before the countdown ends,
  the server applies its default duration.
- **Probe**: a request to the probe URL. Any response at all means
  "reachable"; a refused or too slow connection means "unreachable". The
  probe runs when the popup opens, 5 s after a successful knock and after
  a duration choice. The periodic probe (off by default) is set in the
  options. The icon badge shows the number of reachable instances.
- **Master password**: the instance list is encrypted (PBKDF2-SHA-256
  with 600,000 iterations, AES-256-GCM). Once the vault is unlocked, the
  key stays in session memory (`storage.session`): it is cleared on lock
  (automatic after 1 h of inactivity by default) and when the browser
  closes. A forgotten password cannot be recovered: everything has to be
  reset.
- **Export / import** (options page): instances and settings in a JSON
  file encrypted (PBKDF2 + AES-GCM) with a password chosen at export
  time. On import: add to the current instances (a known instance is
  updated, a name already in use gets an "(imported)" suffix) or replace
  everything. Invalid instances are dropped. Use it to move between
  browsers and as a backup.

## Installation

The configuration belongs to each browser: create the master password in
each one, then import an export made elsewhere.

Ready-made builds are attached to the [latest release](https://github.com/DNKreis/G8Keeper/releases/latest): no need to
build anything.

### Firefox

1. Download [`g8keeper-firefox.xpi`](https://github.com/DNKreis/G8Keeper/releases/latest/download/g8keeper-firefox.xpi),
   signed by Mozilla (*unlisted* channel: not listed on
   addons.mozilla.org).
2. Drag it into a Firefox window (or `about:addons` → ⚙ → **Install
   Add-on From File**).

**Update**: Firefox does not update this extension by itself. Install the
`.xpi` of the new release: it replaces the old one and keeps the
configuration.

### Brave, Chrome, Edge (unpacked)

1. Download [`g8keeper-chrome.zip`](https://github.com/DNKreis/G8Keeper/releases/latest/download/g8keeper-chrome.zip)
   (or build it: `npm run build`, then use `.output/chrome-mv3`).
2. Unzip it into a stable folder, for instance `C:\Tools\g8keeper-brave`.
3. `brave://extensions` (or `chrome://extensions`) → **Developer mode**
   → **Load unpacked** → that folder.

The extension stays installed after a restart. **Update**: replace the
folder's content, then ↻ on the extension card. The configuration is
kept.

### Firefox: signing your own build

Only needed for a modified extension. Firefox only installs signed
extensions permanently. Mozilla signs them for free without publishing
them (*unlisted* channel), usually within a few minutes. Instances and
segments are never sent: they stay encrypted in the browser.

The extension id (`gecko.id` in `wxt.config.ts`) belongs to the
addons.mozilla.org account that signed it first: change it to an id of
your own (e.g. `g8keeper@your-domain`) before signing.

1. Create an account on [addons.mozilla.org](https://addons.mozilla.org),
   then [API keys](https://addons.mozilla.org/developers/addon/api/key/).
2. Copy `.env.example` to `.env.local` (ignored by git) and fill in both
   keys. The `WEB_EXT_API_KEY` / `WEB_EXT_API_SECRET` environment
   variables work too.
3. Sign:

   ```powershell
   npm run sign:firefox
   ```

   The script builds the extension, attaches the readable sources (the
   built code is minified) and drops the signed `.xpi` in
   `.output/signed/`.
4. Drag the `.xpi` into a Firefox window (or `about:addons` → ⚙ →
   **Install Add-on From File**).

**Update**: AMO refuses to sign the same version twice. Bump `version` in
`package.json` first, then run `npm run sign:firefox` and install the
new `.xpi`: it replaces the old one and keeps the configuration.

### Publishing a release (maintainers)

The extension is versioned apart from the server: its tags are
`extension-vX.Y.Z` (the `vX.Y.Z` tags publish the server image).

1. Bump `version` in `package.json`, merge it into `main`.
2. `npm run sign:firefox` and `npm run zip`.
3. Tag and publish, with the fixed file names the links above rely on:

   ```powershell
   git tag -a extension-vX.Y.Z -m "Extension X.Y.Z"
   git push origin extension-vX.Y.Z
   Copy-Item .output/signed/*-X.Y.Z.xpi g8keeper-firefox.xpi
   Copy-Item .output/g8keeper-extension-X.Y.Z-chrome.zip g8keeper-chrome.zip
   gh release create extension-vX.Y.Z g8keeper-firefox.xpi g8keeper-chrome.zip --verify-tag --latest --title "Extension X.Y.Z"
   ```

## Development

```bash
cd extension
npm install          # also runs `wxt prepare` (types in .wxt/)
npm run dev          # Chrome, hot reload
npm run dev:firefox  # Firefox
```

`npm run dev` opens a test browser (blank profile) with the extension
loaded: Chrome for `dev`, Firefox for `dev:firefox`, so that browser must
be installed. Otherwise WXT only prints "Load … as an unpacked extension
manually" and no window opens.

For another Chromium browser (Brave, Edge…) or an unusual install path,
create `web-ext.config.ts` (ignored by git):

```ts
import { defineWebExtConfig } from "wxt";

export default defineWebExtConfig({
  binaries: { chrome: "C:/path/to/brave.exe" },
});
```

To test it against a local G8Keeper, start the server at the repository
root (`npm run dev`), then create an instance `http://localhost:3000`
with the `SEQUENCE_PATHS` segments.

## Load a build by hand

```bash
npm run build           # → .output/chrome-mv3/
npm run build:firefox   # → .output/firefox-mv3/
```

- **Chrome / Edge**: `chrome://extensions` → enable developer mode →
  "Load unpacked" → `.output/chrome-mv3`.
- **Firefox**: `about:debugging#/runtime/this-firefox` → "Load Temporary
  Add-on" → `.output/firefox-mv3/manifest.json`. The add-on disappears
  when Firefox restarts. A permanent install needs an archive signed by
  Mozilla (AMO, possibly unlisted).

`npm run zip` and `npm run zip:firefox` produce the archives to publish;
CI provides them as an artifact (`g8keeper-extension`).

## Tests

```bash
npm run lint   # typecheck
npm test       # Vitest: vault, knock, probe, validation, state, export
```

## Structure

```
entrypoints/
  background.ts   knock, duration choice, probes, alarms, badge
  popup/          instances, Knock button, status, duration choice
  options/        instances, settings, password
lib/
  knock.ts        G8Keeper protocol, client side (+ probe)
  vault.ts        encrypted vault
  state.ts        settings, display state, messages
  validation.ts   input rules (same as SEQUENCE_PATHS)
  transfer.ts     encrypted export / import
  colors.ts       palette and hex input
```
