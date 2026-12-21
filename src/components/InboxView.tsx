import { useRef, useState } from 'react';
import { AlertCircle, FileUp, Mail, RefreshCw, Tag, Trash2 } from 'lucide-react';
import { downloadGmailAttachment, parseEmlFile } from '../services/gmailService';
import { buildEmailTextPdf } from '../services/pdfBuilder';
import type { InboxMailItem } from '../types';
import { GoogleAuthorizeButton } from './GoogleAuthorizeButton';

interface Props {
  isConnected: boolean;
  onConnect: () => void;
  items: InboxMailItem[];
  loading: boolean;
  error: string | null;
  onRefreshGmail: () => Promise<void>;
  onIgnoreItem: (id: string) => void;
  onOpenForFiling: (blob: Blob, filename: string, textHint: string, sourceLabel: string) => void;
}

export function InboxView({
  isConnected,
  onConnect,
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
        onOpenForFiling(f, f.name, f.name, 'E-Mail-Anhang');
      }
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : 'Import fehlgeschlagen.');
    }
  };

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Smart-Inbox</h1>
          <p className="page-subtitle">
            Neue Dokument-Mails aus Gmail (PDF-Anhänge &amp; Label „Ablage“) sowie Outlook-Import.
          </p>
        </div>
        {isConnected && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={loading}
            onClick={() => void onRefreshGmail()}
          >
            <RefreshCw size={15} />
            {loading ? 'Suche Mails...' : 'Gmail aktualisieren'}
          </button>
        )}
      </div>

      {(error || localError) && (
        <div className="alert error" role="alert">
          <AlertCircle size={18} style={{ flexShrink: 0 }} />
          <div>{error || localError}</div>
        </div>
      )}

      {/* Outlook / Apple Mail .eml drop card */}
      <input
        ref={emlInputRef}
        type="file"
        accept=".eml,message/rfc822,application/pdf"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleImportEml(e.target.files);
          e.target.value = '';
        }}
      />
      <div className="card row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Outlook- oder iPhone-Mail ablegen</div>
          <div className="text-xs text-muted" style={{ marginTop: 2 }}>
            Importiere eine gespeicherte <span className="mono">.eml</span>-Mail oder einen PDF-Anhang – DocPilot wandelt Text-Mails automatisch in PDF um.
          </div>
        </div>
        <button type="button" className="btn btn-sage btn-sm" onClick={() => emlInputRef.current?.click()}>
          <FileUp size={15} />
          .eml / Anhang wählen
        </button>
      </div>

      {/* Gmail Smart-Inbox Section */}
      {!isConnected ? (
        <div className="card stack" style={{ alignItems: 'flex-start' }}>
          <div className="row">
            <Mail size={20} color="#155E4B" />
            <h2 className="card-title" style={{ margin: 0 }}>
              Gmail automatisch auf neue Dokumente prüfen
            </h2>
          </div>
          <p className="text-sm text-muted" style={{ margin: 0 }}>
            Nach dem Verbinden sucht DocPilot im reinen Lesemodus nach neuen PDF-Anhängen (Rechnungen, Bescheide, Verträge) sowie nach allen Mails mit dem Gmail-Label <strong>Ablage</strong>. Newsletter und kleine Signatur-Bilder werden ignoriert.
          </p>
          <GoogleAuthorizeButton onClick={onConnect} label="Gmail & Drive verbinden" />
        </div>
      ) : items.length === 0 ? (
        <div className="card stack-sm" style={{ textAlign: 'center', padding: '28px 18px' }}>
          <Mail size={26} style={{ margin: '0 auto', color: 'var(--ink-faint)' }} />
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
              <div className="row-between" style={{ alignItems: 'flex-start' }}>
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
              </div>
              {item.snippet && <div className="text-xs text-muted">{item.snippet}</div>}
              <div className="row-wrap">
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
  );
}
