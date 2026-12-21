import { useRef, useState } from 'react';
import { AlertCircle, FileUp, Mail, RefreshCw, Shield, Tag, Trash2 } from 'lucide-react';
import { downloadGmailAttachment, parseEmlFile } from '../services/gmailService';
import { buildEmailTextPdf } from '../services/pdfBuilder';
import type { InboxMailItem } from '../types';
import { GoogleAuthorizeButton } from './GoogleAuthorizeButton';

interface Props {
  isConnected: boolean;
  gmailConnected: boolean;
  onConnect: () => void;
  onConnectGmail: () => Promise<void>;
  items: InboxMailItem[];
  loading: boolean;
  error: string | null;
  onRefreshGmail: () => Promise<void>;
  onIgnoreItem: (id: string) => void;
  onOpenForFiling: (blob: Blob, filename: string, textHint: string, sourceLabel: string) => void;
}

export function InboxView({
  isConnected,
  gmailConnected,
  onConnect,
  onConnectGmail,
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
            Outlook/Apple-Mail-Import (.eml) sowie optionaler Gmail-Abruf im Lesemodus.
          </p>
        </div>
        {isConnected && gmailConnected && (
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
      <div className="card responsive-card-row">
        <div className="grow-text">
          <div style={{ fontWeight: 700, fontSize: 15 }}>Outlook- oder iPhone-Mail ablegen</div>
          <div className="text-xs text-muted" style={{ marginTop: 2 }}>
            Importiere eine gespeicherte <span className="mono">.eml</span>-Mail oder einen PDF-Anhang – DocPilot wandelt Text-Mails lokal in PDF um (ohne Gmail-Zugriff).
          </div>
        </div>
        <button
          type="button"
          className="btn btn-sage btn-sm mobile-full-btn"
          onClick={() => emlInputRef.current?.click()}
        >
          <FileUp size={15} />
          .eml / Anhang wählen
        </button>
      </div>

      {!isConnected ? (
        <div className="card stack" style={{ alignItems: 'flex-start' }}>
          <div className="row">
            <Mail size={20} color="#155E4B" style={{ flexShrink: 0 }} />
            <h2 className="card-title" style={{ margin: 0 }}>
              Gmail optional verbinden
            </h2>
          </div>
          <p className="text-sm text-muted" style={{ margin: 0 }}>
            Aus Sicherheitsgründen wird beim normalen Google-Login <strong>kein</strong> Gmail-Zugriff angefordert. Du kannst DocPilot zuerst verbinden und Gmail bei Bedarf hier separat freigeben – oder jederzeit ohne Gmail per .eml-Import arbeiten.
          </p>
          <GoogleAuthorizeButton onClick={onConnect} label="Zuerst Drive & Sheets verbinden" />
        </div>
      ) : !gmailConnected ? (
        <div className="card stack" style={{ alignItems: 'flex-start' }}>
          <div className="row">
            <Shield size={20} color="#155E4B" style={{ flexShrink: 0 }} />
            <h2 className="card-title" style={{ margin: 0 }}>
              Gmail-Zugriff ist deaktiviert (empfohlenes Sicherheits-Standardprofil)
            </h2>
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
  );
}
