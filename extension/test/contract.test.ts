import { describe, expect, it } from "vitest";
import cases from "../../contract/instances.json";
import exportFile from "../../contract/export.json";
import expected from "../../contract/export-expected.json";
import successPage from "../../contract/success-page.html?raw";
import { parseDecision } from "../lib/knock";
import { importConfig } from "../lib/transfer";
import { validateInstance } from "../lib/validation";

/** Files shared with the server and the Android app (see contract/README.md). */
describe("shared contract", () => {
  it.each(cases)("validates: $case", ({ instance, others, errors, warnings }) => {
    const result = validateInstance(instance, others);
    expect(Object.keys(result.errors).sort()).toEqual(errors);
    expect(result.warnings).toHaveLength(warnings);
  });

  it("reads the reference export", async () => {
    const { password, instances, settings } = expected;
    expect(await importConfig(JSON.stringify(exportFile), password)).toEqual({ instances, settings, rejected: 0 });
  });

  it("reads the decision from the reference success page", () => {
    expect(parseDecision(successPage)).toEqual({ decisionId: "abc123", durations: ["1h", "6h", "24h"], timeoutSeconds: 120 });
  });
});
