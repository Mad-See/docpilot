import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Camera,
  FileCheck2,
  HeartPulse,
  Inbox,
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
  clearPinnedConfigPin,
  createSubfolderInDrive,
  downloadDriveFileBlob,
  exportGoogleDocAsText,
  getPinnedConfigMeta,
  listFilesInFolder,
  loadAppConfigFromDrive,
  loadLearningRulesFromDrive,
  pinVerifiedConfig,
  saveLearningRulesToDrive,
  type PinnedConfigMeta,
} from './services/driveService';
import { fetchSmartInboxMails } from './services/gmailService';
import {
  clearAccessToken,
  getAccessToken,
  getConfiguredClientId,
  hasGmailAccess,
  hasValidAccessToken,
  initGoogleAuth,
  requestGmailAccess,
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
  DriveInboxItem,
  InboxMailItem,
  IncomingDocument,
  IncomingImageBatch,
  LearningRule,
  PkvCase,
  ScanPage,
} from './types';

type TabKey = 'capture' | 'pkv' | 'inbox' | 'settings';

const IGNORED_MAILS_KEY = 'docpilot_ignored_mail_ids';
const SHARE_CACHE_NAME = 'docpilot-share-v1';

function loadIgnoredMailIds(): string[] {
  try {
    const raw = window.localStorage.getItem(IGNORED_MAILS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Geteiltes Bild konnte nicht gelesen werden.'));
    reader.readAsDataURL(blob);
  });
}

export function App() {
  const [tab, setTab] = useState<TabKey>('capture');
  const [isConnected, setIsConnected] = useState(false);
  const [gmailConnected, setGmailConnected] = useState(false);
  const [authBanner, setAuthBanner] = useState<string | null>(null);

  const [config, setConfig] = useState<DocPilotConfig>(DEFAULT_CONFIG);
  const [configLoadedFromDrive, setConfigLoadedFromDrive] = useState(false);
  const [pinnedConfigMeta, setPinnedConfigMeta] = useState<PinnedConfigMeta | null>(() =>
    getPinnedConfigMeta()
  );
  const [rules, setRules] = useState<LearningRule[]>([]);
  const [pkvCases, setPkvCases] = useState<PkvCase[]>([]);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [sheetUrl, setSheetUrl] = useState<string | null>(null);
  const [syncingSheet, setSyncingSheet] = useState(false);

  // Google Drive 00_Posteingang monitoring state
  const [posteingangItems, setPosteingangItems] = useState<DriveInboxItem[]>([]);
  const [loadingPosteingang, setLoadingPosteingang] = useState(false);
  const [posteingangError, setPosteingangError] = useState<string | null>(null);
  const [posteingangBusyId, setPosteingangBusyId] = useState<string | null>(null);

  // Optional Gmail Smart-Inbox state
  const [inboxItems, setInboxItems] = useState<InboxMailItem[]>([]);
  const [ignoredMailIds, setIgnoredMailIds] = useState<string[]>(() => loadIgnoredMailIds());
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [inboxError, setInboxError] = useState<string | null>(null);

  const [incomingDoc, setIncomingDoc] = useState<IncomingDocument | null>(null);
  const [incomingImages, setIncomingImages] = useState<IncomingImageBatch | null>(null);

  const [confirmAction, setConfirmAction] = useState<ConfirmActionState | null>(null);

  const posteingangFolderId = useMemo(
    () => config.folders.find((f) => f.path === '00_Posteingang')?.id || '',
    [config.folders]
  );

  const clearSensitiveState = useCallback(() => {
    setIsConnected(false);
    setGmailConnected(false);
    setConfigLoadedFromDrive(false);
    setConfig(DEFAULT_CONFIG);
    setPkvCases([]);
    setPosteingangItems([]);
    setPosteingangError(null);
    setPosteingangBusyId(null);
    setInboxItems([]);
    setRules([]);
    setSheetId(null);
    setSheetUrl(null);
    setIncomingDoc(null);
    setIncomingImages(null);
    setInboxError(null);
  }, []);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get('incoming-share') === '1' && 'caches' in window) {
      void (async () => {
        try {
          const cache = await caches.open(SHARE_CACHE_NAME);
          const manifestRes = await cache.match('./__shared_manifest');
          if (!manifestRes) return;
          const manifest = await manifestRes.json();

          if (manifest.files?.length > 0) {
            const imagePages: ScanPage[] = [];
            let firstNonImage: { blob: Blob; name: string } | null = null;

            for (let i = 0; i < manifest.files.length; i++) {
              const entry = manifest.files[i];
              const fileRes = await cache.match(entry.key);
              if (!fileRes) continue;
              const blob = await fileRes.blob();
              const mime = entry.type || blob.type || '';
              if (mime.startsWith('image/')) {
                const dataUrl = await blobToDataUrl(blob);
                imagePages.push({
                  id: `shared_${Date.now()}_${i}`,
                  dataUrl,
                  rotation: 0,
                  filter: 'original',
                  label: entry.name || `Geteiltes Bild ${i + 1}`,
                });
              } else if (!firstNonImage) {
                firstNonImage = { blob, name: entry.name || 'Geteiltes_Dokument.pdf' };
              }
            }

            if (imagePages.length > 0) {
              setIncomingImages({
                pages: imagePages,
                sourceLabel: 'Android Teilen (Bild → PDF, EXIF bereinigt)',
              });
              setTab('capture');
            } else if (firstNonImage) {
              setIncomingDoc({
                blob: firstNonImage.blob,
                filename: firstNonImage.name,
                textHint: `${manifest.title || ''}\n${manifest.text || ''}\n${firstNonImage.name}`,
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
        } catch {
          // ignore
        } finally {
          await caches.delete(SHARE_CACHE_NAME).catch(() => {});
          window.history.replaceState({}, '', './');
        }
      })();
    } else if ('caches' in window) {
      void caches.delete(SHARE_CACHE_NAME).catch(() => {});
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

  const handleApiError = useCallback(
    (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('401') || msg.includes('Not authenticated')) {
        clearAccessToken();
        clearSensitiveState();
        setAuthBanner('Deine Google-Sitzung ist abgelaufen. Bitte verbinde dich kurz neu.');
      } else {
        setAuthBanner(msg);
      }
    },
    [clearSensitiveState]
  );

  const refreshPosteingang = useCallback(
    async (cfgOverride?: DocPilotConfig) => {
      const targetCfg = cfgOverride || config;
      const folderId = targetCfg.folders.find((f) => f.path === '00_Posteingang')?.id || '';
      if (!folderId) return;
      setLoadingPosteingang(true);
      setPosteingangError(null);
      try {
        const items = await listFilesInFolder(folderId);
        setPosteingangItems(items);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '00_Posteingang konnte nicht geladen werden.';
        setPosteingangError(msg);
        if (msg.includes('401')) handleApiError(err);
      } finally {
        setLoadingPosteingang(false);
      }
    },
    [config, handleApiError]
  );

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

  const applyVerifiedConfig = useCallback(
    async (activeCfg: DocPilotConfig) => {
      setConfig(activeCfg);
      setConfigLoadedFromDrive(true);
      if (activeCfg.rootFolderId) {
        const loadedRules = await loadLearningRulesFromDrive(activeCfg.rootFolderId).catch(() => []);
        setRules(loadedRules);
      }
      if (activeCfg.gesundheitFolderId) {
        await syncPkvSheet(activeCfg.gesundheitFolderId);
      }
      void refreshPosteingang(activeCfg);
    },
    [refreshPosteingang, syncPkvSheet]
  );

  const refreshGmailInbox = useCallback(async () => {
    if (!hasGmailAccess()) return;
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

  const handleOpenDriveInboxItem = useCallback(
    async (item: DriveInboxItem) => {
      if (!posteingangFolderId) {
        setPosteingangError('Ordner-ID für 00_Posteingang fehlt.');
        return;
      }
      setPosteingangBusyId(item.id);
      setPosteingangError(null);
      try {
        if (item.mimeType.startsWith('image/')) {
          const blob = await downloadDriveFileBlob(item.id);
          const dataUrl = await blobToDataUrl(blob);
          setIncomingImages({
            pages: [
              {
                id: `drive_${item.id}`,
                dataUrl,
                rotation: 0,
                filter: 'document',
                label: item.name,
              },
            ],
            sourceLabel: '00_Posteingang (Bild → PDF)',
            sourceDriveFileId: item.id,
            sourceDriveFolderId: posteingangFolderId,
            sourceFilename: item.name,
          });
          setTab('capture');
        } else if (item.mimeType === 'application/vnd.google-apps.document') {
          const exportedText = await exportGoogleDocAsText(item.id);
          setIncomingDoc({
            blob: null,
            filename: item.name,
            textHint: `${item.name}\n${exportedText}`,
            sourceLabel: '00_Posteingang (Google Doc)',
            sourceDriveFileId: item.id,
            sourceDriveFolderId: posteingangFolderId,
            sourceMimeType: item.mimeType,
          });
          setTab('capture');
        } else if (item.mimeType.startsWith('application/vnd.google-apps.')) {
          setIncomingDoc({
            blob: null,
            filename: item.name,
            textHint: item.name,
            sourceLabel: '00_Posteingang (Google-Datei)',
            sourceDriveFileId: item.id,
            sourceDriveFolderId: posteingangFolderId,
            sourceMimeType: item.mimeType,
          });
          setTab('capture');
        } else {
          const blob = await downloadDriveFileBlob(item.id);
          setIncomingDoc({
            blob,
            filename: item.name,
            textHint: item.name,
            sourceLabel: 'Google Drive · 00_Posteingang',
            sourceDriveFileId: item.id,
            sourceDriveFolderId: posteingangFolderId,
            sourceMimeType: item.mimeType,
          });
          setTab('capture');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Datei aus 00_Posteingang konnte nicht geöffnet werden.';
        setPosteingangError(msg);
        if (msg.includes('401')) handleApiError(err);
      } finally {
        setPosteingangBusyId(null);
      }
    },
    [handleApiError, posteingangFolderId]
  );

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
      setGmailConnected(hasGmailAccess());

      const driveResult = await loadAppConfigFromDrive().catch((err) => {
        console.warn('Config load warning:', err);
        return null;
      });

      if (driveResult) {
        if (driveResult.needsTrustConfirm) {
          setConfirmAction({
            title: 'Geteilte Konfiguration vertrauen?',
            actionLabel: 'Externe docpilot_config.json verankern & verwenden',
            targetDescription: `Datei-ID: ${driveResult.fileId}`,
            itemCount: 1,
            details: [
              `Eigentümer dieser Konfiguration: ${driveResult.ownerEmail}`,
              'Bestätige nur, wenn diese Datei tatsächlich von deinem Partner/Familienkonto stammt.',
              'Nach der Bestätigung wird die Datei-ID lokal gepinnt, damit keine fremde Datei deine Ablage umleiten kann.',
            ],
            onConfirm: async () => {
              pinVerifiedConfig(driveResult.fileId, driveResult.ownerEmail);
              setPinnedConfigMeta({ fileId: driveResult.fileId, ownerEmail: driveResult.ownerEmail });
              await applyVerifiedConfig(driveResult.config);
            },
          });
        } else {
          setPinnedConfigMeta(getPinnedConfigMeta());
          await applyVerifiedConfig(driveResult.config);
        }
      }
    } catch (err) {
      handleApiError(err);
    }
  }, [applyVerifiedConfig, handleApiError]);

  const handleConnectGmail = useCallback(async () => {
    setInboxError(null);
    try {
      await requestGmailAccess();
      setIsConnected(true);
      setGmailConnected(true);
      await refreshGmailInbox();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gmail-Berechtigung fehlgeschlagen.';
      setInboxError(msg);
      if (msg.includes('401')) handleApiError(err);
    }
  }, [handleApiError, refreshGmailInbox]);

  const handleDisconnect = () => {
    revokeAccessToken();
    clearSensitiveState();
    setAuthBanner(null);
  };

  const handleResetConfigPin = () => {
    clearPinnedConfigPin();
    setPinnedConfigMeta(null);
    setAuthBanner(
      'Der Konfigurations-Pin wurde zurückgesetzt. Verbinde dich erneut mit Google, um docpilot_config.json neu zu prüfen.'
    );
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

  const combinedInboxCount = posteingangItems.length + visibleInboxItems.length;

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
    { key: 'inbox', label: 'Posteingang', icon: Inbox, badge: combinedInboxCount || undefined },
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
            className="btn btn-sage btn-sm nowrap"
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
            <div className="row-between-wrap" style={{ flex: 1 }}>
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
            incomingImages={incomingImages}
            onClearIncomingImages={() => setIncomingImages(null)}
            posteingangItems={posteingangItems}
            posteingangBusyId={posteingangBusyId}
            loadingPosteingang={loadingPosteingang}
            onOpenDriveInboxItem={handleOpenDriveInboxItem}
            onRefreshPosteingang={() => refreshPosteingang()}
            onRequestConfirm={setConfirmAction}
            onCreateSubfolder={handleCreateSubfolder}
            onSaveRule={handleSaveRule}
            onUpsertPkvCase={handleUpsertPkvCase}
            onOpenInbox={() => setTab('inbox')}
            inboxCount={combinedInboxCount}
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
            gmailConnected={gmailConnected}
            onConnect={() => void handleConnectGoogle()}
            onConnectGmail={handleConnectGmail}
            posteingangFolderId={posteingangFolderId}
            posteingangItems={posteingangItems}
            loadingPosteingang={loadingPosteingang}
            posteingangError={posteingangError}
            posteingangBusyId={posteingangBusyId}
            onRefreshPosteingang={() => refreshPosteingang()}
            onOpenDriveInboxItem={handleOpenDriveInboxItem}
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
            gmailConnected={gmailConnected}
            onConnect={() => void handleConnectGoogle()}
            onDisconnect={handleDisconnect}
            config={config}
            configLoadedFromDrive={configLoadedFromDrive}
            pinnedConfigMeta={pinnedConfigMeta}
            onResetConfigPin={handleResetConfigPin}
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
