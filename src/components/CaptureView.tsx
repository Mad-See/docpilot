import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Download,
  ExternalLink,
  FilePlus2,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Mail,
  RotateCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  classifyDocumentLocally,
  extractQuickPdfText,
  runOnDeviceOcr,
} from '../services/documentAnalyzer';
import { checkDuplicateInFolder, createDriveShortcut, uploadPdfToFolder } from '../services/driveService';
import { parseEmlFile } from '../services/gmailService';
import { buildEmailTextPdf, buildMultiPagePdf } from '../services/pdfBuilder';
import type {
  AnalysisResult,
  ConfirmActionState,
  DocPilotConfig,
  LearningRule,
  PersonId,
  PkvCase,
  ScanPage,
} from '../types';
import { normalizeProfileType } from '../types';
import { FolderPickerModal } from './FolderPickerModal';
import { GoogleAuthorizeButton } from './GoogleAuthorizeButton';

interface IncomingDocument {
  blob: Blob;
  filename: string;
  textHint?: string;
  sourceLabel: string;
}

interface Props {
  isConnected: boolean;
  onConnect: () => void;
  config: DocPilotConfig;
  rules: LearningRule[];
  pkvCases: PkvCase[];
  incomingDoc: IncomingDocument | null;
  onClearIncomingDoc: () => void;
  incomingImages: ScanPage[] | null;
  onClearIncomingImages: () => void;
  onRequestConfirm: (action: ConfirmActionState) => void;
  onCreateSubfolder: (parentPath: string, name: string) => Promise<void>;
  onSaveRule: (rule: LearningRule) => Promise<void>;
  onUpsertPkvCase: (pkvCase: PkvCase) => Promise<void>;
  onOpenInbox: () => void;
  inboxCount: number;
}

function nextCaseNumber(cases: PkvCase[]): number {
  let max = 0;
  for (const c of cases) {
    const m = c.caseId.match(/-(\d+)$/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

export function CaptureView({
  isConnected,
  onConnect,
  config,
  rules,
  pkvCases,
  incomingDoc,
  onClearIncomingDoc,
  incomingImages,
  onClearIncomingImages,
  onRequestConfirm,
  onCreateSubfolder,
  onSaveRule,
  onUpsertPkvCase,
  onOpenInbox,
  inboxCount,
}: Props) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [pages, setPages] = useState<ScanPage[]>([]);
  const [readyPdfBlob, setReadyPdfBlob] = useState<Blob | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [analyzing, setAnalyzing] = useState(false);
  const [ocrProgress, setOcrProgress] = useState({ pct: 0, text: '' });
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);

  const [targetPath, setTargetPath] = useState('00_Posteingang');
  const [filename, setFilename] = useState('');
  const [person, setPerson] = useState<PersonId>('Familie');
  const [docDate, setDocDate] = useState(new Date().toISOString().slice(0, 10));
  const [amountInput, setAmountInput] = useState('');
  const [taxShortcut, setTaxShortcut] = useState(false);
  const [kfzShortcutPath, setKfzShortcutPath] = useState('');
  const [createPkvEntry, setCreatePkvEntry] = useState(false);
  const [linkBescheidCaseId, setLinkBescheidCaseId] = useState('');
  const [rememberRule, setRememberRule] = useState(false);
  const [rulePattern, setRulePattern] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<{
    filename: string;
    path: string;
    webViewLink?: string;
    shortcuts: string[];
  } | null>(null);

  useEffect(() => {
    if (!incomingDoc) return;
    void (async () => {
      setErrorMsg(null);
      setSavedBanner(null);
      setPages([]);
      setReadyPdfBlob(incomingDoc.blob);
      setSourceLabel(incomingDoc.sourceLabel);
      await runAnalysisForBlob(incomingDoc.blob, incomingDoc.filename, incomingDoc.textHint || '');
      onClearIncomingDoc();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingDoc]);

  // Route Android-shared images through pages -> buildMultiPagePdf() to strip EXIF metadata & emit real PDF
  useEffect(() => {
    if (!incomingImages || incomingImages.length === 0) return;
    setErrorMsg(null);
    setSavedBanner(null);
    setReadyPdfBlob(null);
    setAnalysis(null);
    setPages(incomingImages);
    setSourceLabel('Android Teilen (Bild → PDF, EXIF bereinigt)');
    onClearIncomingImages();
  }, [incomingImages, onClearIncomingImages]);

  const applyAnalysisToForm = (res: AnalysisResult) => {
    setAnalysis(res);
    setTargetPath(res.suggestedPath);
    setFilename(res.suggestedFilename);
    setPerson(res.person);
    setDocDate(res.date);
    setAmountInput(res.amount !== undefined ? res.amount.toFixed(2).replace('.', ',') : '');
    setTaxShortcut(res.taxShortcut);
    setKfzShortcutPath(res.kfzShortcutPath || '');
    setCreatePkvEntry(res.docKind === 'arzt_rechnung');
    setRememberRule(false);
    setRulePattern(res.sender);

    if (
      res.docKind === 'beihilfe_bescheid' ||
      res.docKind === 'pkv_bescheid' ||
      res.docKind === 'b80_bescheid'
    ) {
      const openCandidate = pkvCases.find(
        (c) => !c.archived && (res.person === 'Familie' || c.person === res.person)
      );
      setLinkBescheidCaseId(openCandidate?.caseId || '');
    } else {
      setLinkBescheidCaseId('');
    }
  };

  const handleAddImageFiles = async (fileList: FileList | null, fromCamera: boolean) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);
    setSavedBanner(null);
    setReadyPdfBlob(null);
    setAnalysis(null);

    const newPages: ScanPage[] = [];
    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      if (!f.type.startsWith('image/')) continue;
      const dataUrl = await readAsDataUrl(f);
      newPages.push({
        id: `${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        dataUrl,
        originalFile: f,
        rotation: 0,
        filter: fromCamera ? 'document' : 'original',
        label: fromCamera ? `Seite ${pages.length + newPages.length + 1}` : f.name,
      });
    }
    setPages((prev) => [...prev, ...newPages]);
    setSourceLabel(fromCamera ? 'Kamera-Scan (Multi-Page)' : 'Screenshot / Galerie');
  };

  const handleGenericFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);
    setSavedBanner(null);

    const first = fileList[0];
    if (first.type.startsWith('image/')) {
      await handleAddImageFiles(fileList, false);
      return;
    }

    if (first.name.toLowerCase().endsWith('.eml') || first.type === 'message/rfc822') {
      setAnalyzing(true);
      setOcrProgress({ pct: 35, text: 'Lese E-Mail (.eml) und erstelle PDF...' });
      try {
        const parsed = await parseEmlFile(first);
        const pdfBlob = await buildEmailTextPdf(parsed);
        setPages([]);
        setReadyPdfBlob(pdfBlob);
        setSourceLabel('E-Mail (.eml → PDF)');
        const textHint = `${parsed.from}\n${parsed.subject}\n${parsed.date}\n${parsed.body}`;
        await runAnalysisForBlob(pdfBlob, `${parsed.subject}.pdf`, textHint);
      } catch (e) {
        setErrorMsg(e instanceof Error ? e.message : 'E-Mail konnte nicht verarbeitet werden.');
      } finally {
        setAnalyzing(false);
      }
      return;
    }

    setPages([]);
    setReadyPdfBlob(first);
    setSourceLabel(`PDF-Datei (${Math.max(1, Math.round(first.size / 1024))}\u00A0KB)`);
    await runAnalysisForBlob(first, first.name, first.name);
  };

  const runAnalysisForBlob = async (blob: Blob, fname: string, textHint: string) => {
    setAnalyzing(true);
    setOcrProgress({ pct: 45, text: 'Extrahiere Dokumenttext...' });
    try {
      const text = await extractQuickPdfText(blob, textHint);
      setOcrProgress({ pct: 80, text: 'Bestimme passenden Ordner & Dateinamen...' });
      const res = classifyDocumentLocally({
        text,
        filenameHint: fname,
        config,
        rules,
        caseNumberHint: nextCaseNumber(pkvCases),
      });
      applyAnalysisToForm(res);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Analyse fehlgeschlagen.');
    } finally {
      setAnalyzing(false);
      setOcrProgress({ pct: 0, text: '' });
    }
  };

  const handleAnalyzePages = async () => {
    if (pages.length === 0) return;
    setErrorMsg(null);
    setAnalyzing(true);
    try {
      const pdfBlob = await buildMultiPagePdf(pages);
      setReadyPdfBlob(pdfBlob);
      const ocrText = await runOnDeviceOcr(pages, (pct, text) => setOcrProgress({ pct, text }));
      const res = classifyDocumentLocally({
        text: ocrText,
        filenameHint: pages[0]?.label || 'Scan',
        config,
        rules,
        caseNumberHint: nextCaseNumber(pkvCases),
      });
      applyAnalysisToForm(res);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'OCR/PDF-Erzeugung fehlgeschlagen.');
    } finally {
      setAnalyzing(false);
      setOcrProgress({ pct: 0, text: '' });
    }
  };

  const parseAmountInput = (): number => {
    const clean = amountInput.replace(/\s/g, '').replace('€', '').replace(',', '.');
    const n = Number(clean);
    return Number.isFinite(n) && n > 0 ? Number(n.toFixed(2)) : 0;
  };

  const handleDownloadPdfLocally = () => {
    if (!readyPdfBlob) return;
    const url = URL.createObjectURL(readyPdfBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'DocPilot_Scan.pdf';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveToDrive = async () => {
    if (!readyPdfBlob || !analysis) return;
    setErrorMsg(null);

    const folderEntry = config.folders.find((f) => f.path === targetPath);
    if (!folderEntry || !folderEntry.id) {
      setErrorMsg(
        'Zielordner-ID nicht gefunden. Bitte verbinde Google Drive erneut, damit docpilot_config.json geladen wird.'
      );
      return;
    }

    const finalName = filename.trim().endsWith('.pdf') ? filename.trim() : `${filename.trim()}.pdf`;
    const details: string[] = [];
    let itemCount = 1;

    try {
      const dups = await checkDuplicateInFolder(finalName, folderEntry.id);
      if (dups.length > 0) {
        details.push(`Achtung: Eine Datei namens „${finalName}“ existiert bereits in diesem Ordner!`);
      }
    } catch {
      // handled in confirm
    }

    if (taxShortcut && targetPath !== config.taxFolderPath) {
      details.push(`Erstellt zusätzlich einen Google-Drive-Shortcut in ${config.taxFolderPath} (kein Duplikat).`);
      itemCount += 1;
    }
    if (kfzShortcutPath && kfzShortcutPath !== targetPath) {
      details.push(`Erstellt zusätzlich einen Google-Drive-Shortcut in ${kfzShortcutPath}.`);
      itemCount += 1;
    }
    const matchedPersonCfg =
      config.persons.find((p) => p.id === person) ||
      config.persons.find((p) => normalizeProfileType(p.profileType) === 'kind_80_20_b80') ||
      config.persons[0];

    if (createPkvEntry && matchedPersonCfg) {
      details.push(
        `Legt einen offenen Erstattungsfall für ${matchedPersonCfg.label} im PKV-/Beihilfe-Cockpit & Google Sheet an.`
      );
    }
    if (linkBescheidCaseId) {
      details.push(`Verknüpft diesen Bescheid mit Fall ${linkBescheidCaseId} und aktualisiert Betrag & Status.`);
    }
    if (rememberRule && rulePattern.trim()) {
      details.push(`Speichert neue Lernregel: „${rulePattern.trim()}“ → ${targetPath}.`);
    }

    onRequestConfirm({
      title: 'In Google Drive speichern',
      actionLabel: 'PDF hochladen & Verknüpfungen anlegen',
      targetDescription: `Dokumente/${targetPath}/${finalName}`,
      itemCount,
      details,
      onConfirm: async () => {
        const uploaded = await uploadPdfToFolder(readyPdfBlob, finalName, folderEntry.id);
        const createdShortcuts: string[] = [];

        if (taxShortcut && targetPath !== config.taxFolderPath) {
          const taxFolder = config.folders.find((f) => f.path === config.taxFolderPath);
          if (taxFolder?.id) {
            await createDriveShortcut(uploaded.id, finalName, taxFolder.id);
            createdShortcuts.push(config.taxFolderPath);
          }
        }
        if (kfzShortcutPath && kfzShortcutPath !== targetPath) {
          const kfzFolder = config.folders.find((f) => f.path === kfzShortcutPath);
          if (kfzFolder?.id) {
            await createDriveShortcut(uploaded.id, finalName, kfzFolder.id);
            createdShortcuts.push(kfzShortcutPath);
          }
        }

        const amt = parseAmountInput();

        if (createPkvEntry && matchedPersonCfg) {
          const pType = normalizeProfileType(matchedPersonCfg.profileType);
          const isChild = pType === 'kind_80_20_b80';
          const num = nextCaseNumber(pkvCases);
          const year2 = docDate.slice(2, 4) || '26';
          const caseId = `G${year2}-${String(num).padStart(3, '0')}`;
          const newCase: PkvCase = {
            caseId,
            person: matchedPersonCfg.id,
            profileType: pType,
            provider: analysis.sender,
            description: 'Arztrechnung',
            invoiceDate: docDate,
            dueDate: analysis.dueDate || docDate,
            totalAmount: amt,
            paid: false,
            paidDate: '',
            beihilfeStatus: isChild || pType === 'beihilfe_own' ? 'offen' : 'nicht_noetig',
            beihilfeSubmittedDate: '',
            beihilfeReimbursedDate: '',
            beihilfeAmount: 0,
            beihilfeDocId: '',
            beihilfeDocName: '',
            pkvStatus: isChild || pType === 'pkv_100' ? 'offen' : 'nicht_noetig',
            pkvSubmittedDate: '',
            pkvReimbursedDate: '',
            pkvAmount: 0,
            pkvDocId: '',
            pkvDocName: '',
            b80Status: 'nicht_noetig',
            b80SubmittedDate: '',
            b80ReimbursedDate: '',
            b80Amount: 0,
            b80DocId: '',
            b80DocName: '',
            invoiceDriveFileId: uploaded.id,
            invoiceFilename: finalName,
            invoiceFolderPath: targetPath,
            archived: false,
            notes: '',
            updatedAt: new Date().toISOString().slice(0, 10),
          };
          await onUpsertPkvCase(newCase);
        }

        if (linkBescheidCaseId) {
          const existing = pkvCases.find((c) => c.caseId === linkBescheidCaseId);
          if (existing) {
            const updated: PkvCase = { ...existing, updatedAt: new Date().toISOString().slice(0, 10) };
            const existingType = normalizeProfileType(existing.profileType);
            if (analysis.docKind === 'beihilfe_bescheid') {
              updated.beihilfeAmount = amt;
              updated.beihilfeReimbursedDate = docDate;
              updated.beihilfeDocId = uploaded.id;
              updated.beihilfeDocName = finalName;
              const expected80 = Number((existing.totalAmount * 0.8).toFixed(2));
              if (existingType === 'kind_80_20_b80' && amt < expected80 - 0.5) {
                updated.beihilfeStatus = 'gekuerzt';
                updated.b80Status = 'handlungsbedarf';
              } else {
                updated.beihilfeStatus = 'erstattet';
              }
            } else if (analysis.docKind === 'pkv_bescheid') {
              updated.pkvAmount = amt;
              updated.pkvReimbursedDate = docDate;
              updated.pkvDocId = uploaded.id;
              updated.pkvDocName = finalName;
              updated.pkvStatus = 'erstattet';
            } else if (analysis.docKind === 'b80_bescheid') {
              updated.b80Amount = amt;
              updated.b80ReimbursedDate = docDate;
              updated.b80DocId = uploaded.id;
              updated.b80DocName = finalName;
              updated.b80Status = 'erstattet';
            }
            await onUpsertPkvCase(updated);
          }
        }

        if (rememberRule && rulePattern.trim()) {
          await onSaveRule({
            id: `rule_${Date.now()}`,
            pattern: rulePattern.trim(),
            targetPath,
            docKind: analysis.docKind,
            taxShortcut,
            kfzVehiclePath: kfzShortcutPath || undefined,
            createdAt: new Date().toISOString().slice(0, 10),
          });
        }

        setSavedBanner({
          filename: finalName,
          path: targetPath,
          webViewLink: uploaded.webViewLink,
          shortcuts: createdShortcuts,
        });
        setPages([]);
        setReadyPdfBlob(null);
        setAnalysis(null);
      },
    });
  };

  const resetCapture = () => {
    setPages([]);
    setReadyPdfBlob(null);
    setAnalysis(null);
    setErrorMsg(null);
    setSavedBanner(null);
  };

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Dokument erfassen</h1>
          <p className="page-subtitle">
            Briefe (1–N Seiten), Screenshots, PDFs oder E-Mails lokal analysieren &amp; direkt ablegen.
          </p>
        </div>
        {inboxCount > 0 && (
          <button type="button" className="btn btn-sage btn-sm" onClick={onOpenInbox}>
            <Mail size={15} />
            {inboxCount} neue Mail-Dokumente
          </button>
        )}
      </div>

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleAddImageFiles(e.target.files, true);
          e.target.value = '';
        }}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleAddImageFiles(e.target.files, false);
          e.target.value = '';
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,image/*,.eml,message/rfc822"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleGenericFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {errorMsg && (
        <div className="alert error" role="alert">
          <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <div>{errorMsg}</div>
        </div>
      )}

      {savedBanner && (
        <div className="alert success" role="status">
          <CheckCircle2 size={20} style={{ flexShrink: 0, marginTop: 1 }} />
          <div className="stack-sm" style={{ flex: 1, gap: 4 }}>
            <strong>Erfolgreich in Google Drive gespeichert!</strong>
            <div className="mono text-xs" style={{ overflowWrap: 'anywhere' }}>
              Dokumente/{savedBanner.path}/{savedBanner.filename}
            </div>
            {savedBanner.shortcuts.length > 0 && (
              <div className="text-xs">
                + Shortcut(s) angelegt in: {savedBanner.shortcuts.join(', ')}
              </div>
            )}
            <div className="action-bar" style={{ marginTop: 6 }}>
              {savedBanner.webViewLink && (
                <a
                  href={savedBanner.webViewLink}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm"
                >
                  In Google Drive öffnen <ExternalLink size={13} />
                </a>
              )}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setSavedBanner(null);
                  cameraInputRef.current?.click();
                }}
              >
                Nächsten Brief scannen
              </button>
            </div>
          </div>
        </div>
      )}

      {pages.length === 0 && !analysis && !analyzing && (
        <div className="capture-grid">
          <button
            type="button"
            className="action-tile hero"
            onClick={() => cameraInputRef.current?.click()}
          >
            <div className="action-tile-icon">
              <Camera size={22} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Brief fotografieren</div>
              <div className="text-xs" style={{ opacity: 0.9, marginTop: 2 }}>
                1 oder mehrere Seiten → 1 kompaktes PDF
              </div>
            </div>
          </button>

          <button
            type="button"
            className="action-tile"
            onClick={() => galleryInputRef.current?.click()}
          >
            <div className="action-tile-icon">
              <ImageIcon size={22} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Screenshot / Fotos</div>
              <div className="text-xs text-muted" style={{ marginTop: 2 }}>
                Einzeln oder mehrere Bilder bündeln
              </div>
            </div>
          </button>

          <button
            type="button"
            className="action-tile"
            onClick={() => fileInputRef.current?.click()}
          >
            <div className="action-tile-icon">
              <FileText size={22} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>PDF oder E-Mail (.eml)</div>
              <div className="text-xs text-muted" style={{ marginTop: 2 }}>
                Downloads, Outlook-Mails, Anhänge
              </div>
            </div>
          </button>

          <button type="button" className="action-tile" onClick={onOpenInbox}>
            <div className="action-tile-icon">
              <Mail size={22} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Smart-Inbox</div>
              <div className="text-xs text-muted" style={{ marginTop: 2 }}>
                Outlook (.eml) &amp; optionales Gmail-Label
              </div>
            </div>
          </button>
        </div>
      )}

      {pages.length > 0 && !analysis && !analyzing && (
        <div className="card stack">
          <div className="row-between-wrap">
            <div style={{ minWidth: 0, flex: '1 1 200px' }}>
              <h2 className="card-title">Gescannte Seiten ({pages.length})</h2>
              <p className="text-xs text-muted" style={{ margin: 0 }}>
                Füge weitere Seiten hinzu – sie werden lokal zu genau einer PDF kombiniert (EXIF wird entfernt).
              </p>
            </div>
            <button type="button" className="btn btn-sm" onClick={resetCapture}>
              Verwerfen
            </button>
          </div>

          <div className="scan-strip">
            {pages.map((p, idx) => (
              <div key={p.id} className="scan-thumb">
                <div className="scan-thumb-img-wrap">
                  <img
                    src={p.dataUrl}
                    alt={p.label}
                    style={{
                      transform: `rotate(${p.rotation}deg)`,
                      filter:
                        p.filter === 'document'
                          ? 'contrast(1.22) brightness(1.05)'
                          : p.filter === 'bw'
                            ? 'grayscale(1) contrast(1.4)'
                            : 'none',
                    }}
                  />
                </div>
                <div className="scan-thumb-controls">
                  <span className="text-xs" style={{ fontWeight: 600 }}>
                    S. {idx + 1}
                  </span>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="icon-btn"
                      title="90° drehen"
                      aria-label={`Seite ${idx + 1} drehen`}
                      onClick={() =>
                        setPages((prev) =>
                          prev.map((item) =>
                            item.id === p.id ? { ...item, rotation: (item.rotation + 90) % 360 } : item
                          )
                        )
                      }
                    >
                      <RotateCw size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Filter wechseln"
                      aria-label={`Seite ${idx + 1} Filter wechseln`}
                      onClick={() =>
                        setPages((prev) =>
                          prev.map((item) =>
                            item.id === p.id
                              ? {
                                  ...item,
                                  filter:
                                    item.filter === 'document'
                                      ? 'bw'
                                      : item.filter === 'bw'
                                        ? 'original'
                                        : 'document',
                                }
                              : item
                          )
                        )
                      }
                    >
                      <Sparkles size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Seite entfernen"
                      aria-label={`Seite ${idx + 1} entfernen`}
                      onClick={() => setPages((prev) => prev.filter((item) => item.id !== p.id))}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="action-bar">
            <button type="button" className="btn" onClick={() => cameraInputRef.current?.click()}>
              <FilePlus2 size={16} />
              Weitere Seite fotografieren
            </button>
            <button type="button" className="btn" onClick={() => galleryInputRef.current?.click()}>
              <ImageIcon size={16} />
              Aus Galerie
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleAnalyzePages()}
            >
              Als 1 PDF erstellen &amp; analysieren
            </button>
          </div>
        </div>
      )}

      {analyzing && (
        <div className="card stack">
          <div className="row-between">
            <strong>Dokument wird lokal analysiert...</strong>
            <span className="mono text-xs text-muted">{ocrProgress.pct}&nbsp;%</span>
          </div>
          <div className="progress-track">
            <div
              className="progress-seg-pkv"
              style={{ width: `${Math.max(8, ocrProgress.pct)}%`, transition: 'width 0.25s ease' }}
            />
          </div>
          <div className="text-sm text-muted">
            {ocrProgress.text || 'Texterkennung läuft 100\u00A0% lokal im Browser – keine Fremdserver.'}
          </div>
        </div>
      )}

      {analysis && !analyzing && (
        <div className="card stack">
          <div className="row-between-wrap">
            <div className="row-wrap">
              <h2 className="card-title" style={{ margin: 0 }}>
                Ablage-Vorschlag
              </h2>
              <span className="pill success">{analysis.confidence}&nbsp;% sicher</span>
              {sourceLabel && <span className="pill">{sourceLabel}</span>}
            </div>
            <button type="button" className="btn btn-sm" onClick={resetCapture}>
              Abbrechen
            </button>
          </div>

          <div className="card-subtle stack-sm text-sm">
            <div>{analysis.reason}</div>
            {analysis.extractedText && (
              <details>
                <summary className="text-xs text-muted" style={{ cursor: 'pointer' }}>
                  Erkannten Text anzeigen ({analysis.extractedText.length} Zeichen)
                </summary>
                <pre
                  className="mono text-xs text-muted"
                  style={{
                    whiteSpace: 'pre-wrap',
                    maxHeight: 140,
                    overflowY: 'auto',
                    margin: '8px 0 0',
                  }}
                >
                  {analysis.extractedText.slice(0, 1200)}
                </pre>
              </details>
            )}
          </div>

          <div
            className="stack-sm"
            style={{
              border: '2px solid var(--primary)',
              borderRadius: 'var(--radius-md)',
              padding: 14,
              background: '#fbfdfb',
            }}
          >
            <div className="row-between-wrap">
              <span className="text-xs" style={{ fontWeight: 700, color: 'var(--primary)' }}>
                ZIELORDNER IN DOKUMENTE/
              </span>
              <button
                type="button"
                className="btn btn-sage btn-sm nowrap"
                onClick={() => setPickerOpen(true)}
              >
                <FolderOpen size={14} />
                Ordner ändern
              </button>
            </div>
            <div className="mono" style={{ fontWeight: 700, fontSize: 14, overflowWrap: 'anywhere' }}>
              {targetPath}
            </div>

            {analysis.alternatives.length > 0 && (
              <div className="row-wrap" style={{ marginTop: 4 }}>
                <span className="text-xs text-muted">Alternativen:</span>
                {[analysis.suggestedPath, ...analysis.alternatives]
                  .filter((p, i, arr) => p !== targetPath && arr.indexOf(p) === i)
                  .slice(0, 3)
                  .map((alt) => (
                    <button
                      key={alt}
                      type="button"
                      className="chip"
                      style={{ fontSize: 12 }}
                      onClick={() => {
                        setTargetPath(alt);
                        if (alt !== analysis.suggestedPath) setRememberRule(true);
                      }}
                    >
                      {alt.split('/').slice(-2).join(' / ')}
                    </button>
                  ))}
              </div>
            )}
          </div>

          <div>
            <label className="field-label" htmlFor="doc-filename">
              Dateiname in Google Drive
            </label>
            <input
              id="doc-filename"
              type="text"
              className="input mono"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
            />
          </div>

          <div className="grid-2">
            <div>
              <label className="field-label" htmlFor="doc-person">
                Betroffene Person
              </label>
              <select
                id="doc-person"
                className="select"
                value={person}
                onChange={(e) => {
                  const nextP = e.target.value;
                  setPerson(nextP);
                  const found = config.persons.find((p) => p.id === nextP);
                  if (createPkvEntry && found) setTargetPath(found.openPath);
                }}
              >
                <option value="Familie">Familie</option>
                {config.persons.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="doc-date">
                Dokumentdatum
              </label>
              <input
                id="doc-date"
                type="date"
                className="input"
                value={docDate}
                onChange={(e) => setDocDate(e.target.value)}
              />
            </div>
          </div>

          <div className="grid-2">
            <div>
              <label className="field-label" htmlFor="doc-amount">
                Erkannter Betrag (EUR, optional)
              </label>
              <input
                id="doc-amount"
                type="text"
                inputMode="decimal"
                className="input"
                placeholder="z. B. 148,60"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="doc-kfz-shortcut">
                Zusätzlicher KFZ-Shortcut (optional)
              </label>
              <select
                id="doc-kfz-shortcut"
                className="select"
                value={kfzShortcutPath}
                onChange={(e) => setKfzShortcutPath(e.target.value)}
              >
                <option value="">Kein Fahrzeug-Shortcut</option>
                {config.vehicles.map((v) => (
                  <option key={v.path} value={v.path}>
                    Shortcut in {v.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="stack-sm">
            <label className="toggle-row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>Steuer-Verknüpfung (2026)</div>
                <div className="text-xs text-muted">
                  Erstellt einen Drive-Shortcut in <span className="mono">{config.taxFolderPath}</span> (kein Duplikat).
                </div>
              </div>
              <input
                type="checkbox"
                checked={taxShortcut}
                onChange={(e) => setTaxShortcut(e.target.checked)}
              />
            </label>

            <label className="toggle-row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>
                  Im PKV- / Beihilfe-Cockpit als offene Rechnung tracken
                </div>
                <div className="text-xs text-muted">
                  Legt automatisch eine Fall-Karte im Erstattungs-Cockpit an.
                </div>
              </div>
              <input
                type="checkbox"
                checked={createPkvEntry}
                onChange={(e) => setCreatePkvEntry(e.target.checked)}
              />
            </label>

            {(analysis.docKind === 'beihilfe_bescheid' ||
              analysis.docKind === 'pkv_bescheid' ||
              analysis.docKind === 'b80_bescheid') &&
              pkvCases.filter((c) => !c.archived).length > 0 && (
                <div className="card-subtle stack-sm">
                  <label className="field-label" htmlFor="bescheid-link" style={{ marginBottom: 0 }}>
                    Bescheid direkt mit offenem Erstattungsfall verknüpfen
                  </label>
                  <select
                    id="bescheid-link"
                    className="select"
                    value={linkBescheidCaseId}
                    onChange={(e) => setLinkBescheidCaseId(e.target.value)}
                  >
                    <option value="">Nicht verknüpfen (nur im Bescheid-Ordner ablegen)</option>
                    {pkvCases
                      .filter((c) => !c.archived)
                      .map((c) => (
                        <option key={c.caseId} value={c.caseId}>
                          {c.caseId} · {c.person} · {c.provider} ({c.totalAmount.toFixed(2).replace('.', ',')}&nbsp;€)
                        </option>
                      ))}
                  </select>
                </div>
              )}

            {targetPath !== analysis.suggestedPath && (
              <div className="card-subtle stack-sm">
                <label className="row text-sm" style={{ cursor: 'pointer', fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={rememberRule}
                    onChange={(e) => setRememberRule(e.target.checked)}
                  />
                  Als neue Lernregel merken (künftig automatisch vorschlagen)
                </label>
                {rememberRule && (
                  <input
                    type="text"
                    className="input"
                    placeholder="Schlagwort / Absender"
                    value={rulePattern}
                    onChange={(e) => setRulePattern(e.target.value)}
                  />
                )}
              </div>
            )}
          </div>

          <div className="divider" />

          {isConnected ? (
            <div className="action-bar">
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: '1 1 220px' }}
                onClick={() => void handleSaveToDrive()}
              >
                Bestätigen &amp; in Google Drive speichern
              </button>
              <button
                type="button"
                className="btn"
                title="PDF lokal speichern"
                onClick={handleDownloadPdfLocally}
              >
                <Download size={16} />
                PDF lokal
              </button>
            </div>
          ) : (
            <div className="stack-sm">
              <div className="alert warning">
                <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                <div>
                  Dein PDF &amp; der Ablagevorschlag sind fertig! Verbinde dich jetzt mit Google, um direkt in <strong>Dokumente/</strong> zu speichern – oder lade das PDF lokal herunter.
                </div>
              </div>
              <div className="action-bar">
                <GoogleAuthorizeButton onClick={onConnect} label="Mit Google verbinden & speichern" />
                <button type="button" className="btn" onClick={handleDownloadPdfLocally}>
                  <Download size={16} />
                  PDF herunterladen
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <FolderPickerModal
        open={pickerOpen}
        folders={config.folders}
        selectedPath={targetPath}
        onSelect={(p) => {
          setTargetPath(p);
          if (analysis && p !== analysis.suggestedPath) setRememberRule(true);
        }}
        onCreateSubfolder={isConnected ? onCreateSubfolder : undefined}
        onClose={() => setPickerOpen(false)}
      />
    </div>
  );
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    reader.readAsDataURL(file);
  });
}
