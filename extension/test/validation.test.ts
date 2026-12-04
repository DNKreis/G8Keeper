import { describe, expect, it } from "vitest";
import { normalizeBaseUrl, originPatterns, parsePaths, validateInstance, validatePaths } from "../lib/validation";
import { instance } from "./helpers";

describe("normalizeBaseUrl", () => {
  it("keeps the bare origin", () => {
    expect(normalizeBaseUrl(" https://gate.example.com/ ")).toBe("https://gate.example.com");
    expect(normalizeBaseUrl("http://localhost:3000")).toBe("http://localhost:3000");
  });
  it("refuses a path, a query, credentials or another protocol", () => {
    for (const value of ["https://gate.example.com/x", "https://gate.example.com/?a=1", "https://u:p@gate.example.com", "ftp://gate.example.com", "gate.example.com", ""]) {
      expect(normalizeBaseUrl(value), value).toBeNull();
    }
  });
});

describe("segments", () => {
  it("are entered one per line or comma-separated", () => {
    expect(parsePaths(" /a \n\n/b,/c ")).toEqual(["/a", "/b", "/c"]);
  });
  it("follow the SEQUENCE_PATHS rules", () => {
    expect(validatePaths(["/seg-aaa1", "/seg-bbb2", "/seg-ccc3"])).toBeNull();
    expect(validatePaths(["/seg-aaa1", "/seg-bbb2", "/seg-ccc3", "/seg-ddd4", "/seg-eee5"])).toBeNull();
    expect(validatePaths(["/seg-aaa1", "/seg-bbb2"])).toMatch(/3 to 5 segments/);
    expect(validatePaths(["/seg-aaa1", "/seg-bbb2", "/seg-ccc3", "/seg-ddd4", "/seg-eee5", "/seg-fff6"])).toMatch(/3 to 5 segments/);
    expect(validatePaths(["/seg-aaa1", "seg-bbb2", "/seg-ccc3"])).toMatch(/starts with/);
  });
  it("refuse what would change the requested URL", () => {
    for (const bad of ["//other.host", "/seg-ccc3?x", "/seg-ccc3#x", "/seg ccc3", "/"]) expect(validatePaths(["/seg-aaa1", "/seg-bbb2", bad]), bad).toMatch(/Invalid segment/);
  });
  it("refuse characters outside the base64url alphabet, like the server", () => {
    for (const bad of ["/seg.ccc33", "/seg/ccc33", "/seg%41cc33", "/séquence1"]) {
      expect(validatePaths(["/seg-aaa1", "/seg-bbb2", bad]), bad).toMatch(/Only letters/);
    }
  });
  it("refuse reserved paths and duplicates, like the server", () => {
    for (const reserved of ["/success", "/choose-duration", "/favicon.ico"]) {
      expect(validatePaths(["/seg-aaa1", "/seg-bbb2", reserved]), reserved).toMatch(/reserved/);
    }
    expect(validatePaths(["/seg-aaa1", "/seg-bbb2", "/seg-aaa1"])).toMatch(/identical/);
  });
  it("refuse a segment shorter than 8 characters, like the server", () => {
    expect(validatePaths(["/seg-aaa1", "/seg-bbb2", "/abcdefg"])).toMatch(/too short/);
    expect(validatePaths(["/seg-aaa1", "/seg-bbb2", "/abcdefgh"])).toBeNull();
  });
});

describe("validateInstance", () => {
  it("accepts a valid instance", () => {
    expect(validateInstance(instance())).toEqual({ errors: {}, warnings: [] });
  });
  it("reports each invalid field", () => {
    const { errors } = validateInstance(instance({ name: " ", color: "blue", baseUrl: "https://x/y", paths: ["/a"], delayMs: -1, probeUrl: "not a url" }));
    expect(Object.keys(errors).sort()).toEqual(["baseUrl", "color", "delayMs", "name", "paths", "probeUrl"]);
  });
  it("refuses two instances with the same name, but not the instance itself", () => {
    const a = instance();
    expect(validateInstance(a, [a]).errors.name).toBeUndefined();
    expect(validateInstance({ ...a, id: "i2", name: "home" }, [a]).errors.name).toMatch(/already/);
  });
  it("warns about a delay close to the server step timeout and about http off the local machine", () => {
    expect(validateInstance(instance({ delayMs: 16_000 })).warnings[0]).toMatch(/step timeout/);
    expect(validateInstance(instance({ baseUrl: "http://gate.example.com" })).warnings[0]).toMatch(/in clear/);
    expect(validateInstance(instance({ baseUrl: "http://localhost:3000" })).warnings).toEqual([]);
  });
});

it("permissions cover G8Keeper and the probe, all ports, without duplicates", () => {
  expect(originPatterns(instance({ baseUrl: "http://localhost:3000", probeUrl: "https://nas.example.com:5001/x" }))).toEqual([
    "http://localhost/*",
    "https://nas.example.com/*",
  ]);
  expect(originPatterns(instance({ baseUrl: "http://localhost:3000", probeUrl: "http://localhost:8080/" }))).toEqual(["http://localhost/*"]);
  expect(originPatterns(instance({ probeUrl: "" }))).toEqual(["https://gate.example.com/*"]);
});
