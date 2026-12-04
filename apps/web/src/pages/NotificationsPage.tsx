import { GuideLink } from '../components/GuideLink';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import { CellText } from '../components/CellText';
import { usePageTitle } from '../hooks/usePageTitle';
import { useConfirm } from '../components/Confirm';
import { useToast } from '../components/Toast';
import { SortTh } from '../components/SortTh';
import { useTableSort } from '../lib/sort';

type Row = Record<string, unknown>;
const fmt = (v: unknown) => (v == null ? '' : String(v));

export default function NotificationsPage() {
  usePageTitle('Notifications');
  const { ability } = useAuth();
  const ask = useConfirm();
  const toast = useToast();
  const qc = useQueryClient();
  const canRead = ability.can('read', 'jobbag.notifications');
  const canRun = ability.can('update', 'jobbag.notifications');
  const canPurge = ability.can('delete', 'jobbag.notifications');

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['/jobbag/notifications'],
    queryFn: async () => (await api.get('/jobbag/notifications')).data as Row[],
    enabled: canRead,
  });
  const table = useTableSort(rows, {
    source: (n) => n.source, subject: (n) => n.subject, recipient: (n) => n.recipient, status: (n) => n.status, sentAt: (n) => n.sentAt,
  });
  const run = useMutation({
    mutationFn: () => api.post('/jobbag/notifications/run', {}),
    onSuccess: (r) => { toast.notify(`Ran: ${r.data.reminders} reminder(s) fired, ${r.data.vendorExpiry} expiry notice(s), ${r.data.paymentsDue ?? 0} payment-due notice(s)`); qc.invalidateQueries({ queryKey: ['/jobbag/notifications'] }); },
  });
  const purge = useMutation({
    mutationFn: () => api.post('/jobbag/notifications/purge', {}),
    onSuccess: (r) => { toast.notify(`Purged ${r.data.deleted} old notification(s)`); qc.invalidateQueries({ queryKey: ['/jobbag/notifications'] }); },
  });

  if (!canRead) return <div className="card"><div className="card-body">You do not have access to Notifications.</div></div>;

  return (
    <div>
      <div className="page-head">
        <h1>Notifications</h1>
        <GuideLink topic="jobbag/outbox#notifications-what-the-schedule-did" />
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          {canRun && <button className="btn btn-primary" onClick={() => run.mutate()} disabled={run.isPending}>{run.isPending ? 'Running…' : 'Run reminders now'}</button>}
          {canPurge && <button className="btn btn-ghost" onClick={async () => { if (await ask({ message: 'Purge notifications older than 90 days?', danger: true, confirmLabel: 'Purge' })) purge.mutate(); }}>Purge old (90d)</button>}
        </div>
      </div>
      <p className="muted" style={{ marginTop: -10 }}>
        Triggered reminders &amp; expiry alerts. The scheduler fires reminders hourly and rotates recurring ones (e.g. monthly). Entries older than 90 days auto-purge to keep the database small.
      </p>

      <div className="card">
        <table className="table">
          <thead><tr>{(['source', 'subject', 'recipient', 'status', 'sentAt'] as const).map((c) => (
            <SortTh key={c} col={c} sort={table.sort} onSort={table.onSort}>{c === 'sentAt' ? 'sent at' : c}</SortTh>
          ))}</tr></thead>
          <tbody>
            {isLoading && rows.length === 0 && [0, 1, 2].map((i) => <tr key={i}><td colSpan={5}><div className="skel" /></td></tr>)}
            {!isLoading && rows.length === 0 && <tr><td colSpan={5} className="empty">No notifications yet. Click "Run reminders now" to fire any due reminders.</td></tr>}
            {table.rows.map((n) => (
              <tr key={String(n.id)}>
                <td><span className="badge badge-blue">{fmt(n.source)}</span></td>
                <td><CellText>{fmt(n.subject)}</CellText></td>
                <td><CellText>{fmt(n.recipient)}</CellText></td>
                <td><span className={'badge ' + (n.status === 'SENT' ? 'badge-green' : 'badge-red')}>{fmt(n.status)}</span></td>
                <td>{fmt(n.sentAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
