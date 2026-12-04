import { createHash } from 'crypto';
import * as http from 'http';
import * as https from 'https';
import { isIP } from 'net';
import {
  loopbackAllowed,
  pinnedLookup,
  TargetRefused,
  vetUrl,
  type VettedTarget,
} from './ssrf-guard';

/**
 * Microsoft Teams alerts through a Workflows webhook ("Send webhook alerts to a channel"). Office 365
 * connector webhooks were retired in May 2026; Workflows accepts an Adaptive Card wrapped in a message.
 *
 * Safety: the webhook URL is typed by an admin and requested from inside our server, so it must be
 * https on 443 to one of Microsoft's Workflows hosts, resolve only to public addresses (same SSRF guard
 * as the site checks, pinned connection) and redirects are never followed. The URL is a secret and is
 * never logged.
 */

/** Hosts Teams Workflows webhooks are served from (host must END with one of these, incl. the dot). */
export const WEBHOOK_HOST_SUFFIXES = [
  '.logic.azure.com',
  '.environment.api.powerplatform.com',
];
const MAX_URL = 2000;
/** Teams rejects messages over 28 KB */
export const MAX_PAYLOAD_BYTES = 27_000;

export type Tone = 'bad' | 'warn' | 'good' | 'info';
/** One alert, rendered as a Teams card or an e-mail. Every string is plain text (escaped on render). */
export interface AlertMessage {
  tone: Tone;
  title: string;
  subtitle?: string;
  facts: [string, string][];
  /** bullet lines, e.g. the sites in a summary or a server-down alert */
  items?: string[];
  links: [string, string][];
}

/** Check a webhook URL without connecting. Returns the reason it is refused, or null if acceptable. */
export function webhookProblem(
  raw: string,
  allowLoopback = loopbackAllowed(),
): string | null {
  const s = String(raw ?? '').trim();
  if (!s) return 'Webhook URL is required';
  if (s.length > MAX_URL) return 'Webhook URL is too long';
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return 'Not a valid URL';
  }
  if (u.username || u.password)
    return 'URLs with a user name or password are not accepted';
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  // dev/QA only (ignored in production): a local fake Teams endpoint
  if (
    allowLoopback &&
    (host === '127.0.0.1' || host === '::1' || host === 'localhost')
  )
    return u.protocol === 'http:' || u.protocol === 'https:'
      ? null
      : 'Only https is accepted';
  if (u.protocol !== 'https:') return 'Only https webhook URLs are accepted';
  if (u.port && u.port !== '443') return 'Only port 443 is accepted';
  if (isIP(host))
    return 'Use the webhook URL Teams gave you (not an IP address)';
  if (
    !WEBHOOK_HOST_SUFFIXES.some(
      (x) => host.endsWith(x) && host.length > x.length,
    )
  )
    return 'Not a Microsoft Teams Workflows webhook URL (expected …logic.azure.com or …environment.api.powerplatform.com)';
  return null;
}

/** Shown instead of the URL so two webhooks can be told apart: the first 6 hex characters of its
 *  SHA-256. One-way, so it reveals nothing of the URL's secret signature (unlike a few clear characters). */
export function webhookHint(raw: string): string {
  return createHash('sha256')
    .update(String(raw).trim())
    .digest('hex')
    .slice(0, 6);
}

export interface PostResult {
  ok: boolean;
  status: number | null;
  error: string | null;
}

/** POST a JSON payload to a vetted webhook. Never follows redirects; reads at most 4 KB of the answer. */
export async function postWebhook(
  raw: string,
  payload: unknown,
  timeoutMs = 10_000,
): Promise<PostResult> {
  const problem = webhookProblem(raw);
  if (problem) return { ok: false, status: null, error: problem };
  let t: VettedTarget;
  try {
    t = await vetUrl(raw.trim());
  } catch (e) {
    return {
      ok: false,
      status: null,
      error:
        e instanceof TargetRefused ? e.message : 'Webhook host not reachable',
    };
  }
  const body = Buffer.from(JSON.stringify(payload));
  if (body.length > MAX_PAYLOAD_BYTES + 1000)
    return { ok: false, status: null, error: 'Message too large for Teams' };
  const lib = t.url.protocol === 'https:' ? https : http;
  return new Promise<PostResult>((resolve) => {
    let done = false;
    const finish = (r: PostResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    };
    const req = lib.request(
      {
        method: 'POST',
        host: t.host,
        port: t.port,
        path: `${t.url.pathname}${t.url.search}`,
        lookup: pinnedLookup(t) as never,
        agent: false,
        ...(t.url.protocol === 'https:' && !isIP(t.host)
          ? { servername: t.host }
          : {}),
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': body.length,
          'User-Agent': 'InfraMatrix-Monitor/1.0',
        },
        maxHeaderSize: 16 * 1024,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => {
          if (text.length < 4096) text += c;
          else res.destroy();
        });
        const settle = () => {
          // Teams can report throttling in the body instead of a 429 status
          const throttled =
            /\b429\b/.test(text) && /error|throttl|too many/i.test(text);
          if (status >= 200 && status < 300 && !throttled)
            finish({ ok: true, status, error: null });
          else
            finish({
              ok: false,
              status,
              error: throttled
                ? 'Teams is throttling this webhook (429)'
                : status >= 300 && status < 400
                  ? `Unexpected redirect (HTTP ${status}); redirects are not followed`
                  : `HTTP ${status}${text ? `: ${clean(text, 150)}` : ''}`,
            });
        };
        res.on('end', settle);
        res.on('close', settle);
        res.on('error', settle);
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      finish({ ok: false, status: null, error: 'Timed out' });
    }, timeoutMs);
    req.on('error', (e: NodeJS.ErrnoException) =>
      finish({ ok: false, status: null, error: e.code ?? 'Connection failed' }),
    );
    req.end(body);
  });
}

/** Plain text: no control characters, bounded length. */
export function clean(
  v: string | number | null | undefined,
  max = 300,
): string {
  const s = String(v ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Text shown in a card: markdown neutralised, so a record's name can't add links or formatting. */
export function cardText(
  v: string | number | null | undefined,
  max = 300,
): string {
  return clean(v, max)
    .replace(/\[/g, '［')
    .replace(/\]/g, '］')
    .replace(/([\\*_`~#>|])/g, '\\$1')
    .replace(/^(\d+)\./, '$1\\.')
    .replace(/^([-+])\s/, '\\$1 ');
}

const safeLink = (u: string) =>
  /^https?:\/\/[^\s]+$/i.test(u) && u.length <= 1000;

const STYLE: Record<Tone, string> = {
  bad: 'attention',
  warn: 'warning',
  good: 'good',
  info: 'emphasis',
};
const MAX_ITEMS = 25;

/** The Workflows message: one Adaptive Card (v1.4), kept under Teams' 28 KB limit. */
export function teamsPayload(m: AlertMessage): Record<string, unknown> {
  const build = (items: string[]) => {
    const body: Record<string, unknown>[] = [
      {
        type: 'Container',
        style: STYLE[m.tone],
        bleed: true,
        items: [
          {
            type: 'TextBlock',
            text: cardText(m.title, 200),
            weight: 'Bolder',
            size: 'Medium',
            wrap: true,
          },
          {
            type: 'TextBlock',
            text: cardText(m.subtitle ?? 'InfraMatrix monitoring', 120),
            isSubtle: true,
            spacing: 'None',
            wrap: true,
          },
        ],
      },
    ];
    if (m.facts.length)
      body.push({
        type: 'FactSet',
        facts: m.facts.slice(0, 12).map(([k, v]) => ({
          title: cardText(k, 40),
          value: cardText(v, 400) || '—',
        })),
      });
    if (items.length)
      body.push({
        type: 'TextBlock',
        text: items.map((x) => `- ${cardText(x, 200)}`).join('\r'),
        wrap: true,
      });
    const actions = m.links
      .filter(([, u]) => safeLink(u))
      .slice(0, 4)
      .map(([title, url]) => ({
        type: 'Action.OpenUrl',
        title: clean(title, 40),
        url,
      }));
    return {
      type: 'message',
      attachments: [
        {
          contentType: 'application/vnd.microsoft.card.adaptive',
          contentUrl: null,
          content: {
            $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
            type: 'AdaptiveCard',
            version: '1.4',
            msteams: { width: 'Full' },
            body,
            ...(actions.length ? { actions } : {}),
          },
        },
      ],
    };
  };
  const all = m.items ?? [];
  let n = Math.min(all.length, MAX_ITEMS);
  for (;;) {
    const shown = all.slice(0, n);
    if (all.length > n) shown.push(`… and ${all.length - n} more`);
    const p = build(shown);
    if (Buffer.byteLength(JSON.stringify(p)) <= MAX_PAYLOAD_BYTES || n === 0)
      return p;
    n = Math.floor(n / 2);
  }
}
