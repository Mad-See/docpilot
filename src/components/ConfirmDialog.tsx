import { useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import type { ConfirmActionState } from '../types';

interface Props {
  action: ConfirmActionState | null;
  onClose: () => void;
}

export function ConfirmDialog({ action, onClose }: Props) {
  const [busy, setBusy] = useState(false);

  if (!action) return null;

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await action.onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div
        className="modal-panel stack"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row-between">
          <div className="row" style={{ minWidth: 0, flex: 1 }}>
            <ShieldCheck size={20} color="#155E4B" style={{ flexShrink: 0 }} />
            <h2 id="confirm-dialog-title" className="card-title" style={{ margin: 0 }}>
              {action.title}
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Schließen"
            disabled={busy}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="card-subtle stack-sm text-sm">
          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <strong>Aktion:</strong> {action.actionLabel}
          </div>
          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <strong>Ziel:</strong>{' '}
            <span className="mono" style={{ overflowWrap: 'anywhere' }}>
              {action.targetDescription}
            </span>
          </div>
          <div>
            <strong>Betroffene Elemente:</strong> {action.itemCount}
          </div>
        </div>

        {action.details.length > 0 && (
          <ul style={{ margin: 0, paddingLeft: 18, overflowWrap: 'anywhere' }} className="stack-sm text-sm text-muted">
            {action.details.map((d, idx) => (
              <li key={idx}>{d}</li>
            ))}
          </ul>
        )}

        <div className="action-bar" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={handleConfirm}
          >
            {busy ? 'Wird ausgeführt...' : 'Bestätigen'}
          </button>
        </div>
      </div>
    </div>
  );
}
