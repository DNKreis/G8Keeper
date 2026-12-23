# G8Keeper

**English** · [Français](README.fr.md)

Remote access gate driven by a secret URL sequence: a client must request
a precise series of URL segments, in order, from the same IP, within a
time limit. Every other request gets a silent 404 — the application is
invisible until the sequence is played correctly.

## How it works

1. The client requests the `SEQUENCE_PATHS` segments with `GET`, in
   order, from the same IP, less than `SEQUENCE_STEP_TIMEOUT_SECONDS`
   apart. Each successful step returns the same 404 as an error; any
   error resets the progress.
2. The last step redirects to `/success?token=…` (single-use token, bound
   to the IP). The page offers a trust duration: 1 h, 6 h or 24 h. With no
   choice within `DECISION_TIMEOUT_SECONDS`, 1 h is applied.
3. The IP is then registered in [HiPe](#hipe) (allow list, with
   expiry) and added for a few minutes to a [Fortigate](#fortigate)
   dynamic object, while the firewall picks up the HiPe list.

## Requirements

G8Keeper is meant to sit behind a reverse proxy (Traefik, or any proxy
that **replaces** the `X-Forwarded-For` header with the client's real
IP). `TRUST_PROXY_HOPS` must match the exact number of proxies in front
of the app. The app port must only be reachable by that proxy, and the
healthcheck / metrics port only by your monitoring.

### HiPe

HiPe is the IP list manager (allow and block lists, with expiry) the
firewall takes its rules from. G8Keeper uses its API v2
(`HIPE_API_URL` = `https://<hipe>/api/v1/ips`) with an API
credential (`HIPE_API_KEY`, `x-api-key` header) holding:

- `ips:write` — adds the IP to the allow list (`POST`);
- `ips:read` — when the IP is already known (`409`, `code: ip.duplicate`),
  G8Keeper looks it up and extends its expiry (`PUT`), only if it is
  exactly this IP (/32 or /128), on the allow list, active, temporary and
  created by G8Keeper (`source: script`), and never to shorten it. Without this right,
  the existing entry is left untouched.

### Fortigate

A dynamic *external resource* object (`FORTIGATE_OBJECT_NAME`) used in an
allow policy, and a REST API token (`FORTIGATE_API_KEY`) allowed to call
`/api/v2/monitor/system/external-resource/dynamic` (`FORTIGATE_URL`). The
IP is added, then removed after `FORTIGATE_BRIDGE_DURATION_SECONDS`; the
pending removal is persisted on disk (`FORTIGATE_PENDING_REMOVALS_PATH`)
so it survives a restart.

### Scope

G8Keeper is written for one specific setup: HiPe as the reference allow
list and a Fortigate firewall. Both are required and no other
integration is planned. For another firewall or list manager, adapt the
code: `src/services/decisionStore.ts` hands the validated IP to
`notifyHipe` (`src/services/hipeApi.ts`, HiPe) and to
`bridgeFortigateWhitelist` (`src/services/fortigateApi.ts`, Fortigate).
Those are the only two places to replace, along with their variables in
`src/config.ts`.

### IPv4 and IPv6

The address added to the allow list is the one that played the sequence.
If G8Keeper's hostname answers over IPv6 while the protected resources
are only reachable over IPv4 (or the other way round), the wrong address
gets allowed. Give G8Keeper's hostname the same DNS records (`A` /
`AAAA`) as the resources it protects. During the sequence itself the
browser reuses the same connection from one step to the next: switching
address family midway is unlikely, and would only make the sequence fail.

## Architecture

- `src/services/sequenceEngine.ts` — per-IP progress state machine.
- `src/services/tokenStore.ts` — single-use anti-replay token for the
  success page.
- `src/services/decisionStore.ts` — trust duration choice, with the
  default duration applied when the user does not answer.
- `src/services/hipeApi.ts` — registers the validated IP with HiPe.
- `src/services/fortigateApi.ts` + `fortigatePersistence.ts` — temporary
  bridge through the Fortigate dynamic object; the pending removal is
  persisted on disk to survive a container restart.
- `src/services/ipUtils.ts` — client IP validation and normalisation.
- `src/middlewares/` — logging, client IP check, sequence engine,
  uniform 404.
- `src/observability.ts` — JSON logs (pino) and Prometheus metrics
  (`GET /metrics` on the healthcheck port). Sequence segments are masked
  in logs (`<step>`, `<masked>` for a path close to one); query strings
  and tokens are never logged.
- `src/routes/`, `src/views/` — success page, duration choice.
- `src/paths.ts` — the application's fixed paths.
- `src/config.ts` — reads and validates the environment.
- `src/app.ts` — the Express application (middlewares and routes);
  `src/index.ts` starts it (both ports, replay of pending Fortigate
  removals, graceful shutdown).

## Browser extension

The [`extension/`](extension/README.md) folder holds a Chrome and Firefox
extension that plays the knock sequence, offers the duration choice and
probes access to the protected resources. It reads the pending decision
from the success page's `<script type="application/json"
id="g8keeper-decision">` block: that format is a contract between the
server and the extension. Ready-made builds (Firefox `.xpi` signed by
Mozilla, Chrome archive) are attached to the
[latest release](https://github.com/DNKreis/G8Keeper/releases/latest).

## Android app

The [`android/`](android/README.md) folder holds an Android app that plays
the same sequence from a home screen shortcut or a quick settings tile,
protected by the phone's fingerprint. It imports the extension's encrypted
export. The APK is attached to the [Android releases](https://github.com/DNKreis/G8Keeper/releases?q=%22Android+app%22&expanded=true).

## Configuration

Every environment variable is documented in `.env.example`, to copy as
`.env`. Required: `SEQUENCE_PATHS` (3 to 5 distinct segments, each
starting with `/` followed by at least 8 characters among `A-Z`, `a-z`,
`0-9`, `-` and `_`), `HIPE_API_URL`, `HIPE_API_KEY`,
`FORTIGATE_URL`, `FORTIGATE_API_KEY` and `FORTIGATE_OBJECT_NAME`. Any
invalid value stops the startup, with a message that never reveals a
segment.

## Run locally, without Docker

Node.js 26 or later (runs the TypeScript sources directly).

```bash
npm install
cp .env.example .env   # edit the values, SEQUENCE_PATHS in particular
npm run dev
```

## Run in a container

```bash
cp .env.example .env
docker compose up --build -d
docker compose logs -f
```

The `./data` folder (mounted as a volume) holds the persisted pending
Fortigate removals — do not delete it in production. The compose file
publishes both ports on `127.0.0.1` only: the proxy and the monitoring
must reach them from the host or a shared Docker network.

## Publish the image (amd64 + arm64)

Pushing a `vX.Y.Z` tag triggers `.github/workflows/docker-publish.yml`,
which builds and publishes the multi-arch image on `ghcr.io` (tags
`X.Y.Z`, `X.Y`, `latest` and `sha-<commit>`). That workflow does not run
the tests: only tag a `main` commit whose CI is green. Run by hand from a
branch, it only publishes `sha-<commit>` and never touches `latest`.

To publish manually:

```bash
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t ghcr.io/dnkreis/g8keeper:latest \
  --push .
```

## Tests

```bash
npm run lint         # typecheck
npm test             # tests (Vitest)
npm run test:smoke   # observability smoke test
```

`npm test` covers the sequence engine, anti-replay tokens, duration
choice, HiPe and Fortigate calls (mocked), configuration, and the full
application over HTTP: identical 404 for a valid segment and an error,
success page, healthcheck port, IP read behind the proxy, forged IPs.
The smoke test checks that no sequence segment, token or API key shows
up in logs or metrics.

CI (`.github/workflows/ci.yml`) runs all of this on every pull request
and every push to `main`, plus `npm audit` and a Docker image run (build,
HEALTHCHECK, full sequence inside the container).

## Check the expected behaviour

```bash
curl -i http://localhost:3000/anything   # -> empty 404
```

Then, with the real sequence configured, request each `SEQUENCE_PATHS`
segment in order (GET, same IP, within the time limit): the last step
returns a `302` to `/success?token=...`.

## Security — what is covered

- Uniform 404 on every invalid attempt (wrong order, wrong method, stray
  URL).
- Any wrong attempt fully resets the progress.
- Maximum delay between steps, constant source IP required.
- Single-use, short-lived, IP-bound anti-replay token.
- No `X-Powered-By` header.
- `POST /choose-duration` only answers a valid choice for a pending
  decision, from the same IP: anything else (malformed body, unknown,
  replayed or foreign decision, `OPTIONS`) gets the same empty 404.
- A client IP that is not a valid address (forged `X-Forwarded-For`,
  whole network, HTML) gets the 404 and never reaches HiPe, Fortigate or
  the success page.
- Metrics do not tell a successful step from an error: they cannot be
  used to guess segments. The healthcheck / metrics port must still not
  be reachable from the Internet.
- Only IPs in the middle of a sequence are kept in memory, and expired
  progress is swept: a burst of distinct addresses (IPv6) does not make
  it grow.
- Logs mask the segments, and any path close to one (case, encoding,
  trailing `/`, typo, truncated segment) that would otherwise write a
  mistyped secret in clear.
- An existing HiPe entry is only extended when it is exactly this
  address and was created by G8Keeper.
- The success page runs under a strict Content-Security-Policy (nonce,
  no external resource, requests to its own origin only).
- No rate limiting (a visible limit would give the app away): brute force
  is countered by giving no hint at all, so every segment has to be
  guessed at once, and by requiring segments of at least 8 characters.
  Generate them randomly (see `.env.example`).
- Configuration checked at startup: an unreadable value, a too short,
  impossible or reserved segment, identical ports or a `change-me` key stop the app.

## Security — known limits

- **The sequence is a shared, static secret.** Whoever knows it gets
  access, from any IP. It travels in the URL: the proxy's access logs
  (Traefik logs every path and the success token by default), the
  browser's history, autocompletion and sync, and any TLS-inspecting
  proxy on the way can record it. Disable or filter the proxy's access
  logs for G8Keeper's host, use the extension rather than the address
  bar, and change `SEQUENCE_PATHS` regularly, and immediately if it may
  have leaked.
- **The allowed unit is the public IP address.** Everyone behind the
  same address (company NAT, carrier-grade NAT, shared Wi-Fi, VPN exit)
  gets the same access as the person who played the sequence. They can
  also reset a sequence in progress from that address, or pick the
  trust duration in their place if they get hold of the decision id.
  Prefer the shortest duration on a shared network.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[GNU Affero General Public License v3.0 or later](LICENSE). You may use,
modify and redistribute G8Keeper; if you run a modified version as a
network service, you must offer its source code to its users.
