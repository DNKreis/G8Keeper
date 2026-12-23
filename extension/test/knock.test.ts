import { describe, expect, it, vi } from "vitest";
import { chooseDuration, type FetchLike, parseDecision, probe, runKnock } from "../lib/knock";
import { instance, response } from "./helpers";

const SUCCESS_PAGE = `<html><script type="application/json" id="g8keeper-decision">{"decisionId":"abc123","durations":["1h","6h","24h"],"timeoutSeconds":120}</script></html>`;

/** Simulated server: 404 everywhere, except the last step that lands on /success. */
function server(final = response("https://gate.example.com/success?token=t", 200, SUCCESS_PAGE)) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return url.endsWith("/ccc33333") ? final : response(url, 404);
  };
  return { calls, fetch };
}

describe("runKnock", () => {
  it("requests nothing more once aborted", async () => {
    const { calls, fetch } = server();
    const controller = new AbortController();
    const sleep = async () => controller.abort();
    const result = await runKnock(instance({ delayMs: 750 }), { fetch, sleep, signal: controller.signal });
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ ok: false });
  });

  it("requests each segment in order, with GET, no cache or cookies, with the delay in between", async () => {
    const { calls, fetch } = server();
    const sleep = vi.fn(async () => {});
    const steps: number[] = [];
    const result = await runKnock(instance({ delayMs: 750 }), { fetch, sleep, onStep: (s) => void steps.push(s) });

    expect(calls.map((c) => c.url)).toEqual(["https://gate.example.com/aaa11111", "https://gate.example.com/bbb22222", "https://gate.example.com/ccc33333"]);
    for (const { init } of calls) expect(init).toMatchObject({ method: "GET", cache: "no-store", credentials: "omit", redirect: "follow" });
    expect(sleep.mock.calls).toEqual([[750], [750]]);
    expect(steps).toEqual([1, 2, 3]);
    expect(result).toEqual({ ok: true, decision: { decisionId: "abc123", durations: ["1h", "6h", "24h"], timeoutSeconds: 120 } });
  });

  it("fails if the last step does not lead to /success", async () => {
    const { fetch } = server(response("https://gate.example.com/ccc33333", 404));
    const result = await runKnock(instance(), { fetch });
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/refused \(response 404\)/) });
  });

  it("succeeds without a decision if the success page has no block (older server)", async () => {
    const { fetch } = server(response("https://gate.example.com/success?token=t", 200, "<html></html>"));
    expect(await runKnock(instance(), { fetch })).toEqual({ ok: true, decision: null });
  });

  it("stops at the unreachable step", async () => {
    const calls: string[] = [];
    const fetch: FetchLike = async (url) => {
      calls.push(url);
      if (url.endsWith("/bbb22222")) throw new TypeError("Failed to fetch");
      return response(url, 404);
    };
    expect(await runKnock(instance(), { fetch })).toEqual({ ok: false, message: "Step 2/3: server unreachable." });
    expect(calls).toHaveLength(2);
  });

  it("gives up on a too slow step", async () => {
    const fetch: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    expect(await runKnock(instance(), { fetch, requestTimeoutMs: 10 })).toEqual({ ok: false, message: "Step 1/3: response timed out." });
  });
});

describe("parseDecision", () => {
  it("ignores a missing or malformed block", () => {
    expect(parseDecision("")).toBeNull();
    expect(parseDecision(`<script type="application/json" id="g8keeper-decision">{not json</script>`)).toBeNull();
    expect(parseDecision(`<script type="application/json" id="g8keeper-decision">{"decisionId":1}</script>`)).toBeNull();
  });
});

it("chooseDuration sends the decision as JSON to /choose-duration", async () => {
  const fetch = vi.fn<FetchLike>(async () => response("https://gate.example.com/choose-duration", 200, '{"ok":true}'));
  expect(await chooseDuration("https://gate.example.com", "abc123", "6h", fetch)).toBe(true);
  const [url, init] = fetch.mock.calls[0] ?? [];
  expect(url).toBe("https://gate.example.com/choose-duration");
  expect(init).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json" } });
  expect(JSON.parse(String(init?.body))).toEqual({ decisionId: "abc123", duration: "6h" });

  fetch.mockResolvedValueOnce(response("https://gate.example.com/choose-duration", 404));
  expect(await chooseDuration("https://gate.example.com", "abc123", "6h", fetch)).toBe(false);
});

describe("probe", () => {
  it("any response, even an HTTP error, means reachable", async () => {
    const fetch = vi.fn<FetchLike>(async (url) => response(url, 500));
    expect(await probe("https://nas.example.com", 1000, fetch)).toMatchObject({ status: "up" });
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ mode: "no-cors", cache: "no-store", credentials: "omit" });
  });
  it("a failed or too slow connection means unreachable", async () => {
    expect(await probe("https://nas.example.com", 1000, async () => Promise.reject(new TypeError("x")))).toMatchObject({ status: "down", detail: "server unreachable" });
    const hang: FetchLike = (_u, init) => new Promise((_r, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("a", "AbortError"))));
    expect(await probe("https://nas.example.com", 10, hang)).toMatchObject({ status: "down", detail: "response timed out" });
  });
});
