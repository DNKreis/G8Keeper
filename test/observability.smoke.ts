/**
 * Smoke test: JSON logs + metrics, and above all a GUARANTEE that no segment of
 * the secret sequence and no token appears in the logs or the metrics.
 *
 * Usage: node test/observability.smoke.ts
 * The test reruns itself as a child process to capture the logger's real stdout.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SEGMENTS = ["/seg-aaa111", "/seg-bbb222", "/seg-ccc333"];

if (process.argv[2] !== "--child") {
  const child = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "--child"], {
    encoding: "utf8",
    env: {
      ...process.env,
      SEQUENCE_PATHS: SEGMENTS.join(","),
      HIPE_API_URL: "http://127.0.0.1:1/api/ips",
      HIPE_API_KEY: "KEY-SECRET-hipe",
      FORTIGATE_URL: "http://127.0.0.1:1/fgt",
      FORTIGATE_API_KEY: "KEY-SECRET-fgt",
      FORTIGATE_OBJECT_NAME: "SMOKE-DYN-WHITELIST",
      FORTIGATE_PENDING_REMOVALS_PATH: "/tmp/g8-smoke-pending.json",
      LOG_LEVEL: "info",
    },
  });
  assert.equal(child.status, 0, `child failed:\n${child.stdout}\n${child.stderr}`);

  const out = child.stdout;
  const logLines = out
    .split("\n")
    .filter((l) => l.startsWith("{"))
    .map((l) => JSON.parse(l) as Record<string, unknown>);
  const logsText = logLines.map((l) => JSON.stringify(l)).join("\n");
  const metrics = out.split("---METRICS---")[1] ?? "";

  // 1. No secret in the logs or the metrics
  for (const secret of [...SEGMENTS, "seg-aaa111", "KEY-SECRET-hipe", "KEY-SECRET-fgt"]) {
    assert.ok(!logsText.includes(secret), `secret "${secret}" found in the logs`);
    assert.ok(!metrics.includes(secret), `secret "${secret}" found in the metrics`);
  }
  const token = out.split("---TOKEN---")[1]?.split("\n")[0]?.trim() ?? "";
  assert.ok(token.length > 20, "test token not found");
  assert.ok(!logsText.includes(token), "the anti-replay token must never be logged");
  assert.ok(!metrics.includes(token), "the anti-replay token must never appear in the metrics");
  console.log("OK no secret (segments, token, keys) in the logs or the metrics");

  // 2. Logs are structured, useful JSON
  const requests = logLines.filter((l) => l["event"] === "request");
  assert.ok(requests.length >= 5, "one log line per request expected");
  assert.ok(requests.some((r) => r["path"] === "<step>" && r["sequence"] === "PROGRESSED"));
  assert.ok(requests.some((r) => r["path"] === "<step>" && r["sequence"] === "COMPLETED" && r["status"] === 302));
  assert.ok(requests.some((r) => r["path"] === "/unknown-probe" && r["status"] === 404));
  assert.ok(requests.some((r) => r["path"] === "<masked>" && r["status"] === 404));
  assert.ok(logLines.some((l) => l["event"] === "sequence_completed"));
  assert.ok(requests.every((r) => r["service"] === "g8keeper" && r["level"] === "info"));
  console.log("OK structured JSON logs (sequence paths masked, unknown paths kept)");

  // 3. Metrics
  assert.match(metrics, /g8keeper_sequence_attempts_total\{result="completed"\} 1/);
  // not_completed: out-of-order segment, 2 successful steps, unknown probe, mistyped segment,
  // /success (which also goes through the engine). Successful steps and errors are merged: no
  // oracle on the segments.
  assert.match(metrics, /g8keeper_sequence_attempts_total\{result="not_completed"\} 6/);
  assert.doesNotMatch(metrics, /result="(progressed|no_match)"/);
  assert.doesNotMatch(metrics, /g8keeper_sequence_states/);
  assert.match(metrics, /g8keeper_token_consumptions_total\{result="valid"\} 1/);
  assert.match(metrics, /g8keeper_http_responses_total\{status="404"\} /);
  assert.match(metrics, /g8keeper_pending_decisions 1/);
  assert.match(metrics, /g8keeper_fortigate_pending_removals 0/);
  assert.match(metrics, /process_cpu_user_seconds_total/);
  console.log("OK sequence, token, decision and Fortigate metrics");
  process.exit(0);
}

// ---------------- Child process: exercises the real middlewares ----------------
// Dynamic imports: in ESM, static imports are hoisted and would load the config
// (which requires the environment variables) in the parent process.
const http = (await import("node:http")).default;
const express = (await import("express")).default;
const { requestLogger } = await import("../src/middlewares/requestLogger.ts");
const { requireValidClientIp } = await import("../src/middlewares/clientIp.ts");
const { sequenceMiddleware } = await import("../src/middlewares/sequenceMiddleware.ts");
const { successRoute } = await import("../src/routes/successRoute.ts");
const { registry } = await import("../src/observability.ts");

function call(port: number, path: string): Promise<{ status: number; location?: string; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path }, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, location: res.headers.location, body }));
      })
      .on("error", reject);
  });
}

async function main(): Promise<void> {
  const app = express();
  app.set("trust proxy", 1);
  app.use(requestLogger);
  app.use(requireValidClientIp);
  app.use(sequenceMiddleware);
  app.use(successRoute);
  app.use((_req, res) => res.status(404).end());
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;

  await call(port, "/seg-bbb222"); // out of order: no_match (reset)
  await call(port, "/seg-aaa111"); // progressed
  await call(port, "/seg-bbb222"); // progressed
  const last = await call(port, "/seg-ccc333"); // completed -> 302 /success?token=...
  assert.equal(last.status, 302);
  const token = new URL(last.location ?? "", "http://x").searchParams.get("token") ?? "";
  await call(port, "/unknown-probe"); // silent 404, path kept in the log
  await call(port, "/seg-aaa111/"); // mistyped segment: masked in the log
  const ok = await call(port, `/success?token=${token}`); // success page
  assert.equal(ok.status, 200);

  process.stdout.write(`---TOKEN---${token}\n`);
  process.stdout.write(`---METRICS---${await registry.metrics()}`);
  server.close();
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
