import express, { type NextFunction, type Request, type Response } from "express";
import { config } from "./config.ts";
import { requireValidClientIp } from "./middlewares/clientIp.ts";
import { requestLogger } from "./middlewares/requestLogger.ts";
import { sequenceMiddleware } from "./middlewares/sequenceMiddleware.ts";
import { silentNotFound } from "./middlewares/silentNotFound.ts";
import { successRoute } from "./routes/successRoute.ts";
import { chooseDurationRoute } from "./routes/chooseDurationRoute.ts";
import { logger, serveHealthPort } from "./observability.ts";

/**
 * The Express application, without listening or background work:
 * index.ts starts it, tests import it on its own.
 */
const app = express();

/**
 * By default Express adds an "X-Powered-By: Express" header to every
 * response. That reveals the tech stack to any external scan, which goes
 * against the application's invisibility principle.
 */
app.disable("x-powered-by");

/**
 * IMPORTANT: a reverse proxy (Traefik) sits upstream. Without this
 * setting, Express believes the request comes from the proxy itself
 * rather than from the real client. `trust proxy` tells Express how many
 * proxies to trust when reading the X-Forwarded-For header.
 */
app.set("trust proxy", config.trustProxyHops);

/**
 * Healthcheck: the same Express app, also exposed on a dedicated second
 * port (see index.ts). That port only serves monitoring; it is
 * recognised by the connection's local port (not by a route), so nothing
 * more is exposed on the main port and the request has no chance of
 * going through the sequence logic, the logging, etc. Must stay the very
 * first middleware.
 */
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.socket.localPort === config.healthcheckPort) {
    // Empty 200 for everything, except GET /metrics (Prometheus scrape, see observability.ts).
    serveHealthPort(req, res);
    return;
  }
  next();
});

/**
 * Logging must see EVERY request, including those that end in a silent
 * 404. That is actually the main point here: spotting attempts, valid or
 * not.
 */
app.use(requestLogger);

/**
 * A client IP that is not a valid address (forged X-Forwarded-For) stops
 * here, with the uniform 404: it reaches neither the sequence, nor HiPe,
 * nor Fortigate, nor the success page.
 */
app.use(requireValidClientIp);

/**
 * The sequence engine: evaluates each request against the source IP's
 * current progress. Only answers directly when the sequence is complete
 * (redirect); otherwise lets the request fall through to the silent
 * catch-all below.
 */
app.use(sequenceMiddleware);

/**
 * /success route: only answers when a valid anti-replay token (not
 * expired, not consumed, same IP) is provided. Otherwise falls through to
 * the catch-all — the same invisibility principle as for the sequence
 * segments.
 */
app.use(successRoute);

/**
 * Trust duration choice, with its own confined JSON parsing (see
 * chooseDurationRoute.ts for why).
 */
app.use(chooseDurationRoute);

/** Everything else: uniform 404 (see silentNotFound.ts). */
app.use(silentNotFound);

/**
 * Unexpected error in a middleware: logged on the server, but the client
 * gets the same 404 as everywhere else. Express's default handler would
 * answer 500, with the stack trace outside production. The 4-parameter
 * signature is what makes Express treat it as an error handler.
 */
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  logger.error({ event: "unhandled_error", err }, "Unexpected error while handling a request");
  if (res.headersSent) {
    res.end();
    return;
  }
  silentNotFound(req, res);
});

export default app;
