import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidTrustDuration, notifyHipe } from "../src/services/hipeApi.ts";
import { normalizeIp, sameAddress } from "../src/services/ipUtils.ts";
import { json, mockFetch } from "./helpers.ts";

const HIPE = "http://hipe.invalid/api/v1/ips";
const NOW = Date.parse("2026-10-25T12:00:00.000Z");
const IN_1H = "2026-10-25T13:00:00.000Z";
const IN_6H = "2026-10-25T18:00:00.000Z";

const duplicate = () => json(409, { code: "ip.duplicate", title: "Conflict" });

/** An entry as HiPe returns it: the address is in `cidr`, always with its prefix (`value` only exists on creation). */
function entry(overrides: Record<string, unknown> = {}) {
  return {
    _id: "e1",
    cidr: "203.0.113.11/32",
    list: "whitelist",
    source: "script",
    active: true,
    prefixLength: 32,
    version: 4,
    expiresAt: "2026-10-25T12:30:00.000Z",
    ...overrides,
  };
}

/** Fake HiPe: 409 on creation, `found` for the search, 200 on the update. */
function hipeWithExisting(found: unknown[]) {
  return mockFetch(({ method }) => {
    if (method === "POST") return duplicate();
    if (method === "GET") return json(200, { data: found });
    return json(200, {});
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("notifyHipe: creation", () => {
  it("registers the IP on the whitelist with the chosen duration's expiry", async () => {
    const { calls } = mockFetch();
    await notifyHipe("203.0.113.7", "6h");

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: HIPE,
      method: "POST",
      headers: { "x-api-key": "test-hipe-key", "content-type": "application/json" },
      body: { value: "203.0.113.7", list: "whitelist", source: "script", expiresAt: IN_6H },
    });
  });

  it("sends an IPv4-mapped IPv6 address in its IPv4 form", async () => {
    const { calls } = mockFetch();
    await notifyHipe("::ffff:203.0.113.8", "1h");
    expect(calls[0]?.body).toMatchObject({ value: "203.0.113.8", expiresAt: IN_1H });
  });

  it("an HTTP or network error from HiPe never makes the caller fail", async () => {
    mockFetch(() => json(500, { title: "boom" }));
    await expect(notifyHipe("203.0.113.9", "1h")).resolves.toBeUndefined();

    mockFetch(() => {
      throw new TypeError("fetch failed");
    });
    await expect(notifyHipe("203.0.113.9", "1h")).resolves.toBeUndefined();
  });

  it("a 409 that is not a duplicate leads to no other request", async () => {
    const { calls } = mockFetch(() => json(409, { code: "other.conflict" }));
    await notifyHipe("203.0.113.10", "1h");
    expect(calls).toHaveLength(1);
  });
});

describe("notifyHipe: IP already known to HiPe (409 ip.duplicate)", () => {
  it("extends the exact temporary whitelist entry", async () => {
    const { calls } = hipeWithExisting([entry({ _id: "net", cidr: "203.0.113.0/24", prefixLength: 24 }), entry({ _id: "abc/1" })]);
    await notifyHipe("203.0.113.11", "1h");

    expect(calls.map((c) => c.method)).toEqual(["POST", "GET", "PUT"]);
    expect(calls[1]?.url).toBe(`${HIPE}?search=203.0.113.11&limit=50`);
    expect(calls[2]).toMatchObject({
      url: `${HIPE}/abc%2F1`,
      headers: { "x-api-key": "test-hipe-key" },
      body: { expiresAt: IN_1H },
    });
  });

  it("recognises the exact entry of an IPv6 address (/128)", async () => {
    const { calls } = hipeWithExisting([entry({ cidr: "2001:DB8:0:0:0:0:0:1/128", version: 6, prefixLength: 128 })]);
    await notifyHipe("2001:db8::1", "1h");
    expect(calls.map((c) => c.method)).toEqual(["POST", "GET", "PUT"]);
  });

  it.each([
    ["only a network contains it", [entry({ cidr: "203.0.113.0/24", prefixLength: 24 })]],
    ["the search only returns a neighbour", [entry({ cidr: "203.0.113.111/32" })]],
    ["the entry has no readable address", [entry({ cidr: undefined })]],
    ["the entry was not created by G8Keeper", [entry({ source: "manual" })]],
    ["no entry is found", []],
    ["the entry is on the blacklist", [entry({ list: "blacklist" })]],
    ["the entry is disabled", [entry({ active: false })]],
    ["the entry is permanent", [entry({ expiresAt: null })]],
    ["the entry comes from a threat feed", [entry({ source: "external_feed" })]],
    ["the entry is already valid for longer", [entry({ expiresAt: "2026-10-26T00:00:00.000Z" })]],
  ])("touches nothing when %s", async (_case, found) => {
    const { calls } = hipeWithExisting(found);
    await notifyHipe("203.0.113.11", "1h");
    expect(calls.map((c) => c.method)).toEqual(["POST", "GET"]);
  });

  it("a failed search or update has no consequence", async () => {
    mockFetch(({ method }) => (method === "POST" ? duplicate() : json(403, { title: "Forbidden" })));
    await expect(notifyHipe("203.0.113.13", "1h")).resolves.toBeUndefined();

    mockFetch(({ method }) => {
      if (method === "POST") return duplicate();
      throw new TypeError("fetch failed");
    });
    await expect(notifyHipe("203.0.113.13", "1h")).resolves.toBeUndefined();
  });
});

describe("isValidTrustDuration", () => {
  it("only accepts 1h, 6h and 24h", () => {
    for (const ok of ["1h", "6h", "24h"]) expect(isValidTrustDuration(ok)).toBe(true);
    for (const ko of ["2h", "1H", "", 1, null, undefined, ["1h"]]) expect(isValidTrustDuration(ko)).toBe(false);
  });
});

describe("normalizeIp", () => {
  it("strips the IPv4-mapped prefix and leaves other addresses unchanged", () => {
    expect(normalizeIp("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(normalizeIp("192.0.2.1")).toBe("192.0.2.1");
    expect(normalizeIp("2001:db8::ffff:1")).toBe("2001:db8::ffff:1");
  });
});

describe("sameAddress", () => {
  it("compares addresses, not text", () => {
    expect(sameAddress("203.0.113.4", "203.0.113.4")).toBe(true);
    expect(sameAddress("203.0.113.4/32", "203.0.113.4")).toBe(true);
    expect(sameAddress("::ffff:203.0.113.4", "203.0.113.4")).toBe(true);
    expect(sameAddress("2001:DB8:0:0:0:0:0:1", "2001:db8::1")).toBe(true);
    expect(sameAddress("2001:db8::1/128", "2001:db8::1")).toBe(true);
    expect(sameAddress("203.0.113.45", "203.0.113.4")).toBe(false);
    expect(sameAddress("203.0.113.0/24", "203.0.113.4")).toBe(false);
    expect(sameAddress("2001:db8::10", "2001:db8::1")).toBe(false);
    expect(sameAddress(undefined, "203.0.113.4")).toBe(false);
  });
});
