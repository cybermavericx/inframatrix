import * as http from 'http';
import * as https from 'https';
import * as tls from 'tls';
import { isIP } from 'net';
import { pinnedLookup, resolveHost, TargetRefused, vetUrl } from './ssrf-guard';
import type { VettedTarget } from './ssrf-guard';

/**
 * Network probes for the site monitor — Node built-ins only. Hostile or broken servers are expected:
 * every probe has a hard timeout, reads no response body, caps header size and redirect count, and
 * returns only short, length-capped strings (the caller stores them as plain text).
 */

const UA = 'InfraMatrix-Monitor/1.0';
const MAX_REDIRECTS = 5;
const MAX_HEADER_BYTES = 16 * 1024;

export const clip = (
  s: string | number | null | undefined,
  n = 250,
): string | null => {
  if (s === null || s === undefined) return null;
  const t = String(s)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim();
  return t ? t.slice(0, n) : null;
};

export interface HttpResult {
  ok: boolean;
  status: number | null;
  ms: number | null;
  error: string | null;
  errorCode: string | null;
  protectedSite: boolean;
  finalHost: string | null;
  offsite: boolean;
  cfRay: boolean;
  refused: boolean;
}

/** example.com, www.example.com and shop.example.com count as the same site; another domain doesn't. */
export function sameSite(a: string, b: string): boolean {
  const strip = (h: string) =>
    h
      .toLowerCase()
      .replace(/^www\./, '')
      .replace(/\.$/, '');
  const x = strip(a),
    y = strip(b);
  return x === y || x.endsWith('.' + y) || y.endsWith('.' + x);
}

function oneRequest(
  urlStr: string,
  timeoutMs: number,
): Promise<{
  status: number;
  location: string | null;
  cfRay: boolean;
  host: string;
}> {
  return vetUrl(urlStr).then(
    (t) =>
      new Promise((resolve, reject) => {
        const mod = t.url.protocol === 'https:' ? https : http;
        const req = mod.request(
          {
            protocol: t.url.protocol,
            hostname: t.host,
            port: t.port,
            path: `${t.url.pathname}${t.url.search}`,
            method: 'GET',
            agent: false,
            lookup: pinnedLookup(t) as never,
            // SNI carries a host name only (RFC 6066: never an IP address)
            servername:
              t.url.protocol === 'https:' && !isIP(t.host) ? t.host : undefined,
            maxHeaderSize: MAX_HEADER_BYTES,
            headers: {
              'User-Agent': UA,
              Accept: 'text/html,*/*;q=0.8',
              'Accept-Encoding': 'identity',
              Connection: 'close',
            },
          },
          (res) => {
            const location =
              typeof res.headers.location === 'string'
                ? res.headers.location
                : null;
            const cfRay = typeof res.headers['cf-ray'] === 'string';
            // headers are all we need: never read the body
            res.destroy();
            resolve({
              status: res.statusCode ?? 0,
              location,
              cfRay,
              host: t.host,
            });
          },
        );
        const timer = setTimeout(
          () =>
            req.destroy(
              Object.assign(new Error('Timed out'), { code: 'TIMEOUT' }),
            ),
          timeoutMs,
        );
        req.on('error', (e) => {
          clearTimeout(timer);
          reject(e);
        });
        req.on('close', () => clearTimeout(timer));
        req.end();
      }),
  );
}

/** GET the URL, following up to 5 redirects (each hop re-vetted). 200–399 up; 401/403 up (protected). */
export async function httpProbe(
  url: string,
  timeoutMs: number,
): Promise<HttpResult> {
  const started = Date.now();
  const deadline = started + timeoutMs;
  const base = {
    protectedSite: false,
    finalHost: null,
    offsite: false,
    cfRay: false,
    refused: false,
  };
  let current = url;
  let firstHost: string | null = null;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const left = deadline - Date.now();
      if (left <= 0)
        throw Object.assign(new Error('Timed out'), { code: 'TIMEOUT' });
      const r = await oneRequest(current, left);
      firstHost ??= r.host;
      const isRedirect = r.status >= 300 && r.status < 400 && r.location;
      if (isRedirect && hop < MAX_REDIRECTS) {
        current = new URL(r.location as string, current).toString();
        continue;
      }
      if (isRedirect)
        return {
          ...base,
          ok: false,
          status: r.status,
          ms: Date.now() - started,
          error: 'Too many redirects',
          errorCode: 'REDIRECTS',
          finalHost: r.host,
          cfRay: r.cfRay,
        };
      const offsite = !sameSite(firstHost, r.host);
      const prot = r.status === 401 || r.status === 403;
      const ok = (r.status >= 200 && r.status < 400) || prot;
      return {
        ...base,
        ok,
        status: r.status,
        ms: Date.now() - started,
        protectedSite: prot,
        finalHost: r.host,
        offsite,
        cfRay: r.cfRay,
        error: ok ? null : `HTTP ${r.status}`,
        errorCode: ok ? null : 'HTTP',
      };
    }
    return {
      ...base,
      ok: false,
      status: null,
      ms: Date.now() - started,
      error: 'Too many redirects',
      errorCode: 'REDIRECTS',
    };
  } catch (e) {
    if (e instanceof TargetRefused)
      return {
        ...base,
        ok: false,
        status: null,
        ms: null,
        error: e.message,
        errorCode: e.code,
        // a host name that stops resolving (e.g. an expired domain) is an outage, not a refused
        // target: it must count towards "Down". Everything else here was refused by the SSRF guard.
        refused: e.code !== 'DNS',
      };
    const err = e as NodeJS.ErrnoException;
    return {
      ...base,
      ok: false,
      status: null,
      ms: Date.now() - started,
      error: clip(err.code ? `${err.code}: ${err.message}` : err.message),
      errorCode: clip(err.code ?? 'ERROR', 30),
    };
  }
}

export interface TlsResult {
  validTo: Date | null;
  daysLeft: number | null;
  valid: boolean | null;
  error: string | null;
  issuer: string | null;
  refused: boolean;
}

/** Read the certificate (even an invalid one, so we can say WHY) — nothing is sent over this socket. */
export async function tlsProbe(
  url: string,
  timeoutMs: number,
): Promise<TlsResult> {
  const none = {
    validTo: null,
    daysLeft: null,
    valid: null,
    issuer: null,
    refused: false,
  };
  let t: VettedTarget;
  try {
    t = await vetUrl(url);
  } catch (e) {
    return {
      ...none,
      error: e instanceof TargetRefused ? e.message : 'Invalid target',
      refused: true,
    };
  }
  if (t.url.protocol !== 'https:')
    return { ...none, valid: false, error: 'Site is not served over HTTPS' };
  const target = t;
  return new Promise((resolve) => {
    let settled = false;
    let sock: tls.TLSSocket | null = null;
    const done = (r: TlsResult) => {
      if (settled) return;
      settled = true;
      sock?.destroy();
      resolve(r);
    };
    try {
      sock = tls.connect({
        host: target.host,
        port: target.port,
        servername: isIP(target.host) ? undefined : target.host,
        lookup: pinnedLookup(target) as never,
        rejectUnauthorized: false,
        timeout: timeoutMs,
      });
    } catch (e) {
      return done({
        ...none,
        error: clip((e as Error).message) ?? 'TLS connection failed',
      });
    }
    // keep listening for errors for the socket's whole life: a second 'error' with no listener would
    // be an unhandled error event and crash the whole process
    sock.on('error', (e: NodeJS.ErrnoException) =>
      done({
        ...none,
        error: clip(e.code ? `${e.code}: ${e.message}` : e.message),
      }),
    );
    const hard = setTimeout(
      () => done({ ...none, error: 'TLS timed out' }),
      timeoutMs + 1000,
    );
    sock.once('close', () => clearTimeout(hard));
    sock.once('secureConnect', () => {
      if (!sock) return;
      const cert = sock.getPeerCertificate();
      if (!cert || !cert.valid_to)
        return done({
          ...none,
          valid: false,
          error: 'No certificate presented',
        });
      const validTo = new Date(cert.valid_to);
      const daysLeft = Math.floor(
        (validTo.getTime() - Date.now()) / 86_400_000,
      );
      const nameErr = tls.checkServerIdentity(target.host, cert);
      const chainErr = sock.authorized
        ? null
        : String(sock.authorizationError ?? 'Untrusted certificate');
      const error =
        daysLeft < 0
          ? 'Certificate expired'
          : nameErr
            ? 'Certificate does not match the host name'
            : chainErr;
      const issuer = clip(
        [cert.issuer?.O, cert.issuer?.CN].filter(Boolean).join(' · '),
        250,
      );
      done({
        validTo,
        daysLeft,
        valid: !error,
        error: clip(error),
        issuer,
        refused: false,
      });
    });
    sock.once('timeout', () => done({ ...none, error: 'TLS timed out' }));
  });
}

/** Public A/AAAA records of the host (empty list = does not resolve). */
export async function dnsProbe(
  url: string,
): Promise<{ ips: string[]; error: string | null }> {
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return { ips: [], error: 'Not a valid URL' };
  }
  if (isIP(host)) return { ips: [host], error: null };
  const ips = (await resolveHost(host)).map((a) => a.address);
  return { ips, error: ips.length ? null : 'Host name does not resolve' };
}
