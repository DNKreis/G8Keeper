import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Test files run in parallel: each one writes its pending Fortigate
// removals to its own file, never to data/.
process.env["FORTIGATE_PENDING_REMOVALS_PATH"] ??= join(
  tmpdir(),
  `g8keeper-test-${randomBytes(6).toString("hex")}`,
  "pending-removals.json",
);
