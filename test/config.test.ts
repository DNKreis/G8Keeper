import { afterEach, describe, expect, it, vi } from "vitest";

// config.ts is read on import: each case reloads the module with its own environment.
async function loadConfig(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [name, value] of Object.entries(env)) {
    vi.stubEnv(name, value);
  }
  return (await import("../src/config.ts")).config;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("SEQUENCE_PATHS", () => {
  it("accepts 3 to 5 segments and ignores extra spaces and commas", async () => {
    const config = await loadConfig({ SEQUENCE_PATHS: " /seg-aaa111 , /seg-bbb222,, /seg-ccc333 ,/seg-ddd444,/seg-eee555 " });
    expect(config.sequencePaths).toEqual(["/seg-aaa111", "/seg-bbb222", "/seg-ccc333", "/seg-ddd444", "/seg-eee555"]);
  });

  it("is required", async () => {
    await expect(loadConfig({ SEQUENCE_PATHS: undefined })).rejects.toThrow(/SEQUENCE_PATHS environment variable is required/);
    await expect(loadConfig({ SEQUENCE_PATHS: "" })).rejects.toThrow(/SEQUENCE_PATHS environment variable is required/);
  });

  it("refuses fewer than 3 or more than 5 segments", async () => {
    await expect(loadConfig({ SEQUENCE_PATHS: "/seg-aaa111,/seg-bbb222" })).rejects.toThrow(/3 to 5 segments, found 2/);
    await expect(loadConfig({ SEQUENCE_PATHS: "/seg-aaa111,/seg-bbb222,/seg-ccc333,/seg-ddd444,/seg-eee555,/seg-fff666" })).rejects.toThrow(/3 to 5 segments, found 6/);
  });

  it("refuses a segment that does not start with /", async () => {
    await expect(loadConfig({ SEQUENCE_PATHS: "/seg-aaa111,seg-bbb222,/seg-ccc333" })).rejects.toThrow(/SEQUENCE_PATHS segment #2: must start with "\/"/);
  });

  it.each(["/a?x=1", "/a#x", "/a b", "//a", "/"])("refuses the never-matching segment %s", async (segment) => {
    await expect(loadConfig({ SEQUENCE_PATHS: `/seg-aaa111,${segment},/seg-ccc333` })).rejects.toThrow(/is invalid/);
  });

  it.each(["/seg.aaa111", "/seg/aaa111", "/seg%41aa111", "/séquence1", "/seg+aaa111"])(
    "refuses the segment %s, outside the base64url alphabet",
    async (segment) => {
      await expect(loadConfig({ SEQUENCE_PATHS: `/seg-aaa111,${segment},/seg-ccc333` })).rejects.toThrow(
        /segment #2: only letters, digits/,
      );
    },
  );

  it.each(["/success", "/choose-duration", "/favicon.ico", "/robots.txt"])("refuses the reserved path %s", async (segment) => {
    await expect(loadConfig({ SEQUENCE_PATHS: `/seg-aaa111,${segment},/seg-ccc333` })).rejects.toThrow(/is reserved/);
  });

  it("refuses a segment shorter than 8 characters after the /", async () => {
    await expect(loadConfig({ SEQUENCE_PATHS: "/seg-aaa111,/abcdefg,/seg-ccc333" })).rejects.toThrow(/SEQUENCE_PATHS segment #2 is too short/);
    const config = await loadConfig({ SEQUENCE_PATHS: "/seg-aaa111,/abcdefgh,/seg-ccc333" });
    expect(config.sequencePaths[1]).toBe("/abcdefgh");
  });

  it("never reveals a segment in its error messages", async () => {
    for (const value of ["/seg-aaa111,/secret1,/seg-ccc333", "/seg-aaa111,/secret12?,/seg-ccc333", "/seg-aaa111,secret123,/seg-ccc333"]) {
      await expect(loadConfig({ SEQUENCE_PATHS: value })).rejects.toThrow(/^(?!.*secret)/);
    }
  });

  it("refuses the same segment twice", async () => {
    await expect(loadConfig({ SEQUENCE_PATHS: "/seg-aaa111,/seg-bbb222,/seg-aaa111" })).rejects.toThrow(/twice/);
  });
});

describe("numeric values", () => {
  it.each([
    ["SEQUENCE_STEP_TIMEOUT_SECONDS", "twenty"],
    ["SEQUENCE_STEP_TIMEOUT_SECONDS", "2O"],
    ["TOKEN_TTL_SECONDS", "60s"],
    ["TOKEN_TTL_SECONDS", "0"],
    ["DECISION_TIMEOUT_SECONDS", "-5"],
    ["FORTIGATE_BRIDGE_DURATION_SECONDS", "1.5"],
    ["PORT", "70000"],
    ["TRUST_PROXY_HOPS", "true"],
  ])("%s=%s prevents startup", async (name, value) => {
    await expect(loadConfig({ [name]: value })).rejects.toThrow(new RegExp(`${name} must be an integer`));
  });

  it("PORT and HEALTHCHECK_PORT must differ", async () => {
    await expect(loadConfig({ PORT: "4000", HEALTHCHECK_PORT: "4000" })).rejects.toThrow(/must be different/);
  });
});

describe("other variables", () => {
  it.each(["HIPE_API_KEY", "FORTIGATE_API_KEY"])("%s refuses the placeholder value", async (name) => {
    await expect(loadConfig({ [name]: "change-me" })).rejects.toThrow(/placeholder value/);
  });

  it.each(["HIPE_API_URL", "FORTIGATE_URL"])("%s must be an http(s) URL", async (name) => {
    await expect(loadConfig({ [name]: "not a url" })).rejects.toThrow(/valid URL/);
    await expect(loadConfig({ [name]: "ftp://host/x" })).rejects.toThrow(/http\(s\)/);
  });

  it("LOG_LEVEL must be a known level", async () => {
    await expect(loadConfig({ LOG_LEVEL: "verbose" })).rejects.toThrow(/LOG_LEVEL/);
  });
});

describe("required variables", () => {
  it.each(["HIPE_API_URL", "HIPE_API_KEY", "FORTIGATE_URL", "FORTIGATE_API_KEY", "FORTIGATE_OBJECT_NAME"])(
    "missing %s prevents startup",
    async (name) => {
      await expect(loadConfig({ [name]: undefined })).rejects.toThrow(new RegExp(`${name} environment variable is required`));
    },
  );
});

describe("default values", () => {
  it("apply to missing or empty variables", async () => {
    const config = await loadConfig({ PORT: "", HEALTHCHECK_PORT: undefined, TRUST_PROXY_HOPS: undefined });
    expect(config.port).toBe(3000);
    expect(config.healthcheckPort).toBe(31547);
    expect(config.trustProxyHops).toBe(1);
    expect(config.sequenceStepTimeoutMs).toBe(20_000);
    expect(config.successTokenTtlMs).toBe(60_000);
    expect(config.decisionTimeoutMs).toBe(120_000);
    expect(config.fortigateBridgeDurationMs).toBe(300_000);
  });

  it("durations are given in seconds", async () => {
    const config = await loadConfig({ SEQUENCE_STEP_TIMEOUT_SECONDS: "5", TOKEN_TTL_SECONDS: "10" });
    expect(config.sequenceStepTimeoutMs).toBe(5_000);
    expect(config.successTokenTtlMs).toBe(10_000);
  });
});
