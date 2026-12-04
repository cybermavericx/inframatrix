import { useId } from 'react';
import { PAGE_KEYS, type GotoTarget } from '../hooks/useShortcuts';
import { Modal } from './Modal';

/** The "?" dialog: every keyboard shortcut, with the go-to keys this user's modules allow. */
export function ShortcutsHelp({ goto, onClose }: { goto: GotoTarget[]; onClose: () => void }) {
  const row = (keys: string, label: string) => (
    <tr key={keys}>
      <td style={{ whiteSpace: 'nowrap', paddingRight: 18 }}>{keys.split(' ').map((k) => <kbd key={k} className="kbd">{k}</kbd>)}</td>
      <td>{label}</td>
    </tr>
  );
  const titleId = useId();
  return (
    <Modal onClose={onClose} titleId={titleId} style={{ width: 'min(480px, 100%)' }}>
        <div className="card-body">
          <h3 id={titleId} style={{ marginTop: 0 }}>Keyboard shortcuts</h3>
          <table><tbody>
            {PAGE_KEYS.map((k) => row(k.keys, k.label))}
            {goto.map((g) => row(`g ${g.key}`, `Go to ${g.label}`))}
          </tbody></table>
          <p className="muted" style={{ fontSize: 12.5, marginBottom: 0 }}>Shortcuts don't fire while you type in a field.</p>
        </div>
      </Modal>
  );
}
