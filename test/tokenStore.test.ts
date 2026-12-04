import { describe, expect, it } from "vitest";
import { consumeToken, createToken } from "../src/services/tokenStore.ts";

// Default TOKEN_TTL_SECONDS: 60 s.
const T0 = 1_000_000;
const IP = "203.0.113.1";

describe("anti-replay tokens", () => {
  it("are unpredictable and all different", () => {
    const tokens = new Set(Array.from({ length: 50 }, () => createToken(IP, T0)));
    expect(tokens.size).toBe(50);
    for (const token of tokens) {
      expect(token).toMatch(/^[0-9a-f]{48}$/);
    }
  });

  it("are single use", () => {
    const token = createToken(IP, T0);
    expect(consumeToken(token, IP, T0 + 1)).toBe(true);
    expect(consumeToken(token, IP, T0 + 2)).toBe(false);
  });

  it("expire after their lifetime", () => {
    const valid = createToken(IP, T0);
    expect(consumeToken(valid, IP, T0 + 60_000)).toBe(true);
    const expired = createToken(IP, T0);
    expect(consumeToken(expired, IP, T0 + 60_001)).toBe(false);
  });

  it("are bound to the IP that completed the sequence", () => {
    const token = createToken(IP, T0);
    expect(consumeToken(token, "203.0.113.2", T0)).toBe(false);
    // A refusal for another IP does not consume the token.
    expect(consumeToken(token, IP, T0)).toBe(true);
  });

  it("an unknown token is refused", () => {
    expect(consumeToken("0".repeat(48), IP, T0)).toBe(false);
    expect(consumeToken("", IP, T0)).toBe(false);
  });
});
