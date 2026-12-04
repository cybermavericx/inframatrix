/**
 * Outage grouping: is this many sites failing at once a SERVER problem, a CLOUDFLARE problem, or
 * separate site problems? Pure functions (no DB, no network) so the rules are unit-tested on their
 * own (qa/monitoring-unit.mjs). MonitoringService feeds them the sites and acts on the answer.
 *
 * Order of explanations (broadest first): our network ("is it us?", decided in httpRun) → Cloudflare
 * → server → the single site.
 */

/** one checked site, as the grouping rules see it */
export interface GroupSite {
  environmentId: number;
  serverId: number | null;
  /** behind Cloudflare (DNS in Cloudflare's ranges, or a cf-ray header seen) */
  cdn: boolean;
  /** confirmed Down (reached its "failed checks before Down" count) */
  down: boolean;
  /** last HTTP status (null = no answer: connection failed or timed out) */
  httpStatus: number | null;
  /** the last answer carried Cloudflare's cf-ray header */
  cfRay: boolean;
}

/** at least this many failing sites before a server is called "likely down" */
export const SERVER_MIN_FAILING = 2;
/** at least this many failing Cloudflare sites, on at least this many servers */
export const CDN_MIN_FAILING = 3;
export const CDN_MIN_SERVERS = 2;

/**
 * Where a failing Cloudflare site's problem is.
 * - 'origin': Cloudflare answered for the site but says the SERVER behind it failed (520–530:
 *   521 web server down, 522 timed out, 523 unreachable, 524 timeout, 525/526 TLS to origin).
 * - 'edge': Cloudflare itself failed: no answer at all, or Cloudflare's own 500–504.
 * - 'site': anything else (e.g. 404, 410): the site's own answer, not an outage of either.
 */
export function cdnFailureSide(
  httpStatus: number | null,
  cfRay: boolean,
): 'origin' | 'edge' | 'site' {
  if (!httpStatus) return 'edge';
  if (httpStatus >= 520 && httpStatus <= 530) return 'origin';
  if (httpStatus >= 500 && httpStatus <= 504) return cfRay ? 'edge' : 'origin';
  return 'site';
}

export interface CdnGroup {
  failing: number[]; // environment ids
  total: number;
  servers: number;
}

/** Cloudflare likely down: ≥ percent of the checked Cloudflare sites fail at Cloudflare itself. */
export function cdnGroup(sites: GroupSite[], percent: number): CdnGroup | null {
  if (!percent || percent <= 0) return null;
  const cdn = sites.filter((x) => x.cdn);
  const failing = cdn.filter(
    (x) => x.down && cdnFailureSide(x.httpStatus, x.cfRay) === 'edge',
  );
  const servers = new Set(failing.map((x) => x.serverId ?? -x.environmentId));
  if (
    failing.length < CDN_MIN_FAILING ||
    servers.size < CDN_MIN_SERVERS ||
    (failing.length * 100) / cdn.length < percent
  )
    return null;
  return {
    failing: failing.map((x) => x.environmentId),
    total: cdn.length,
    servers: servers.size,
  };
}

export interface ServerGroup {
  serverId: number;
  failing: number[]; // environment ids
  total: number;
}

/**
 * Servers likely down: ≥ percent of a server's checked sites are Down, and at least 2 of them.
 * Sites already explained by a Cloudflare outage (`exclude`) don't count as failing.
 */
export function serverGroups(
  sites: GroupSite[],
  percent: number,
  exclude: Set<number> = new Set(),
): ServerGroup[] {
  if (!percent || percent <= 0) return [];
  const byServer = new Map<number, GroupSite[]>();
  for (const x of sites) {
    if (!x.serverId) continue;
    const a = byServer.get(x.serverId);
    if (a) a.push(x);
    else byServer.set(x.serverId, [x]);
  }
  const out: ServerGroup[] = [];
  for (const [serverId, list] of byServer) {
    const failing = list.filter((x) => x.down && !exclude.has(x.environmentId));
    if (
      failing.length >= SERVER_MIN_FAILING &&
      (failing.length * 100) / list.length >= percent
    )
      out.push({
        serverId,
        failing: failing.map((x) => x.environmentId),
        total: list.length,
      });
  }
  return out;
}
