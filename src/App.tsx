import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Camera,
  FileCheck2,
  HeartPulse,
  Mail,
  Settings,
} from 'lucide-react';
import { CaptureView } from './components/CaptureView';
import { ConfirmDialog } from './components/ConfirmDialog';
import { GoogleAuthorizeButton } from './components/GoogleAuthorizeButton';
import { InboxView } from './components/InboxView';
import { PkvCockpitView } from './components/PkvCockpitView';
import { SettingsView } from './components/SettingsView';
import { DEFAULT_CONFIG } from './data/driveFolders';
import {
  createSubfolderInDrive,
  loadAppConfigFromDrive,
  loadLearningRulesFromDrive,
  saveLearningRulesToDrive,
} from './services/driveService';
import { fetchSmartInboxMails } from './services/gmailService';
import {
  clearAccessToken,
  getAccessToken,
  getConfiguredClientId,
  hasValidAccessToken,
  initGoogleAuth,
  revokeAccessToken,
} from './services/googleAuth';
import { buildEmailTextPdf } from './services/pdfBuilder';
import {
  ensurePkvSpreadsheet,
  loadPkvCasesFromSheet,
  savePkvCasesToSheet,
} from './services/sheetsService';
import type {
  ConfirmActionState,
  DocPilotConfig,
  InboxMailItem,
  LearningRule,
  PkvCase,
} from './types';

type TabKey = 'capture' | 'pkv' | 'inbox' | 'settings';

const IGNORED_MAILS_KEY = 'docpilot_ignored_mail_ids';

function loadIgnoredMailIds(): string[] {
  try {
    const raw = window.localStorage.getItem(IGNORED_MAILS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function App() {
  const [tab, setTab] = useState<TabKey>('capture');
  const [isConnected, setIsConnected] = useState(false);
  const [authBanner, setAuthBanner] = useState<string | null>(null);

  const [config, setConfig] = useState<DocPilotConfig>(DEFAULT_CONFIG);
  const [configLoadedFromDrive, setConfigLoadedFromDrive] = useState(false);
  const [rules, setRules] = useState<LearningRule[]>([]);
  const [pkvCases, setPkvCases] = useState<PkvCase[]>([]);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [sheetUrl, setSheetUrl] = useState<string | null>(null);
  const [syncingSheet, setSyncingSheet] = useState(false);

  const [inboxItems, setInboxItems] = useState<InboxMailItem[]>([]);
  const [ignoredMailIds, setIgnoredMailIds] = useState<string[]>(() => loadIgnoredMailIds());
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [inboxError, setInboxError] = useState<string | null>(null);

  const [incomingDoc, setIncomingDoc] = useState<{
    blob: Blob;
    filename: string;
    textHint?: string;
    sourceLabel: string;
  } | null>(null);

  const [confirmAction, setConfirmAction] = useState<ConfirmActionState | null>(null);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get('incoming-share') === '1' && 'caches' in window) {
      void (async () => {
        try {
          const cache = await caches.open('docpilot-share-v1');
          const manifestRes = await cache.match('./__shared_manifest');
          if (!manifestRes) return;
          const manifest = await manifestRes.json();

          if (manifest.files?.length > 0) {
            const first = manifest.files[0];
            const fileRes = await cache.match(first.key);
            if (fileRes) {
              const blob = await fileRes.blob();
              setIncomingDoc({
                blob,
                filename: first.name || 'Geteiltes_Dokument.pdf',
                textHint: `${manifest.title || ''}\n${manifest.text || ''}\n${first.name || ''}`,
                sourceLabel: 'Android Teilen → DocPilot',
              });
              setTab('capture');
            }
          } else if (manifest.text || manifest.title) {
            const pdfBlob = await buildEmailTextPdf({
              subject: manifest.title || 'Geteilter Inhalt',
              from: 'Android Teilen',
              date: new Date().toISOString().slice(0, 10),
              body: `${manifest.text || ''}\n${manifest.url || ''}`,
            });
            setIncomingDoc({
              blob: pdfBlob,
              filename: `${new Date().toISOString().slice(0, 10)}_Geteilt.pdf`,
              textHint: `${manifest.title || ''}\n${manifest.text || ''}`,
              sourceLabel: 'Android Teilen (Text → PDF)',
            });
            setTab('capture');
          }
          await caches.delete('docpilot-share-v1');
          window.history.replaceState({}, '', './');
        } catch {
          // ignore
        }
      })();
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (window.google?.accounts?.oauth2) {
        initGoogleAuth();
        window.clearInterval(timer);
      }
    }, 400);
    return () => window.clearInterval(timer);
  }, []);

  const handleApiError = useCallback((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('401') || msg.includes('Not authenticated')) {
      clearAccessToken();
      setIsConnected(false);
      setAuthBanner('Deine Google-Sitzung ist abgelaufen. Bitte verbinde dich kurz neu.');
    } else {
      setAuthBanner(msg);
    }
  }, []);

  const syncPkvSheet = useCallback(
    async (gesundheitId = config.gesundheitFolderId) => {
      if (!gesundheitId) return;
      setSyncingSheet(true);
      try {
        const sheet = await ensurePkvSpreadsheet(gesundheitId);
        setSheetId(sheet.spreadsheetId);
        setSheetUrl(sheet.webViewLink);
        const loaded = await loadPkvCasesFromSheet(sheet.spreadsheetId);
        setPkvCases(loaded);
      } catch (err) {
        handleApiError(err);
      } finally {
        setSyncingSheet(false);
      }
    },
    [config.gesundheitFolderId, handleApiError]
  );

  const refreshGmailInbox = useCallback(async () => {
    setLoadingInbox(true);
    setInboxError(null);
    try {
      const fetched = await fetchSmartInboxMails(14);
      setInboxItems(fetched);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gmail-Abruf fehlgeschlagen.';
      setInboxError(msg);
      if (msg.includes('401')) handleApiError(err);
    } finally {
      setLoadingInbox(false);
    }
  }, [handleApiError]);

  const handleConnectGoogle = useCallback(async () => {
    setAuthBanner(null);
    if (!getConfiguredClientId()) {
      setTab('settings');
      setAuthBanner(
        'Bitte trage zuerst deine öffentliche Google OAuth Client ID unten in den Einstellungen ein (kostenlos ohne Rechnungskonto).'
      );
      return;
    }
    try {
      await getAccessToken({ interactive: true });
      setIsConnected(true);

      // Load private docpilot_config.json from user's own Google Drive!
      const driveConfig = await loadAppConfigFromDrive().catch(() => null);
      const activeCfg = driveConfig || config;
      if (driveConfig) {
        setConfig(driveConfig);
        setConfigLoadedFromDrive(true);
      }

      if (activeCfg.rootFolderId) {
        const loadedRules = await loadLearningRulesFromDrive(activeCfg.rootFolderId).catch(() => []);
        setRules(loadedRules);
      }

      if (activeCfg.gesundheitFolderId) {
        await syncPkvSheet(activeCfg.gesundheitFolderId);
      }

      void refreshGmailInbox();
    } catch (err) {
      handleApiError(err);
    }
  }, [config, handleApiError, refreshGmailInbox, syncPkvSheet]);

  const handleDisconnect = () => {
    revokeAccessToken();
    setIsConnected(false);
    setConfigLoadedFromDrive(false);
    setConfig(DEFAULT_CONFIG);
    setAuthBanner(null);
  };

  const handleCreateSubfolder = async (parentPath: string, name: string) => {
    const parent = config.folders.find((f) => f.path === parentPath);
    if (!parent?.id) return;
    setConfirmAction({
      title: 'Neuen Ordner in Google Drive anlegen',
      actionLabel: 'Unterordner erstellen',
      targetDescription: `Dokumente/${parentPath}/${name}`,
      itemCount: 1,
      details: ['Der neue Ordner steht sofort für die Ablage zur Verfügung.'],
      onConfirm: async () => {
        const created = await createSubfolderInDrive(name, parent.id);
        setConfig((prev) => ({
          ...prev,
          folders: [
            ...prev.folders,
            {
              path: `${parentPath}/${created.name}`,
              id: created.id,
              description: `Benutzerdefinierter Unterordner unter ${parentPath}`,
              keywords: [created.name.toLowerCase()],
            },
          ],
        }));
      },
    });
  };

  const handleSaveRule = async (rule: LearningRule) => {
    const nextRules = [rule, ...rules.filter((r) => r.pattern.toLowerCase() !== rule.pattern.toLowerCase())];
    setRules(nextRules);
    if (isConnected && hasValidAccessToken() && config.rootFolderId) {
      await saveLearningRulesToDrive(config.rootFolderId, nextRules);
    }
  };

  const handleDeleteRule = async (id: string) => {
    const nextRules = rules.filter((r) => r.id !== id);
    if (isConnected && hasValidAccessToken() && config.rootFolderId) {
      setConfirmAction({
        title: 'Lernregel entfernen',
        actionLabel: 'docpilot_rules.json in Google Drive aktualisieren',
        targetDescription: 'Dokumente/docpilot_rules.json',
        itemCount: 1,
        details: ['Die gelöschte Regel wird nicht mehr automatisch angewendet.'],
        onConfirm: async () => {
          await saveLearningRulesToDrive(config.rootFolderId, nextRules);
          setRules(nextRules);
        },
      });
    } else {
      setRules(nextRules);
    }
  };

  const handleUpsertPkvCase = async (updated: PkvCase) => {
    const exists = pkvCases.some((c) => c.caseId === updated.caseId);
    const nextCases = exists
      ? pkvCases.map((c) => (c.caseId === updated.caseId ? updated : c))
      : [updated, ...pkvCases];

    setPkvCases(nextCases);

    if (isConnected && hasValidAccessToken() && config.gesundheitFolderId) {
      const targetSheetId = sheetId || (await ensurePkvSpreadsheet(config.gesundheitFolderId)).spreadsheetId;
      if (!sheetId) setSheetId(targetSheetId);
      await savePkvCasesToSheet(targetSheetId, nextCases);
    }
  };

  const visibleInboxItems = useMemo(
    () => inboxItems.filter((item) => !ignoredMailIds.includes(item.id)),
    [inboxItems, ignoredMailIds]
  );

  const handleIgnoreMail = (id: string) => {
    const next = [...ignoredMailIds, id];
    setIgnoredMailIds(next);
    try {
      window.localStorage.setItem(IGNORED_MAILS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const openActionCasesCount = useMemo(
    () =>
      pkvCases.filter(
        (c) =>
          !c.archived &&
          (!c.paid ||
            c.beihilfeStatus === 'offen' ||
            c.pkvStatus === 'offen' ||
            c.b80Status === 'handlungsbedarf')
      ).length,
    [pkvCases]
  );

  const navItems: Array<{ key: TabKey; label: string; icon: typeof Camera; badge?: number; warn?: boolean }> = [
    { key: 'capture', label: 'Erfassen', icon: Camera },
    { key: 'pkv', label: 'Erstattungen', icon: HeartPulse, badge: openActionCasesCount || undefined, warn: true },
    { key: 'inbox', label: 'Smart-Inbox', icon: Mail, badge: visibleInboxItems.length || undefined },
    { key: 'settings', label: 'Einstellungen', icon: Settings },
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div>
          <div className="brand">
            <div className="brand-mark">
              <FileCheck2 size={20} />
            </div>
            <div>
              <div className="brand-title">DocPilot</div>
              <div className="brand-sub">{config.householdName}</div>
            </div>
          </div>

          <nav className="nav-list" aria-label="Hauptnavigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`nav-item${tab === item.key ? ' active' : ''}`}
                  onClick={() => setTab(item.key)}
                >
                  <span className="nav-item-left">
                    <Icon size={18} />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span className={`nav-badge${item.warn ? ' warn' : ''}`}>{item.badge}</span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="stack-sm">
          {isConnected ? (
            <div className="card-subtle row-between text-xs">
              <span style={{ fontWeight: 600, color: 'var(--success)' }}>● Drive &amp; Sheet aktiv</span>
            </div>
          ) : (
            <GoogleAuthorizeButton
              onClick={() => void handleConnectGoogle()}
              label="Google verbinden"
              fullWidth
            />
          )}
        </div>
      </aside>

      <header className="mobile-header">
        <div className="row" style={{ gap: 9 }}>
          <div className="brand-mark" style={{ width: 32, height: 32, borderRadius: 9 }}>
            <FileCheck2 size={17} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 15, lineHeight: 1.1 }}>DocPilot</div>
            <div className="text-xs text-muted">
              {isConnected ? `${config.householdName} · Verbunden` : 'Lokal bereit'}
            </div>
          </div>
        </div>
        {!isConnected && (
          <button
            type="button"
            className="btn btn-sage btn-sm"
            onClick={() => void handleConnectGoogle()}
          >
            Verbinden
          </button>
        )}
      </header>

      <main className="main-content">
        {authBanner && (
          <div className="alert error" role="alert" style={{ marginBottom: 16 }}>
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
            <div className="row-between" style={{ flex: 1, flexWrap: 'wrap' }}>
              <span>{authBanner}</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleConnectGoogle()}
              >
                Erneut verbinden
              </button>
            </div>
          </div>
        )}

        {tab === 'capture' && (
          <CaptureView
            isConnected={isConnected}
            onConnect={() => void handleConnectGoogle()}
            config={config}
            rules={rules}
            pkvCases={pkvCases}
            incomingDoc={incomingDoc}
            onClearIncomingDoc={() => setIncomingDoc(null)}
            onRequestConfirm={setConfirmAction}
            onCreateSubfolder={handleCreateSubfolder}
            onSaveRule={handleSaveRule}
            onUpsertPkvCase={handleUpsertPkvCase}
            onOpenInbox={() => setTab('inbox')}
            inboxCount={visibleInboxItems.length}
          />
        )}

        {tab === 'pkv' && (
          <PkvCockpitView
            isConnected={isConnected}
            onConnect={() => void handleConnectGoogle()}
            config={config}
            cases={pkvCases}
            sheetUrl={sheetUrl}
            syncing={syncingSheet}
            onSyncSheet={() => syncPkvSheet()}
            onUpsertCase={handleUpsertPkvCase}
            onRequestConfirm={setConfirmAction}
          />
        )}

        {tab === 'inbox' && (
          <InboxView
            isConnected={isConnected}
            onConnect={() => void handleConnectGoogle()}
            items={visibleInboxItems}
            loading={loadingInbox}
            error={inboxError}
            onRefreshGmail={refreshGmailInbox}
            onIgnoreItem={handleIgnoreMail}
            onOpenForFiling={(blob, filename, textHint, sourceLabel) => {
              setIncomingDoc({ blob, filename, textHint, sourceLabel });
              setTab('capture');
            }}
          />
        )}

        {tab === 'settings' && (
          <SettingsView
            isConnected={isConnected}
            onConnect={() => void handleConnectGoogle()}
            onDisconnect={handleDisconnect}
            config={config}
            configLoadedFromDrive={configLoadedFromDrive}
            rules={rules}
            onAddRule={handleSaveRule}
            onDeleteRule={handleDeleteRule}
          />
        )}
      </main>

      <nav className="bottom-nav" aria-label="Mobile Navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              className={`bottom-tab${tab === item.key ? ' active' : ''}`}
              onClick={() => setTab(item.key)}
            >
              <Icon size={20} />
              <span>{item.label}</span>
              {item.badge !== undefined && <span className="bottom-dot">{item.badge}</span>}
            </button>
          );
        })}
      </nav>

      <ConfirmDialog action={confirmAction} onClose={() => setConfirmAction(null)} />
    </div>
  );
}

export default App;
