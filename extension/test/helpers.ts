import type { Instance } from "../lib/types";

export function instance(overrides: Partial<Instance> = {}): Instance {
  return {
    id: "i1",
    name: "Home",
    color: "#2563eb",
    baseUrl: "https://gate.example.com",
    paths: ["/aaa11111", "/bbb22222", "/ccc33333"],
    delayMs: 0,
    probeUrl: "https://nas.example.com",
    ...overrides,
  };
}

/** Response whose `url` is the final one (after redirects), like the real fetch. */
export function response(url: string, status: number, body = ""): Response {
  const res = new Response(body, { status });
  Object.defineProperty(res, "url", { value: url });
  return res;
}
