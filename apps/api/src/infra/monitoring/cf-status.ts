import * as https from 'https';
import * as http from 'http';
import { isIP } from 'net';
import { loopbackAllowed, pinnedLookup, vetUrl } from './ssrf-guard';
import { clip } from './probes';

/**
 * Cloudflare's own public status ("All Systems Operational", "Partial System Outage" …), quoted in the
 * "Cloudflare likely down" alert. One fixed public host, read only when that alert opens, through the
 * same SSRF guard and pinned connection as the site checks; no redirects; at most 64 KB; 8 s timeout.
 * The answer is third-party text: clipped and only ever shown as plain text.
 */
export const CF_STATUS_URL =
  'https://www.cloudflarestatus.com/api/v2/status.json';
const MAX_BYTES = 64 * 1024;
const CACHE_MS = 5 * 60_000;

let cache: { at: number; text: string | null } | null = null;

/** The status URL; a dev/QA run with the loopback flag may point it at a local fake. */
function statusUrl(): string {
  const o = process.env.MONITOR_CF_STATUS_URL;
  return o && loopbackAllowed() ? o : CF_STATUS_URL;
}

/** e.g. "Partial System Outage (minor)", or null when it can't be read (never throws). */
export async function cloudflareStatus(
  timeoutMs = 8000,
): Promise<string | null> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.text;
  let text: string | null = null;
  try {
    const t = await vetUrl(statusUrl());
    const body = await new Promise<string>((resolve, reject) => {
      const lib = t.url.protocol === 'https:' ? https : http;
      const req = lib.request(
        {
          method: 'GET',
          host: t.host,
          port: t.port,
          path: `${t.url.pathname}${t.url.search}`,
          lookup: pinnedLookup(t) as never,
          agent: false,
          ...(t.url.protocol === 'https:' && !isIP(t.host)
            ? { servername: t.host }
            : {}),
          headers: {
            Accept: 'application/json',
            'User-Agent': 'InfraMatrix-Monitor/1.0',
          },
          maxHeaderSize: 16 * 1024,
        },
        (res) => {
          if ((res.statusCode ?? 0) !== 200) {
            res.destroy();
            return reject(new Error(`HTTP ${res.statusCode}`));
          }
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (c: string) => {
            data += c;
            if (data.length > MAX_BYTES) {
              res.destroy();
              reject(new Error('too large'));
            }
          });
          res.on('end', () => resolve(data));
          res.on('error', reject);
        },
      );
      const timer = setTimeout(
        () => req.destroy(new Error('Timed out')),
        timeoutMs,
      );
      req.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      req.on('close', () => clearTimeout(timer));
      req.end();
    });
    const j = JSON.parse(body) as {
      status?: { description?: unknown; indicator?: unknown };
    };
    const desc =
      typeof j.status?.description === 'string' ? j.status.description : '';
    const ind =
      typeof j.status?.indicator === 'string' ? j.status.indicator : '';
    text = clip(
      desc ? `${desc}${ind && ind !== 'none' ? ` (${ind})` : ''}` : null,
      80,
    );
  } catch {
    text = null;
  }
  cache = { at: Date.now(), text };
  return text;
}

/** tests: forget the cached answer */
export function resetCloudflareStatusCache() {
  cache = null;
}
