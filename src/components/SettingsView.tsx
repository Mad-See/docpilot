import { useState } from 'react';
import { Check, Copy, ExternalLink, FolderTree, KeyRound, LogOut, Plus, Trash2 } from 'lucide-react';
import { getOptionalGeminiKey, saveOptionalGeminiKey } from '../services/documentAnalyzer';
import { getConfiguredClientId, savePublicClientId } from '../services/googleAuth';
import type { DocPilotConfig, LearningRule } from '../types';
import { GoogleAuthorizeButton } from './GoogleAuthorizeButton';

interface Props {
  isConnected: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  config: DocPilotConfig;
  configLoadedFromDrive: boolean;
  rules: LearningRule[];
  onAddRule: (rule: LearningRule) => Promise<void>;
  onDeleteRule: (id: string) => Promise<void>;
}

export function SettingsView({
  isConnected,
  onConnect,
  onDisconnect,
  config,
  configLoadedFromDrive,
  rules,
  onAddRule,
  onDeleteRule,
}: Props) {
  const [clientIdInput, setClientIdInput] = useState(getConfiguredClientId());
  const [geminiInput, setGeminiInput] = useState(getOptionalGeminiKey());
  const [savedClientId, setSavedClientId] = useState(false);
  const [savedGemini, setSavedGemini] = useState(false);
  const [copiedOrigin, setCopiedOrigin] = useState(false);

  const [newRulePattern, setNewRulePattern] = useState('');
  const [newRulePath, setNewRulePath] = useState(config.folders[0]?.path || '00_Posteingang');

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  const handleSaveClientId = (e: React.FormEvent) => {
    e.preventDefault();
    savePublicClientId(clientIdInput);
    setSavedClientId(true);
    window.setTimeout(() => setSavedClientId(false), 2500);
  };

  const handleSaveGemini = (e: React.FormEvent) => {
    e.preventDefault();
    saveOptionalGeminiKey(geminiInput);
    setSavedGemini(true);
    window.setTimeout(() => setSavedGemini(false), 2500);
  };

  const handleCopyOrigin = async () => {
    try {
      await navigator.clipboard.writeText(currentOrigin);
      setCopiedOrigin(true);
      window.setTimeout(() => setCopiedOrigin(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Einstellungen &amp; Ordner</h1>
          <p className="page-subtitle">
            Google-Verbindung, gelernte Ablageregeln und deine aus Drive geladene Ordnerstruktur.
          </p>
        </div>
      </div>

      <div className="card stack">
        <div className="row-between">
          <div>
            <h2 className="card-title">Google Drive, Sheets &amp; Gmail</h2>
            <p className="text-xs text-muted" style={{ margin: 0 }}>
              Direkte Verbindung aus dem Browser – Zugriffs-Tokens bleiben ausschließlich im Arbeitsspeicher.
            </p>
          </div>
          <span className={isConnected ? 'pill success' : 'pill'}>
            {isConnected ? (configLoadedFromDrive ? 'Verbunden · Profil geladen' : 'Verbunden') : 'Getrennt'}
          </span>
        </div>

        <div className="row-wrap">
          {!isConnected ? (
            <GoogleAuthorizeButton onClick={onConnect} label="Mit Google verbinden" />
          ) : (
            <button type="button" className="btn btn-danger btn-sm" onClick={onDisconnect}>
              <LogOut size={15} />
              Verbindung trennen
            </button>
          )}
          {config.rootFolderId && (
            <a
              href={`https://drive.google.com/drive/folders/${config.rootFolderId}`}
              target="_blank"
              rel="noreferrer"
              className="btn btn-sm"
            >
              Ordner Dokumente/ öffnen <ExternalLink size={14} />
            </a>
          )}
        </div>

        <div className="divider" />

        <form className="stack-sm" onSubmit={handleSaveClientId}>
          <label className="field-label" htmlFor="oauth-client-id">
            Öffentliche Google OAuth Web Client ID (0 € im Google-Cloud-Projekt ohne Rechnungskonto)
          </label>
          <div className="row">
            <input
              id="oauth-client-id"
              type="text"
              className="input mono"
              placeholder="1234567890-xxxx.apps.googleusercontent.com"
              value={clientIdInput}
              onChange={(e) => setClientIdInput(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm">
              {savedClientId ? <Check size={15} /> : 'Speichern'}
            </button>
          </div>
          <div className="card-subtle stack-sm text-xs text-muted">
            <div>
              <strong>Einmal-Einrichtung:</strong> Aktiviere in deinem Google-Cloud-Projekt <em>Google Drive API</em>, <em>Google Sheets API</em> und <em>Gmail API</em>, füge unter <strong>Auth → Zielgruppe</strong> deine E-Mails als Testnutzer hinzu und trage unter <strong>Auth → Clients</strong> diese URL als <em>Autorisierte JavaScript-Quelle</em> ein:
            </div>
            <div className="row">
              <code className="mono" style={{ fontWeight: 600, color: 'var(--ink)' }}>
                {currentOrigin}
              </code>
              <button type="button" className="btn btn-sm" onClick={() => void handleCopyOrigin()}>
                {copiedOrigin ? <Check size={13} /> : <Copy size={13} />}
                {copiedOrigin ? 'Kopiert' : 'Kopieren'}
              </button>
            </div>
          </div>
        </form>
      </div>

      <div className="card stack">
        <div>
          <h2 className="card-title">Gelernte Ablageregeln ({rules.length})</h2>
          <p className="text-xs text-muted" style={{ margin: 0 }}>
            Werden automatisch in <span className="mono">Dokumente/docpilot_rules.json</span> gespeichert und zwischen allen Geräten geteilt.
          </p>
        </div>

        <form
          className="stack-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newRulePattern.trim()) return;
            void onAddRule({
              id: `rule_${Date.now()}`,
              pattern: newRulePattern.trim(),
              targetPath: newRulePath,
              createdAt: new Date().toISOString().slice(0, 10),
            });
            setNewRulePattern('');
          }}
        >
          <div className="grid-2">
            <input
              type="text"
              className="input"
              placeholder="Wenn Text enthält (z. B. Hausverwaltung)"
              value={newRulePattern}
              onChange={(e) => setNewRulePattern(e.target.value)}
            />
            <select
              className="select"
              value={newRulePath}
              onChange={(e) => setNewRulePath(e.target.value)}
            >
              {config.folders
                .filter((f) => !f.isArchive)
                .map((f) => (
                  <option key={f.path} value={f.path}>
                    → {f.path}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <button type="submit" className="btn btn-sage btn-sm">
              <Plus size={14} />
              Regel hinzufügen
            </button>
          </div>
        </form>

        {rules.length > 0 && (
          <div className="stack-sm">
            {rules.map((r) => (
              <div key={r.id} className="card-subtle row-between">
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>„{r.pattern}“</div>
                  <div className="mono text-xs text-muted truncate">→ {r.targetPath}</div>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  title="Regel löschen"
                  onClick={() => void onDeleteRule(r.id)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card stack">
        <div className="row">
          <KeyRound size={18} color="#155E4B" />
          <h2 className="card-title" style={{ margin: 0 }}>
            Optionaler KI-Turbo (standardmäßig aus)
          </h2>
        </div>
        <p className="text-xs text-muted" style={{ margin: 0 }}>
          Standardmäßig arbeitet DocPilot zu 100 % lokal auf deinem Gerät (0 €, keine Datenweitergabe). Optional kannst du hier einen eigenen Gemini API Key eintragen.
        </p>
        <form className="row" onSubmit={handleSaveGemini}>
          <input
            type="password"
            className="input mono"
            placeholder="Optionaler Gemini API Key (leer = 100 % lokal)"
            value={geminiInput}
            onChange={(e) => setGeminiInput(e.target.value)}
          />
          <button type="submit" className="btn btn-sm">
            {savedGemini ? <Check size={15} /> : 'Speichern'}
          </button>
        </form>
      </div>

      <div className="card stack">
        <div className="row">
          <FolderTree size={18} color="#155E4B" />
          <h2 className="card-title" style={{ margin: 0 }}>
            Verknüpfte Drive-Struktur ({config.folders.length} Zielordner)
          </h2>
        </div>
        <div className="stack-sm" style={{ maxHeight: 280, overflowY: 'auto' }}>
          {config.folders.map((f) => (
            <div key={f.path} className="card-subtle row-between">
              <div style={{ minWidth: 0 }}>
                <div className="mono text-xs" style={{ fontWeight: 600, wordBreak: 'break-all' }}>
                  {f.path}
                </div>
                <div className="text-xs text-muted">{f.description}</div>
              </div>
              {f.id && (
                <a
                  href={`https://drive.google.com/drive/folders/${f.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="icon-btn"
                  title="In Google Drive öffnen"
                >
                  <ExternalLink size={13} />
                </a>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
