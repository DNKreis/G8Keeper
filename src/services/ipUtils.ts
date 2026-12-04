import { BlockList, isIP } from "node:net";

/**
 * Normalises an IP before sending it to an external API.
 *
 * Express (through Node) sometimes represents an IPv4 address as an
 * "IPv4-mapped" IPv6 address, e.g. "::ffff:192.168.1.10". External APIs
 * (HiPe, Fortigate) may not handle that mixed format, so the prefix is
 * stripped to get the plain IPv4 address back. A real IPv6 address
 * (without that prefix) is passed through unchanged.
 */
export function normalizeIp(ip: string): string {
  const IPV4_MAPPED_PREFIX = "::ffff:";
  if (ip.startsWith(IPV4_MAPPED_PREFIX)) {
    return ip.slice(IPV4_MAPPED_PREFIX.length);
  }
  return ip;
}

/**
 * The client IP, normalised, or `null` if it is not an IP address.
 *
 * `req.ip` comes from X-Forwarded-For (see `trust proxy` in app.ts) and
 * Express does not check its format: a request that reaches the app
 * without going through a proxy that rewrites that header (or with too
 * large a TRUST_PROXY_HOPS) can put any string there, including a whole
 * network ("0.0.0.0/0") or HTML. That value then goes to HiPe, Fortigate
 * and the success page, so only a single IP address is accepted.
 */
export function validClientIp(ip: string | undefined): string | null {
  if (ip === undefined) {
    return null;
  }
  const normalized = normalizeIp(ip);
  return isIP(normalized) === 0 ? null : normalized;
}

/**
 * `true` if `value` (optionally written with a /32 or /128 suffix) is the
 * same address as `ip`, whatever their notation: "2001:DB8::1" and
 * "2001:db8:0:0:0:0:0:1" are the same address, "203.0.113.4" and
 * "203.0.113.45" are not.
 */
export function sameAddress(value: unknown, ip: string): boolean {
  if (typeof value !== "string") {
    return false;
  }
  const address = normalizeIp(value.replace(/\/(32|128)$/, ""));
  const family = isIP(address);
  if (family === 0 || family !== isIP(ip)) {
    return false;
  }
  const type = family === 4 ? "ipv4" : "ipv6";
  const list = new BlockList();
  list.addAddress(address, type);
  return list.check(ip, type);
}
