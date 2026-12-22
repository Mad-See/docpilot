import { useRef, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  FileUp,
  Inbox,
  Mail,
  RefreshCw,
  Shield,
  Tag,
  Trash2,
} from 'lucide-react';
import { downloadGmailAttachment, parseEmlFile } from '../services/gmailService';
import { buildEmailTextPdf } from '../services/pdfBuilder';
import type { DriveInboxItem, InboxMailItem } from '../types';
import { GoogleAuthorizeButton } from './GoogleAuthorizeButton';

interface Props {
  isConnected: boolean;
  gmailConnected: boolean;
  onConnect: () => void;
  onConnectGmail: () => Promise<void>;
  posteingangFolderId: string;
  posteingangItems: DriveInboxItem[];
  loadingPosteingang: boolean;
  posteingangError: string | null;
  posteingangBusyId: string | null;
  onRefreshPosteingang: () => Promise<void>;
  onOpenDriveInboxItem: (item: DriveInboxItem) => Promise<void>;
  items: InboxMailItem[];
  loading: boolean;
  error: string | null;
  onRefreshGmail: () => Promise<void>;
  onIgnoreItem: (id: string) => void;
  onOpenForFiling: (blob: Blob, filename: string, textHint: string, sourceLabel: string) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '–';
  if (bytes < 1024) return `${bytes}\u00A0B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}\u00A0KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')}\u00A0MB`;
}

function describeMimeType(mimeType: string, name: string): string {
  const lower = name.toLowerCase();
  if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) return 'PDF';
  if (mimeType.startsWith('image/')) return 'Bild';
  if (mimeType === 'application/vnd.google-apps.document') return 'Google Doc';
  if (mimeType === 'application/vnd.google-apps.spreadsheet') return 'Google Sheet';
  if (mimeType.startsWith('text/')) return 'Text / Datei';
  if (lower.endsWith('.eml') || mimeType === 'message/rfc822') return 'E-Mail';
  return 'Datei';
}

export function InboxView({
  isConnected,
  gmailConnected,
  onConnect,
  onConnectGmail,
  posteingangFolderId,
  posteingangItems,
  loadingPosteingang,
  posteingangError,
  posteingangBusyId,
  onRefreshPosteingang,
  onOpenDriveInboxItem,
  items,
  loading,
  error,
  onRefreshGmail,
  onIgnoreItem,
  onOpenForFiling,
}: Props) {
  const emlInputRef = useRef<HTMLInputElement>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleOpenMailItem = async (item: InboxMailItem) => {
    setBusyId(item.id);
    setLocalError(null);
    try {
      let blob: Blob;
      if (item.attachmentId) {
        blob = await downloadGmailAttachment(item.messageId, item.attachmentId, item.mimeType);
      } else {
        blob = await buildEmailTextPdf({
          subject: item.subject,
          from: item.from,
          date: item.date,
          body: item.rawTextBody || item.snippet,
        });
      }
      const hint = `${item.from}\n${item.subject}\n${item.date}\n${item.snippet}\n${item.rawTextBody || ''}`;
      onOpenForFiling(
        blob,
        item.filename,
        hint,
        item.attachmentId ? 'Gmail-Anhang' : 'Gmail-Nachricht (PDF)'
      );
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : 'Mail-Dokument konnte nicht geladen werden.');
    } finally {
      setBusyId(null);
    }
  };

  const handleImportEml = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setLocalError(null);
    const f = files[0];
    try {
      if (f.name.toLowerCase().endsWith('.eml') || f.type === 'message/rfc822') {
        const parsed = await parseEmlFile(f);
        const pdfBlob = await buildEmailTextPdf(parsed);
        const hint = `${parsed.from}\n${parsed.subject}\n${parsed.date}\n${parsed.body}`;
        onOpenForFiling(pdfBlob, `${parsed.subject}.pdf`, hint, 'Outlook / Apple Mail (.eml → PDF)');
      } else {
        onOpenForFiling(f, f.name, f.name, 'Datei-Import');
      }
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : 'Import fehlgeschlagen.');
    }
  };

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Posteingang</h1>
          <p className="page-subtitle">
            Überwacht deinen Google-Drive-Ordner <span className="mono">00_Posteingang</span>, Datei-Importe (.eml/PDF) &amp; optional Gmail.
          </p>
        </div>
        {isConnected && (
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={loadingPosteingang}
              onClick={() => void onRefreshPosteingang()}
            >
              <RefreshCw size={15} />
              {loadingPosteingang ? 'Prüfe...' : '00_Posteingang aktualisieren'}
            </button>
          </div>
        )}
      </div>

      {/* Section 1: Google Drive 00_Posteingang */}
      <div className="stack-sm">
        <div className="row-between-wrap">
          <div className="row" style={{ gap: 8 }}>
            <Inbox size={18} color="#155E4B" style={{ flexShrink: 0 }} />
            <h2 className="card-title" style={{ margin: 0 }}>
              Google Drive · 00_Posteingang ({posteingangItems.length})
            </h2>
          </div>
          {posteingangFolderId && (
            <a
              href={`https://drive.google.com/drive/folders/${posteingangFolderId}`}
              target="_blank"
              rel="noreferrer"
              className="btn btn-sm"
            >
              In Drive öffnen <ExternalLink size={13} />
            </a>
          )}
        </div>

        {posteingangError && (
          <div className="alert error" role="alert">
            <AlertCircle size={18} style={{ flexShrink: 0 }} />
            <div>{posteingangError}</div>
          </div>
        )}

        {!isConnected ? (
          <div className="card stack" style={{ alignItems: 'flex-start' }}>
            <p className="text-sm text-muted" style={{ margin: 0 }}>
              Verbinde DocPilot mit Google, damit <strong>jede</strong> Datei, die du unterwegs oder aus dem Browser in Google Drive unter <span className="mono">00_Posteingang</span> ablegst, hier automatisch erscheint und einsortiert werden kann.
            </p>
            <GoogleAuthorizeButton onClick={onConnect} label="Drive & Sheets verbinden" />
          </div>
        ) : posteingangItems.length === 0 ? (
          <div className="card stack-sm" style={{ textAlign: 'center', padding: '26px 18px' }}>
            <Inbox size={26} style={{ margin: '0 auto', color: 'var(--ink-faint)' }} />
            <div style={{ fontWeight: 700 }}>
              {loadingPosteingang ? 'Prüfe 00_Posteingang...' : 'Alles einsortiert!'}
            </div>
            <p className="text-sm text-muted" style={{ margin: 0 }}>
              Lege beliebige PDFs, Bestätigungen oder Fotos einfach in Google Drive unter <span className="mono">00_Posteingang</span> ab – sie tauchen hier automatisch auf.
            </p>
          </div>
        ) : (
          <div className="stack-sm">
            {posteingangItems.map((item) => (
              <div key={item.id} className="card stack-sm">
                <div style={{ minWidth: 0 }}>
                  <div className="row-wrap">
                    <span className="pill primary">{describeMimeType(item.mimeType, item.name)}</span>
                    <span className="text-xs text-muted">
                      {item.modifiedTime ? item.modifiedTime.slice(0, 10) : '–'}
                    </span>
                    <span className="text-xs text-muted">{formatBytes(item.sizeBytes)}</span>
                  </div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: 14, marginTop: 6, overflowWrap: 'anywhere' }}>
                    {item.name}
                  </div>
                </div>
                <div className="action-bar">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={posteingangBusyId === item.id}
                    onClick={() => void onOpenDriveInboxItem(item)}
                  >
                    {posteingangBusyId === item.id ? 'Wird geladen...' : 'Analysieren & einsortieren →'}
                  </button>
                  {item.webViewLink && (
                    <a
                      href={item.webViewLink}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-sm"
                    >
                      In Drive ansehen <ExternalLink size={13} />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="divider" />

      {/* Section 2: Outlook / Apple Mail .eml & generic file drop card (no restrictive accept!) */}
      <input
        ref={emlInputRef}
        type="file"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleImportEml(e.target.files);
          e.target.value = '';
        }}
      />
      <div className="card responsive-card-row">
        <div className="grow-text">
          <div style={{ fontWeight: 700, fontSize: 15 }}>Outlook-Mail (.eml) oder Datei wählen</div>
          <div className="text-xs text-muted" style={{ marginTop: 2 }}>
            Alle Dateien (PDF, <span className="mono">.eml</span>, Bilder, Text) – Text-Mails werden lokal in PDF umgewandelt.
          </div>
        </div>
        <button
          type="button"
          className="btn btn-sage btn-sm mobile-full-btn"
          onClick={() => emlInputRef.current?.click()}
        >
          <FileUp size={15} />
          Datei / .eml wählen
        </button>
      </div>

      {/* Section 3: Optional Gmail Smart-Inbox */}
      <div className="stack-sm">
        <div className="row-between-wrap">
          <div className="row" style={{ gap: 8 }}>
            <Mail size={18} color="#155E4B" style={{ flexShrink: 0 }} />
            <h2 className="card-title" style={{ margin: 0 }}>
              Gmail Smart-Inbox (optional)
            </h2>
          </div>
          {isConnected && gmailConnected && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={loading}
              onClick={() => void onRefreshGmail()}
            >
              <RefreshCw size={14} />
              {loading ? 'Suche Mails...' : 'Gmail prüfen'}
            </button>
          )}
        </div>

        {(error || localError) && (
          <div className="alert error" role="alert">
            <AlertCircle size={18} style={{ flexShrink: 0 }} />
            <div>{error || localError}</div>
          </div>
        )}

        {!isConnected ? (
          <div className="card stack" style={{ alignItems: 'flex-start' }}>
            <p className="text-sm text-muted" style={{ margin: 0 }}>
              Aus Sicherheitsgründen wird beim normalen Google-Login <strong>kein</strong> Gmail-Zugriff angefordert. Du kannst ihn bei Bedarf nach dem Verbinden hier separat freigeben.
            </p>
          </div>
        ) : !gmailConnected ? (
          <div className="card stack" style={{ alignItems: 'flex-start' }}>
            <div className="row">
              <Shield size={20} color="#155E4B" style={{ flexShrink: 0 }} />
              <h3 className="card-title" style={{ margin: 0 }}>
                Gmail-Zugriff ist deaktiviert (Sicherheits-Standard)
              </h3>
            </div>
            <p className="text-sm text-muted" style={{ margin: 0 }}>
              Dein aktuelles Login-Token hat bewusst keinen Zugriff auf dein E-Mail-Postfach. Falls du neue PDF-Anhänge und Mails mit dem Label <strong>Ablage</strong> direkt hier abrufen möchtest, kannst du den Lesemodus explizit aktivieren.
            </p>
            <GoogleAuthorizeButton
              onClick={() => void onConnectGmail()}
              label="Gmail optional verbinden (Lesemodus)"
            />
          </div>
        ) : items.length === 0 ? (
          <div className="card stack-sm" style={{ textAlign: 'center', padding: '24px 18px' }}>
            <Mail size={24} style={{ margin: '0 auto', color: 'var(--ink-faint)' }} />
            <div style={{ fontWeight: 700 }}>
              {loading ? 'Prüfe Gmail auf neue Dokumente...' : 'Keine neuen Dokument-Mails offen'}
            </div>
            <p className="text-sm text-muted" style={{ margin: 0 }}>
              Tipp: Markiere in Gmail beliebige Text-Mails mit dem Label <strong>Ablage</strong>, damit sie hier direkt zur PDF-Ablage erscheinen.
            </p>
          </div>
        ) : (
          <div className="stack-sm">
            {items.map((item) => (
              <div key={item.id} className="card stack-sm">
                <div style={{ minWidth: 0 }}>
                  <div className="row-wrap">
                    {item.isLabeledAblage && (
                      <span className="pill primary">
                        <Tag size={11} /> Ablage
                      </span>
                    )}
                    <span className="pill">{item.attachmentId ? 'PDF / Anhang' : 'Mail-Text → PDF'}</span>
                    <span className="text-xs text-muted">{item.date}</span>
                  </div>
                  <div style={{ fontWeight: 700, marginTop: 4 }}>{item.subject}</div>
                  <div className="text-xs text-muted truncate">{item.from}</div>
                  <div className="mono text-xs" style={{ marginTop: 4, color: 'var(--primary)' }}>
                    {item.filename}
                  </div>
                </div>
                {item.snippet && <div className="text-xs text-muted">{item.snippet}</div>}
                <div className="action-bar">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busyId === item.id}
                    onClick={() => void handleOpenMailItem(item)}
                  >
                    {busyId === item.id ? 'Lädt...' : 'Analysieren & ablegen →'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onIgnoreItem(item.id)}
                  >
                    <Trash2 size={14} />
                    Ignorieren
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
