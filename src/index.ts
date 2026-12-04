import type { Server } from "node:http";
import app from "./app.ts";
import { config } from "./config.ts";
import { replayPendingFortigateRemovals } from "./services/fortigateApi.ts";
import { logger } from "./observability.ts";

/**
 * Reschedules, right at startup, the Fortigate removals that were
 * pending before the container stopped (see fortigatePersistence.ts).
 * Done before `app.listen`: there is no reason to wait for HTTP traffic
 * to resume that background work.
 */
replayPendingFortigateRemovals();

/**
 * Express 5 hands a listen error (port taken, permission denied) to this
 * callback instead of throwing it: without a port, the app is useless,
 * so it stops instead of logging a start that did not happen.
 */
function onListening(event: string, port: number, message: string) {
  return (error?: Error): void => {
    if (error) {
      logger.fatal({ event: "listen_failed", port, err: error }, "Cannot listen on the port");
      process.exit(1);
    }
    logger.info({ event, port }, message);
  };
}

const servers: Server[] = [
  app.listen(config.port, onListening("server_started", config.port, "G8Keeper started")),

  /**
   * The same app listens a second time, on the healthcheck port. Since it
   * is really the same process / the same Express app, a 200 here proves
   * the service is actually running (not just that some unrelated process
   * is listening somewhere).
   */
  app.listen(
    config.healthcheckPort,
    onListening("healthcheck_started", config.healthcheckPort, "healthcheck and metrics listening"),
  ),
];

/**
 * Graceful shutdown on SIGTERM (docker stop) and SIGINT (Ctrl+C).
 * Otherwise Node running as PID 1 in a container ignores SIGTERM and
 * Docker waits 10 s before killing it. Pending Fortigate removals are
 * already on disk and replayed on the next start; pending decisions
 * (duration choices) are lost, like sequences in progress.
 */
function shutdown(signal: NodeJS.Signals): void {
  logger.info({ event: "server_stopping", signal }, "shutdown requested");
  for (const server of servers) {
    server.close();
    server.closeIdleConnections();
  }
  // A slow connection must not hold the shutdown forever.
  setTimeout(() => process.exit(0), 3000).unref();
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
