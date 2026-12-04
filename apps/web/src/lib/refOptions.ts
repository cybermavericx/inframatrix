/** An option for the searchable dropdown (components/SearchSelect.tsx). */
export type SelectOption = { value: string; label: string; hint?: string; search?: string };

type Row = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));

/**
 * One option for a record of `endpoint`: a readable label, plus a hint (second line) and extra search
 * text where it helps tell records apart — servers by their IPs, people by e-mail, sites by project.
 */
export function refOption(endpoint: string | undefined, row: Row, refLabel?: string): SelectOption {
  const value = s(row.id);
  switch (endpoint) {
    case '/infra/servers': {
      const ips = [s(row.publicIp), s(row.privateIp)].filter(Boolean).join(' · ');
      return { value, label: s(row.serverName) || `#${value}`, hint: ips || undefined, search: [s(row.provider), s(row.location), s(row.subscriptionName)].join(' ') };
    }
    case '/users/lookup':
      return { value, label: s(row.name) || s(row.email), hint: s(row.email) || undefined };
    case '/infra/environments': {
      const p = (row.project as Row | undefined)?.name;
      return { value, label: s(row.url) || `#${value}`, hint: [s(p), s(row.type)].filter(Boolean).join(' · ') || undefined };
    }
    default:
      return { value, label: s(row[refLabel ?? 'name']) || `#${value}` };
  }
}
