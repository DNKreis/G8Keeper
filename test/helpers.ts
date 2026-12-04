import http from "node:http";
import type { AddressInfo } from "node:net";
import { vi } from "vitest";

export interface CallResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export interface CallOptions {
  method?: string;
  /** Client IP as Traefik forwards it (last value of X-Forwarded-For). */
  ip?: string;
  headers?: Record<string, string>;
  body?: string;
}

/**
 * Raw HTTP request (node:http, not fetch: `fetch` is replaced by a mock in
 * the tests that simulate HiPe and Fortigate).
 */
export function call(port: number, path: string, options: CallOptions = {}): Promise<CallResult> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.ip) {
    headers["x-forwarded-for"] = options.ip;
  }
  if (options.body !== undefined) {
    headers["content-type"] ??= "application/json";
    headers["content-length"] = String(Buffer.byteLength(options.body));
  }
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method: options.method ?? "GET", headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end(options.body);
  });
}

export function listen(handler: http.RequestListener, port = 0): Promise<http.Server> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

export function portOf(server: http.Server): number {
  return (server.address() as AddressInfo).port;
}

export async function freePort(): Promise<number> {
  const server = await listen(() => undefined);
  const port = portOf(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * Replaces `fetch` with a fake HiPe / Fortigate. `respond` receives each
 * call and returns the simulated response; `calls` keeps them in order.
 */
export function mockFetch(respond: (call: FetchCall) => Response | Promise<Response> = () => new Response(null, { status: 201 })) {
  const calls: FetchCall[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = init?.body;
    const entry: FetchCall = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof raw === "string" ? JSON.parse(raw) : undefined,
    };
    calls.push(entry);
    return respond(entry);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

export function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}
