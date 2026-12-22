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
  Inbox,
  Mail,
  RefreshCw,
  RotateCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  classifyDocumentLocally,
  extractDocumentText,
  runOnDeviceOcr,
} from '../services/documentAnalyzer';
import {
  checkDuplicateInFolder,
  createDriveShortcut,
  moveAndRenameFileInDrive,
  trashDriveFile,
  uploadPdfToFolder,
} from '../services/driveService';
import { parseEmlFile } from '../services/gmailService';
import { buildEmailTextPdf, buildMultiPagePdf } from '../services/pdfBuilder';
import type {
  AnalysisResult,
  ConfirmActionState,
  DocPilotConfig,
  DriveInboxItem,
  IncomingDocument,
  IncomingImageBatch,
  LearningRule,
  PersonId,
  PkvCase,
  ScanPage,
} from '../types';
import { normalizeProfileType } from '../types';
import { FolderPickerModal } from './FolderPickerModal';
import { GoogleAuthorizeButton } from './GoogleAuthorizeButton';

interface SourceDriveMeta {
  fileId: string;
  folderId: string;
  mimeType: string;
  isConvertedFromImage: boolean;
}

interface Props {
  isConnected: boolean;
  onConnect: () => void;
  config: DocPilotConfig;
  rules: LearningRule[];
  pkvCases: PkvCase[];
  incomingDoc: IncomingDocument | null;
  onClearIncomingDoc: () => void;
  incomingImages: IncomingImageBatch | null;
  onClearIncomingImages: () => void;
  posteingangItems: DriveInboxItem[];
  posteingangBusyId: string | null;
  loadingPosteingang: boolean;
  onOpenDriveInboxItem: (item: DriveInboxItem) => Promise<void>;
  onRefreshPosteingang: () => Promise<void>;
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

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '–';
  if (bytes < 1024) return `${bytes}\u00A0B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}\u00A0KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')}\u00A0MB`;
}

function getExtensionToPreserve(name: string, mimeType: string): string {
  if (mimeType.startsWith('application/vnd.google-apps.')) return '';
  const m = name.match(/(\.[a-zA-Z0-9]{2,5})$/);
  if (!m) return '.pdf';
  const ext = m[1].toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg' || ext === '.png' || ext === '.heic' || ext === '.webp' || ext === '.eml') {
    return '.pdf';
  }
  return ext;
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
  posteingangItems,
  posteingangBusyId,
  loadingPosteingang,
  onOpenDriveInboxItem,
  onRefreshPosteingang,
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
  const [sourceDriveMeta, setSourceDriveMeta] = useState<SourceDriveMeta | null>(null);
  const [trashOriginalAfterConvert, setTrashOriginalAfterConvert] = useState(true);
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
    movedFromInbox?: boolean;
  } | null>(null);

  useEffect(() => {
    if (!incomingDoc) return;
    void (async () => {
      setErrorMsg(null);
      setSavedBanner(null);
      setPages([]);
      setReadyPdfBlob(incomingDoc.blob);
      setSourceLabel(incomingDoc.sourceLabel);

      const driveMeta: SourceDriveMeta | null =
        incomingDoc.sourceDriveFileId && incomingDoc.sourceDriveFolderId
          ? {
              fileId: incomingDoc.sourceDriveFileId,
              folderId: incomingDoc.sourceDriveFolderId,
              mimeType: incomingDoc.sourceMimeType || incomingDoc.blob?.type || 'application/pdf',
              isConvertedFromImage: false,
            }
          : null;
      setSourceDriveMeta(driveMeta);

      const preserveExt = driveMeta
        ? getExtensionToPreserve(incomingDoc.filename, driveMeta.mimeType)
        : getExtensionToPreserve(incomingDoc.filename, incomingDoc.blob?.type || 'application/pdf');

      if (incomingDoc.blob) {
        await runAnalysisForBlob(incomingDoc.blob, incomingDoc.filename, incomingDoc.textHint || '', preserveExt);
      } else {
        // Native Google Doc/Sheet/etc. (text already exported or name-based)
        setAnalyzing(true);
        setOcrProgress({ pct: 80, text: 'Bestimme passenden Ordner & Dateinamen...' });
        try {
          const res = classifyDocumentLocally({
            text: incomingDoc.textHint || incomingDoc.filename,
            filenameHint: incomingDoc.filename,
            config,
            rules,
            caseNumberHint: nextCaseNumber(pkvCases),
            preserveExtension: preserveExt,
          });
          applyAnalysisToForm(res);
        } catch (e) {
          setErrorMsg(e instanceof Error ? e.message : 'Analyse fehlgeschlagen.');
        } finally {
          setAnalyzing(false);
          setOcrProgress({ pct: 0, text: '' });
        }
      }
      onClearIncomingDoc();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingDoc]);

  // Route Android-shared or Drive-inbox images through pages -> buildMultiPagePdf() to strip EXIF & emit real PDF
  useEffect(() => {
    if (!incomingImages || incomingImages.pages.length === 0) return;
    setErrorMsg(null);
    setSavedBanner(null);
    setReadyPdfBlob(null);
    setAnalysis(null);
    setPages(incomingImages.pages);
    setSourceLabel(incomingImages.sourceLabel);
    if (incomingImages.sourceDriveFileId && incomingImages.sourceDriveFolderId) {
      setSourceDriveMeta({
        fileId: incomingImages.sourceDriveFileId,
        folderId: incomingImages.sourceDriveFolderId,
        mimeType: 'image/*',
        isConvertedFromImage: true,
      });
      setTrashOriginalAfterConvert(true);
    } else {
      setSourceDriveMeta(null);
    }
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
    setSourceDriveMeta(null);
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
    setSourceDriveMeta(null);

    const first = fileList[0];
    const lowerName = first.name.toLowerCase();
    if (first.type.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|heic)$/i.test(lowerName)) {
      await handleAddImageFiles(fileList, false);
      return;
    }

    if (lowerName.endsWith('.eml') || first.type === 'message/rfc822') {
      setAnalyzing(true);
      setOcrProgress({ pct: 35, text: 'Lese E-Mail (.eml) und erstelle PDF...' });
      try {
        const parsed = await parseEmlFile(first);
        const pdfBlob = await buildEmailTextPdf(parsed);
        setPages([]);
        setReadyPdfBlob(pdfBlob);
        setSourceLabel('E-Mail (.eml → PDF)');
        const textHint = `${parsed.from}\n${parsed.subject}\n${parsed.date}\n${parsed.body}`;
        await runAnalysisForBlob(pdfBlob, `${parsed.subject}.pdf`, textHint, '.pdf');
      } catch (e) {
        setErrorMsg(e instanceof Error ? e.message : 'E-Mail konnte nicht verarbeitet werden.');
      } finally {
        setAnalyzing(false);
      }
      return;
    }

    setPages([]);
    setReadyPdfBlob(first);
    const isPdf = lowerName.endsWith('.pdf') || first.type === 'application/pdf';
    setSourceLabel(
      `${isPdf ? 'PDF-Datei' : 'Datei'} (${formatBytes(first.size)})`
    );
    const preserveExt = getExtensionToPreserve(first.name, first.type || '');
    await runAnalysisForBlob(first, first.name, first.name, preserveExt);
  };

  const runAnalysisForBlob = async (
    blob: Blob,
    fname: string,
    textHint: string,
    preserveExtension = '.pdf'
  ) => {
    setAnalyzing(true);
    setOcrProgress({ pct: 25, text: 'Extrahiere Dokumenttext lokal...' });
    try {
      const text = await extractDocumentText(blob, textHint, (pct, msg) =>
        setOcrProgress({ pct, text: msg })
      );
      setOcrProgress({ pct: 90, text: 'Bestimme passenden Ordner & Dateinamen...' });
      const res = classifyDocumentLocally({
        text,
        filenameHint: fname,
        config,
        rules,
        caseNumberHint: nextCaseNumber(pkvCases),
        preserveExtension,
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
        preserveExtension: '.pdf',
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
    if ((!readyPdfBlob && !sourceDriveMeta) || !analysis) return;
    setErrorMsg(null);

    const folderEntry = config.folders.find((f) => f.path === targetPath);
    if (!folderEntry || !folderEntry.id) {
      setErrorMsg(
        'Zielordner-ID nicht gefunden. Bitte verbinde Google Drive erneut, damit docpilot_config.json geladen wird.'
      );
      return;
    }

    const isNativeGoogleFile = Boolean(
      sourceDriveMeta &&
        !sourceDriveMeta.isConvertedFromImage &&
        sourceDriveMeta.mimeType.startsWith('application/vnd.google-apps.')
    );
    const trimmedName = filename.trim();
    const hasExtension = /\.[a-zA-Z0-9]{2,5}$/.test(trimmedName);
    const finalName = isNativeGoogleFile
      ? trimmedName
      : hasExtension
        ? trimmedName
        : `${trimmedName}.pdf`;

    const isMoveFromInbox = Boolean(sourceDriveMeta && !sourceDriveMeta.isConvertedFromImage);
    const isConvertFromInbox = Boolean(sourceDriveMeta && sourceDriveMeta.isConvertedFromImage);

    const details: string[] = [];
    let itemCount = 1;

    try {
      if (!isMoveFromInbox || sourceDriveMeta?.folderId !== folderEntry.id) {
        const dups = await checkDuplicateInFolder(finalName, folderEntry.id);
        if (dups.length > 0) {
          details.push(`Achtung: Eine Datei namens „${finalName}“ existiert bereits in diesem Ordner!`);
        }
      }
    } catch {
      // handled in confirm
    }

    if (isMoveFromInbox) {
      details.push('Die bestehende Datei wird ohne Duplikat aus 00_Posteingang verschoben & umbenannt.');
    } else if (isConvertFromInbox && trashOriginalAfterConvert) {
      details.push('Das konvertierte Original-Bild in 00_Posteingang wird anschließend in den Papierkorb verschoben.');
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
      title: isMoveFromInbox ? 'Aus 00_Posteingang einsortieren' : 'In Google Drive speichern',
      actionLabel: isMoveFromInbox
        ? 'Aus 00_Posteingang verschieben & umbenennen'
        : 'PDF hochladen & Verknüpfungen anlegen',
      targetDescription: `Dokumente/${targetPath}/${finalName}`,
      itemCount,
      details,
      onConfirm: async () => {
        let resultFile: { id: string; name: string; webViewLink?: string };

        if (isMoveFromInbox && sourceDriveMeta) {
          resultFile = await moveAndRenameFileInDrive(
            sourceDriveMeta.fileId,
            finalName,
            sourceDriveMeta.folderId,
            folderEntry.id
          );
        } else {
          if (!readyPdfBlob) {
            throw new Error('Keine Datei zum Hochladen vorhanden.');
          }
          resultFile = await uploadPdfToFolder(readyPdfBlob, finalName, folderEntry.id);
          if (isConvertFromInbox && sourceDriveMeta && trashOriginalAfterConvert) {
            await trashDriveFile(sourceDriveMeta.fileId);
          }
        }

        const createdShortcuts: string[] = [];

        if (taxShortcut && targetPath !== config.taxFolderPath) {
          const taxFolder = config.folders.find((f) => f.path === config.taxFolderPath);
          if (taxFolder?.id) {
            await createDriveShortcut(resultFile.id, finalName, taxFolder.id);
            createdShortcuts.push(config.taxFolderPath);
          }
        }
        if (kfzShortcutPath && kfzShortcutPath !== targetPath) {
          const kfzFolder = config.folders.find((f) => f.path === kfzShortcutPath);
          if (kfzFolder?.id) {
            await createDriveShortcut(resultFile.id, finalName, kfzFolder.id);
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
            invoiceDriveFileId: resultFile.id,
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
              updated.beihilfeDocId = resultFile.id;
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
              updated.pkvDocId = resultFile.id;
              updated.pkvDocName = finalName;
              updated.pkvStatus = 'erstattet';
            } else if (analysis.docKind === 'b80_bescheid') {
              updated.b80Amount = amt;
              updated.b80ReimbursedDate = docDate;
              updated.b80DocId = resultFile.id;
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

        if (sourceDriveMeta) {
          await onRefreshPosteingang();
        }

        setSavedBanner({
          filename: finalName,
          path: targetPath,
          webViewLink: resultFile.webViewLink,
          shortcuts: createdShortcuts,
          movedFromInbox: isMoveFromInbox,
        });
        setPages([]);
        setReadyPdfBlob(null);
        setSourceDriveMeta(null);
        setAnalysis(null);
      },
    });
  };

  const resetCapture = () => {
    setPages([]);
    setReadyPdfBlob(null);
    setSourceDriveMeta(null);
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
            Briefe (1–N Seiten), Screenshots, PDFs, E-Mails oder Dateien aus <span className="mono">00_Posteingang</span> ablegen.
          </p>
        </div>
        {inboxCount > 0 && (
          <button type="button" className="btn btn-sage btn-sm" onClick={onOpenInbox}>
            <Inbox size={15} />
            {inboxCount} offen im Posteingang
          </button>
        )}
      </div>

      {/* Hidden inputs: NO restrictive `accept` on fileInputRef so iOS/Android/Drive NEVER grey out PDFs! */}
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
            <strong>
              {savedBanner.movedFromInbox
                ? 'Aus 00_Posteingang verschoben & einsortiert!'
                : 'Erfolgreich in Google Drive gespeichert!'}
            </strong>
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

      {/* Quick Banner for Google Drive 00_Posteingang items */}
      {pages.length === 0 && !analysis && !analyzing && isConnected && posteingangItems.length > 0 && (
        <div
          className="card stack-sm"
          style={{ background: 'var(--bg-sage)', borderColor: '#c5dfd6' }}
        >
          <div className="row-between-wrap">
            <div className="row" style={{ gap: 8 }}>
              <Inbox size={18} color="#155E4B" style={{ flexShrink: 0 }} />
              <strong style={{ color: 'var(--primary)' }}>
                00_Posteingang ({posteingangItems.length} offene{' '}
                {posteingangItems.length === 1 ? 'Datei' : 'Dateien'})
              </strong>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              disabled={loadingPosteingang}
              onClick={() => void onRefreshPosteingang()}
            >
              <RefreshCw size={14} />
              {loadingPosteingang ? '...' : 'Neu laden'}
            </button>
          </div>

          <div className="stack-sm">
            {posteingangItems.slice(0, 3).map((item) => (
              <div key={item.id} className="card-subtle responsive-card-row" style={{ background: 'var(--bg-card)' }}>
                <div className="grow-text">
                  <div className="mono text-sm" style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                    {item.name}
                  </div>
                  <div className="text-xs text-muted">
                    {item.modifiedTime ? item.modifiedTime.slice(0, 10) : '–'} · {formatBytes(item.sizeBytes)}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm mobile-full-btn nowrap"
                  disabled={posteingangBusyId === item.id}
                  onClick={() => void onOpenDriveInboxItem(item)}
                >
                  {posteingangBusyId === item.id ? 'Lädt...' : 'Analysieren →'}
                </button>
              </div>
            ))}
          </div>

          {posteingangItems.length > 3 && (
            <div>
              <button type="button" className="btn btn-sm" onClick={onOpenInbox}>
                Alle {posteingangItems.length} Dateien im Posteingang anzeigen
              </button>
            </div>
          )}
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
              <div style={{ fontWeight: 700, fontSize: 15 }}>PDF, Datei oder E-Mail</div>
              <div className="text-xs text-muted" style={{ marginTop: 2 }}>
                Alle Dateien (.pdf, .eml, Downloads, Drive)
              </div>
            </div>
          </button>

          <button type="button" className="action-tile" onClick={onOpenInbox}>
            <div className="action-tile-icon">
              <Inbox size={22} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Posteingang</div>
              <div className="text-xs text-muted" style={{ marginTop: 2 }}>
                00_Posteingang, .eml &amp; optionales Gmail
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
              {sourceDriveMeta && !sourceDriveMeta.isConvertedFromImage && (
                <span className="pill primary">Aus 00_Posteingang (wird verschoben)</span>
              )}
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
            {sourceDriveMeta?.isConvertedFromImage && (
              <label className="toggle-row">
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>
                    Original-Bild in 00_Posteingang in den Papierkorb verschieben
                  </div>
                  <div className="text-xs text-muted">
                    Verhindert Duplikate, nachdem die bereinigte PDF erstellt wurde.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={trashOriginalAfterConvert}
                  onChange={(e) => setTrashOriginalAfterConvert(e.target.checked)}
                />
              </label>
            )}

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
                {sourceDriveMeta && !sourceDriveMeta.isConvertedFromImage
                  ? 'Bestätigen & einsortieren (verschieben)'
                  : 'Bestätigen & in Google Drive speichern'}
              </button>
              {readyPdfBlob && (
                <button
                  type="button"
                  className="btn"
                  title="PDF lokal speichern"
                  onClick={handleDownloadPdfLocally}
                >
                  <Download size={16} />
                  PDF lokal
                </button>
              )}
            </div>
          ) : (
            <div className="stack-sm">
              <div className="alert warning">
                <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                <div>
                  Dein Dokument &amp; der Ablagevorschlag sind fertig! Verbinde dich jetzt mit Google, um direkt in <strong>Dokumente/</strong> zu speichern – oder lade die Datei lokal herunter.
                </div>
              </div>
              <div className="action-bar">
                <GoogleAuthorizeButton onClick={onConnect} label="Mit Google verbinden & speichern" />
                {readyPdfBlob && (
                  <button type="button" className="btn" onClick={handleDownloadPdfLocally}>
                    <Download size={16} />
                    PDF herunterladen
                  </button>
                )}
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
