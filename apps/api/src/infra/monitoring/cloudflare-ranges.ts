import { BlockList, isIP } from 'net';
import * as https from 'https';

/**
 * Cloudflare's published edge IP ranges — used to recognise a site whose DNS points at Cloudflare
 * (so "DNS does not point to our server" is expected, not an alert).
 * Embedded list fetched 2026-11-26 from https://www.cloudflare.com/ips-v4 and /ips-v6 (identical to
 * GET https://api.cloudflare.com/client/v4/ips). Refreshed daily from that fixed API host; if the
 * refresh fails or looks wrong, the last good list stays in use.
 */
const EMBEDDED_V4 = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
];
const EMBEDDED_V6 = [
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
];

function build(v4: string[], v6: string[]): BlockList {
  const list = new BlockList();
  for (const c of v4) {
    const [n, p] = c.split('/');
    list.addSubnet(n, Number(p), 'ipv4');
  }
  for (const c of v6) {
    const [n, p] = c.split('/');
    list.addSubnet(n, Number(p), 'ipv6');
  }
  return list;
}

let ranges = build(EMBEDDED_V4, EMBEDDED_V6);

export function isCloudflareIp(ip: string): boolean {
  const fam = isIP(ip);
  if (!fam) return false;
  return ranges.check(ip, fam === 6 ? 'ipv6' : 'ipv4');
}

const CIDR4 = /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/;
const CIDR6 = /^[0-9a-f:]+\/\d{1,3}$/i;

/** Daily refresh. Accepts the answer only if it is well-formed CIDRs of a sane size. */
export function refreshCloudflareRanges(): Promise<boolean> {
  return new Promise((resolve) => {
    const req = https.get(
      'https://api.cloudflare.com/client/v4/ips',
      { timeout: 10_000, headers: { 'User-Agent': 'InfraMatrix-Monitor/1.0' } },
      (res) => {
        if (res.statusCode !== 200) {
          res.destroy();
          return resolve(false);
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => {
          body += c;
          if (body.length > 64 * 1024) {
            res.destroy();
            resolve(false);
          }
        });
        res.on('end', () => {
          try {
            const j = JSON.parse(body) as {
              success?: boolean;
              result?: { ipv4_cidrs?: unknown; ipv6_cidrs?: unknown };
            };
            const v4 = j.result?.ipv4_cidrs,
              v6 = j.result?.ipv6_cidrs;
            const okList = (a: unknown, re: RegExp): a is string[] =>
              Array.isArray(a) &&
              a.length > 0 &&
              a.length < 200 &&
              a.every((x) => typeof x === 'string' && re.test(x));
            if (!j.success || !okList(v4, CIDR4) || !okList(v6, CIDR6))
              return resolve(false);
            ranges = build(v4, v6);
            resolve(true);
          } catch {
            resolve(false);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}
