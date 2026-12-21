import { useMemo, useState } from 'react';
import { FolderPlus, Search, X } from 'lucide-react';
import type { DriveFolderEntry } from '../types';

interface Props {
  open: boolean;
  folders: DriveFolderEntry[];
  selectedPath: string;
  onSelect: (path: string) => void;
  onCreateSubfolder?: (parentPath: string, name: string) => Promise<void>;
  onClose: () => void;
}

export function FolderPickerModal({
  open,
  folders,
  selectedPath,
  onSelect,
  onCreateSubfolder,
  onClose,
}: Props) {
  const [query, setQuery] = useState('');
  const [showArchive, setShowArchive] = useState(false);
  const [newParent, setNewParent] = useState(folders[0]?.path || '00_Posteingang');
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return folders.filter((f) => {
      if (!showArchive && f.isArchive) return false;
      if (!q) return true;
      return (
        f.path.toLowerCase().includes(q) ||
        f.description.toLowerCase().includes(q) ||
        f.keywords.some((k) => k.toLowerCase().includes(q))
      );
    });
  }, [folders, query, showArchive]);

  if (!open) return null;

  const handleCreate = async () => {
    if (!onCreateSubfolder || !newName.trim()) return;
    setCreating(true);
    try {
      await onCreateSubfolder(newParent, newName.trim());
      setNewName('');
      onClose();
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-panel stack"
        role="dialog"
        aria-modal="true"
        aria-labelledby="folder-picker-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row-between">
          <h2 id="folder-picker-title" className="card-title" style={{ margin: 0 }}>
            Zielordner in Dokumente/ wählen
          </h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={{ position: 'relative' }}>
          <Search
            size={16}
            style={{ position: 'absolute', left: 12, top: 13, color: 'var(--ink-faint)' }}
          />
          <input
            type="text"
            className="input"
            style={{ paddingLeft: 36 }}
            placeholder="Ordner suchen (z. B. Steuer, Gesundheit, Versicherung...)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <label className="row text-xs text-muted" style={{ cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={showArchive}
            onChange={(e) => setShowArchive(e.target.checked)}
          />
          Auch Archiv-Ordner anzeigen
        </label>

        <div className="stack-sm" style={{ maxHeight: '44dvh', overflowY: 'auto' }}>
          {filtered.map((f) => (
            <button
              key={f.path}
              type="button"
              className={`folder-option${f.path === selectedPath ? ' selected' : ''}`}
              onClick={() => {
                onSelect(f.path);
                onClose();
              }}
            >
              <div className="mono text-sm" style={{ fontWeight: 600, wordBreak: 'break-all' }}>
                {f.path}
              </div>
              <div className="text-xs text-muted" style={{ marginTop: 2 }}>
                {f.description}
              </div>
            </button>
          ))}
          {filtered.length === 0 && (
            <div className="text-sm text-muted" style={{ textAlign: 'center', padding: 18 }}>
              Kein passender Ordner gefunden.
            </div>
          )}
        </div>

        {onCreateSubfolder && (
          <>
            <div className="divider" />
            <div className="stack-sm">
              <div className="row text-xs" style={{ fontWeight: 700 }}>
                <FolderPlus size={15} />
                Neuen Unterordner in Google Drive anlegen
              </div>
              <select
                className="select"
                value={newParent}
                onChange={(e) => setNewParent(e.target.value)}
              >
                {folders
                  .filter((f) => !f.isArchive)
                  .map((f) => (
                    <option key={f.path} value={f.path}>
                      Unter: {f.path}
                    </option>
                  ))}
              </select>
              <div className="row">
                <input
                  type="text"
                  className="input"
                  placeholder="Neuer Ordnername (ohne /)"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value.replace(/\//g, '_'))}
                />
                <button
                  type="button"
                  className="btn btn-sage"
                  disabled={creating || !newName.trim()}
                  onClick={handleCreate}
                >
                  {creating ? '...' : 'Anlegen'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
