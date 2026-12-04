/**
 * The whole application, over HTTP: invisibility principle, sequence up to
 * the duration choice, healthcheck port, IP seen behind Traefik.
 * HiPe and Fortigate are simulated (fetch).
 */
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type CallOptions, type CallResult, call, type FetchCall, freePort, listen, mockFetch, portOf } from "./helpers.ts";

// The healthcheck port is read when the config is imported: it is picked before loading the app.
const healthPort = await freePort();
process.env["HEALTHCHECK_PORT"] = String(healthPort);
const { default: app } = await import("../src/app.ts");

const [A, B, C] = ["/seg-aaa111", "/seg-bbb222", "/seg-ccc333"];

let main: Server;
let health: Server;
let calls: FetchCall[];

beforeAll(async () => {
  main = await listen(app);
  health = await listen(app, healthPort);
});

afterAll(async () => {
  await Promise.all([main, health].map((s) => new Promise((resolve) => s.close(resolve))));
});

beforeEach(() => {
  ({ calls } = mockFetch());
});

const get = (path: string, options?: CallOptions) => call(portOf(main), path, options);

/** What an observer can compare between two responses (the date aside). */
function fingerprint(res: CallResult) {
  const { date: _date, ...headers } = res.headers;
  return { status: res.status, headers, body: res.body };
}

async function completeSequence(ip: string): Promise<string> {
  await get(A, { ip });
  await get(B, { ip });
  const res = await get(C, { ip });
  expect(res.status).toBe(302);
  const token = new URL(res.headers.location ?? "", "http://x").searchParams.get("token");
  expect(token).toMatch(/^[0-9a-f]{48}$/);
  return token as string;
}

/** Complete sequence then success page: returns the pending decision's id. */
async function openDecision(ip: string): Promise<string> {
  const page = await get(`/success?token=${await completeSequence(ip)}`, { ip });
  expect(page.status).toBe(200);
  expect(page.headers["content-type"]).toMatch(/^text\/html/);
  const decisionId = /var decisionId = "([0-9a-f]+)"/.exec(page.body)?.[1];
  expect(decisionId).toBeDefined();
  // Contract with the browser extension: the same id, machine-readable.
  const block = /<script type="application\/json" id="g8keeper-decision">([^<]*)<\/script>/.exec(page.body)?.[1];
  expect(JSON.parse(block ?? "null")).toEqual({ decisionId, durations: ["1h", "6h", "24h"], timeoutSeconds: 120 });
  return decisionId as string;
}

describe("invisibility", () => {
  it("any unknown URL gets an empty 404, with no revealing header", async () => {
    for (const path of ["/", "/admin", "/success", "/choose-duration", "/metrics", "/.env", A.toUpperCase()]) {
      const res = await get(path, { ip: "192.0.2.1" });
      expect(res.status, path).toBe(404);
      expect(res.body, path).toBe("");
      expect(res.headers["x-powered-by"], path).toBeUndefined();
      expect(res.headers["content-type"], path).toBeUndefined();
    }
  });

  it("a valid segment answers exactly like an error", async () => {
    const valid = await get(A, { ip: "192.0.2.2" });
    const invalid = await get("/probe", { ip: "192.0.2.3" });
    const wrongMethod = await get(A, { ip: "192.0.2.4", method: "POST" });
    expect(fingerprint(valid)).toEqual(fingerprint(invalid));
    expect(fingerprint(wrongMethod)).toEqual(fingerprint(invalid));
  });

  it("a missing, wrong, used or other-IP token answers like a random URL", async () => {
    const reference = fingerprint(await get("/probe", { ip: "192.0.2.5" }));
    const token = await completeSequence("192.0.2.5");

    expect(fingerprint(await get(`/success?token=${token}`, { ip: "192.0.2.6" }))).toEqual(reference);
    expect(fingerprint(await get("/success", { ip: "192.0.2.5" }))).toEqual(reference);
    expect(fingerprint(await get(`/success?token=${"0".repeat(48)}`, { ip: "192.0.2.5" }))).toEqual(reference);
    expect((await get(`/success?token=${token}`, { ip: "192.0.2.5" })).status).toBe(200);
    expect(fingerprint(await get(`/success?token=${token}`, { ip: "192.0.2.5" }))).toEqual(reference);
  });

  it("/metrics is only served on the healthcheck port", async () => {
    expect((await get("/metrics")).status).toBe(404);
    const metrics = await call(healthPort, "/metrics");
    expect(metrics.status).toBe(200);
    expect(metrics.body).toContain("g8keeper_sequence_attempts_total");
  });

  it("the healthcheck port answers an empty 200 to everything else, without touching the sequence", async () => {
    const ip = "192.0.2.7";
    await get(A, { ip });
    for (const path of ["/", "/anything", B]) {
      const res = await call(healthPort, path, { ip });
      expect(res.status).toBe(200);
      expect(res.body).toBe("");
    }
    // Progress on the main port was not reset by the healthcheck.
    await get(B, { ip });
    expect((await get(C, { ip })).status).toBe(302);
  });

  it("POST /choose-duration without a valid decision answers like a random URL", async () => {
    const ip = "192.0.2.8";
    const reference = fingerprint(await get("/probe", { ip, method: "POST", body: "{}" }));
    const post = (body: string, options: CallOptions = {}) =>
      get("/choose-duration", { ip, method: "POST", body, ...options });

    const probes: [string, Promise<CallResult>][] = [
      ["no body", get("/choose-duration", { ip, method: "POST" })],
      ["empty body", post("")],
      ["malformed JSON", post("{not json")],
      ["body too large", post(JSON.stringify({ decisionId: "x".repeat(3000), duration: "1h" }))],
      ["not JSON", post("decisionId=x", { headers: { "content-type": "application/x-www-form-urlencoded" } })],
      ["array", post("[]")],
      ["unknown duration", post(JSON.stringify({ decisionId: "x", duration: "48h" }))],
      ["unknown decision", post(JSON.stringify({ decisionId: "unknown", duration: "1h" }))],
      ["other method", get("/choose-duration", { ip, method: "PUT", body: "{}" })],
    ];
    for (const [label, res] of probes) {
      expect(fingerprint(await res), label).toEqual(reference);
    }
    expect(calls).toHaveLength(0);
  });

  it("OPTIONS and HEAD on the application's routes answer like a random URL", async () => {
    const ip = "192.0.2.13";
    for (const method of ["OPTIONS", "HEAD"]) {
      const reference = fingerprint(await get("/probe", { ip, method }));
      for (const path of ["/choose-duration", "/success", A]) {
        expect(fingerprint(await get(path, { ip, method })), `${method} ${path}`).toEqual(reference);
      }
    }
  });

  it("a successful step does not show in the metrics", async () => {
    // Every metric, except those that change on their own (process, Node, durations).
    const scrape = async () =>
      new Map(
        (await call(healthPort, "/metrics")).body
          .split("\n")
          .filter((line) => line.startsWith("g8keeper_") && !line.startsWith("g8keeper_http_responses"))
          .map((line) => [line.slice(0, line.lastIndexOf(" ")), Number(line.slice(line.lastIndexOf(" ") + 1))] as const),
      );
    const delta = (before: Map<string, number>, after: Map<string, number>) =>
      Object.fromEntries([...after].filter(([name, value]) => value !== (before.get(name) ?? 0)).map(([n, v]) => [n, v - (before.get(n) ?? 0)]));

    const m0 = await scrape();
    await get("/probe", { ip: "192.0.2.14" }); // error
    const m1 = await scrape();
    await get(A, { ip: "192.0.2.15" }); // first successful step
    const m2 = await scrape();

    expect(delta(m0, m1)).toEqual({ 'g8keeper_sequence_attempts_total{result="not_completed"}': 1 });
    expect(delta(m1, m2)).toEqual(delta(m0, m1));
  });

  it("an IP forged in X-Forwarded-For reaches neither the sequence, nor HiPe, nor Fortigate", async () => {
    // Direct access (no Traefik to rewrite the header): the client chooses the value read.
    const reference = fingerprint(await get("/probe", { ip: "192.0.2.16" }));
    for (const forged of ["</script><script>alert(1)</script>", "0.0.0.0/0", "10.0.0.0/8", "unknown"]) {
      for (const path of [A, B, C]) {
        expect(fingerprint(await get(path, { ip: forged })), `${forged} ${path}`).toEqual(reference);
      }
    }
    expect(calls).toHaveLength(0);
  });

  it("a real decision, replayed or sent from another IP, answers like a random URL", async () => {
    const ip = "192.0.2.9";
    const reference = fingerprint(await get("/probe", { ip, method: "POST", body: "{}" }));
    const body = JSON.stringify({ decisionId: await openDecision(ip), duration: "1h" });

    expect(fingerprint(await get("/choose-duration", { ip: "192.0.2.99", method: "POST", body }))).toEqual(reference);
    expect((await get("/choose-duration", { ip, method: "POST", body })).status).toBe(200);
    expect(fingerprint(await get("/choose-duration", { ip, method: "POST", body }))).toEqual(reference);
  });
});

describe("complete sequence", () => {
  it("from the sequence to the duration choice: HiPe and Fortigate are called for the right IP", async () => {
    const ip = "192.0.2.10";
    const body = JSON.stringify({ decisionId: await openDecision(ip), duration: "6h" });
    const choice = await get("/choose-duration", { ip, method: "POST", body });
    expect(choice.status).toBe(200);
    expect(JSON.parse(choice.body)).toEqual({ ok: true });

    await expect.poll(() => calls.length).toBe(2);
    expect(calls.find((c) => c.url.startsWith("http://hipe.invalid"))?.body).toMatchObject({
      value: ip,
      list: "whitelist",
    });
    expect(calls.find((c) => c.url.startsWith("http://fortigate.invalid"))?.body).toMatchObject({
      commands: [{ command: "add", entries: [ip] }],
    });

    // The same decision does not apply twice.
    expect((await get("/choose-duration", { ip, method: "POST", body })).status).toBe(404);
    expect(calls).toHaveLength(2);
  });

  it("the success page is neither cached nor displayable in a frame", async () => {
    const ip = "192.0.2.17";
    const page = await get(`/success?token=${await completeSequence(ip)}`, { ip });
    expect(page.status).toBe(200);
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.headers["referrer-policy"]).toBe("no-referrer");
    const csp = String(page.headers["content-security-policy"] ?? "");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("default-src 'none'");
    const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1] ?? "";
    expect(nonce.length).toBeGreaterThan(16);
    expect(csp).toContain(`style-src 'nonce-${nonce}'`);
    expect(page.body).toContain(`<script nonce="${nonce}">`);
    expect(page.body).toContain(`<style nonce="${nonce}">`);
    expect(page.body).toContain("Without an answer within 2 minutes");
  });

  it("an IPv4 seen as IPv4-mapped IPv6 is sent in its IPv4 form", async () => {
    const ip = "::ffff:192.0.2.18";
    const body = JSON.stringify({ decisionId: await openDecision(ip), duration: "1h" });
    expect((await get("/choose-duration", { ip, method: "POST", body })).status).toBe(200);
    await expect.poll(() => calls.length).toBe(2);
    expect(calls.every((c) => JSON.stringify(c.body).includes('"192.0.2.18"'))).toBe(true);
  });

  it("the browser's automatic requests do not break progress", async () => {
    const ip = "192.0.2.11";
    await get(A, { ip });
    for (const noise of ["/favicon.ico", "/robots.txt", "/apple-touch-icon.png"]) {
      expect((await get(noise, { ip })).status).toBe(404);
    }
    await get(B, { ip });
    expect((await get(C, { ip })).status).toBe(302);
  });

  it("a stray request in the middle resets the sequence", async () => {
    const ip = "192.0.2.12";
    await get(A, { ip });
    await get(B, { ip });
    await get("/probe", { ip });
    expect((await get(C, { ip })).status).toBe(404);
  });
});

describe("client IP behind Traefik (TRUST_PROXY_HOPS=1)", () => {
  it("only the value added by Traefik counts, not those supplied by the client", async () => {
    // The client puts whatever it wants at the start of X-Forwarded-For; Traefik appends the real IP.
    const real = "192.0.2.20";
    await get(A, { ip: `10.0.0.1, ${real}` });
    await get(B, { ip: `10.0.0.2, ${real}` });
    const token = new URL((await get(C, { ip: `10.0.0.3, ${real}` })).headers.location ?? "", "http://x").searchParams.get(
      "token",
    );
    expect(token).not.toBeNull();

    // The token is bound to the real IP: a forged IP at the start changes nothing.
    expect((await get(`/success?token=${token}`, { ip: `${real}, 192.0.2.21` })).status).toBe(404);
    expect((await get(`/success?token=${token}`, { ip: `203.0.113.1, ${real}` })).status).toBe(200);
  });
});
