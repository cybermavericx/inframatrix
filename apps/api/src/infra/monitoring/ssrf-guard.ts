import { BlockList, isIP } from 'net';
import { promises as dns } from 'dns';

/**
 * DNS for the monitor: c-ares (`Resolver`), not `dns.lookup`. lookup runs getaddrinfo on libuv's small
 * shared thread pool (4 threads, also used by password hashing and file I/O) and has no timeout, so
 * slow DNS for a few sites could stall logins. The Resolver is asynchronous, bounded (3 s × 2 tries)
 * and asks the configured DNS servers, as the outside world does (it does not read /etc/hosts).
 */
const resolver = new dns.Resolver({ timeout: 3000, tries: 2 });

/** A and AAAA records (IPv4 first). `localhost` names are answered locally as loopback. */
export async function resolveHost(
  host: string,
): Promise<{ address: string; family: 4 | 6 }[]> {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost'))
    return [{ address: '127.0.0.1', family: 4 }];
  const [v4, v6] = await Promise.allSettled([
    resolver.resolve4(h),
    resolver.resolve6(h),
  ]);
  return [
    ...(v4.status === 'fulfilled' ? v4.value : []).map((address) => ({
      address,
      family: 4 as const,
    })),
    ...(v6.status === 'fulfilled' ? v6.value : []).map((address) => ({
      address,
      family: 6 as const,
    })),
  ];
}

/**
 * SSRF guard for the site monitor. Monitored URLs are typed by users, and the monitor requests them
 * from inside our server — so every target (and every redirect hop) must resolve ONLY to public
 * internet addresses, on the web ports, before a connection is made. The caller then connects to the
 * exact address vetted here (pinned lookup), so DNS cannot switch to an internal address in between.
 */

const blocked = new BlockList();
// IPv4: "this network", private, CGNAT, loopback, link-local (incl. cloud metadata 169.254.169.254),
// IETF/test/benchmark ranges, 6to4 relay, multicast, reserved + broadcast.
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(net, prefix, 'ipv4');
// IPv6: unspecified, loopback, IPv4-mapped/translated, NAT64, discard, Teredo, documentation, 6to4,
// unique-local, link-local, multicast.
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  blocked.addSubnet(net, prefix, 'ipv6');

const loopback = new BlockList();
loopback.addSubnet('127.0.0.0', 8, 'ipv4');
loopback.addAddress('::1', 'ipv6');

/** Dev/QA only: lets the QA suite point the monitor at local test servers. Ignored in production, and
 *  it never opens private, link-local or metadata ranges — only 127.0.0.0/8 and ::1. */
export function loopbackAllowed(): boolean {
  return (
    process.env.NODE_ENV !== 'production' &&
    process.env.MONITOR_ALLOW_LOOPBACK === 'true'
  );
}

/** The 8 16-bit groups of an IPv6 address (handles `::` and an embedded dotted IPv4 tail). */
function v6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase().split('%')[0];
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    s =
      s.slice(0, v4.index) +
      `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : null;
  const groups =
    t === null
      ? h
      : [...h, ...Array<string>(8 - h.length - t.length).fill('0'), ...t];
  if (groups.length !== 8) return null;
  return groups.map((g) => parseInt(g || '0', 16));
}

/** An IPv4-mapped IPv6 address (::ffff:a.b.c.d, ::ffff:7f00:1, 0:0:0:0:0:ffff:…) is judged by its
 *  IPv4 part. (Not done with a ::ffff:0:0/96 BlockList rule: Node's BlockList also applies that rule
 *  to plain IPv4 checks, which would refuse every public IPv4 address.) */
function normalise(ip: string): { ip: string; family: 4 | 6 } {
  if (isIP(ip) !== 6) return { ip, family: 4 };
  const g = v6Groups(ip);
  if (g && g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return {
      ip: `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`,
      family: 4,
    };
  }
  return { ip, family: 6 };
}

export function isPublicAddress(
  ip: string,
  allowLoopback = loopbackAllowed(),
): boolean {
  if (!isIP(ip)) return false;
  const n = normalise(ip);
  const type = n.family === 6 ? 'ipv6' : 'ipv4';
  if (allowLoopback && loopback.check(n.ip, type)) return true;
  return !blocked.check(n.ip, type);
}

export class TargetRefused extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface VettedTarget {
  url: URL;
  host: string; // hostname without IPv6 brackets
  port: number;
  address: string; // the vetted IP to connect to
  family: 4 | 6;
  addresses: string[];
}

/** The URL the monitor actually checks for a stored environment URL. Many records hold a bare domain
 *  (`example.com`, `www.example.com`): with no scheme it is checked as https://, the same as the
 *  Projects page links it. A URL that names another scheme (`javascript:`, `ftp://`) is kept as typed,
 *  so vetUrl refuses it rather than turning it into a different URL. */
export function siteUrl(raw: string | null | undefined): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;
  // `scheme:` with no `//` (javascript:, mailto:, data:) — but not `host:port`
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) return s;
  return `https://${s.replace(/^\/+/, '')}`;
}

/** Parse and vet a URL: http/https, no credentials, port 80/443, every resolved address public. */
export async function vetUrl(
  raw: string,
  allowLoopback = loopbackAllowed(),
): Promise<VettedTarget> {
  let url: URL;
  try {
    url = new URL(siteUrl(raw));
  } catch {
    throw new TargetRefused('BAD_URL', 'Not a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new TargetRefused('BAD_SCHEME', 'Only http and https are monitored');
  if (url.username || url.password)
    throw new TargetRefused(
      'CREDENTIALS',
      'URLs with a user name or password are not monitored',
    );
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new TargetRefused('BAD_URL', 'No host name');
  const port = url.port
    ? Number(url.port)
    : url.protocol === 'https:'
      ? 443
      : 80;

  let addresses: { address: string; family: number }[];
  if (isIP(host)) addresses = [{ address: host, family: isIP(host) }];
  else addresses = await resolveHost(host);
  if (!addresses.length)
    throw new TargetRefused('DNS', 'Host name does not resolve');
  // Strict: if ANY address is internal, refuse the whole target (no mixed public/private answers).
  const allLoop =
    allowLoopback &&
    addresses.every((a) =>
      loopback.check(
        normalise(a.address).ip,
        normalise(a.address).family === 6 ? 'ipv6' : 'ipv4',
      ),
    );
  for (const a of addresses) {
    if (!isPublicAddress(a.address, allowLoopback))
      throw new TargetRefused('INTERNAL', 'Skipped: private/internal address');
  }
  if (port !== 80 && port !== 443 && !allLoop)
    throw new TargetRefused('BAD_PORT', 'Only ports 80 and 443 are monitored');
  const first = addresses[0];
  return {
    url,
    host,
    port,
    address: first.address,
    family: first.family === 6 ? 6 : 4,
    addresses: addresses.map((a) => a.address),
  };
}

/** A `lookup` for http/tls that always answers with the vetted address (no second DNS query). */
export function pinnedLookup(t: VettedTarget) {
  return (
    _host: string,
    opts: { all?: boolean } | number | undefined,
    cb: (...args: unknown[]) => void,
  ) => {
    const all = typeof opts === 'object' && opts?.all;
    // answer asynchronously, like a real lookup: net/tls set up the socket after calling lookup, and a
    // synchronous answer that fails at once (e.g. ENETUNREACH) reaches a half-built TLS socket
    process.nextTick(() => {
      if (all) cb(null, [{ address: t.address, family: t.family }]);
      else cb(null, t.address, t.family);
    });
  };
}
