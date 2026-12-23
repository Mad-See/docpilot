import { createWorker } from 'tesseract.js';
import type {
  AnalysisResult,
  DocCategoryKind,
  DocPilotConfig,
  LearningRule,
  PersonId,
  ScanPage,
} from '../types';
import { normalizeProfileType } from '../types';

// Proactively clear any legacy optional Gemini API key stored by earlier versions
if (typeof window !== 'undefined') {
  try {
    window.localStorage.removeItem('docpilot_optional_gemini_key');
  } catch {
    // ignore storage errors
  }
}

export async function runOnDeviceOcr(
  pages: ScanPage[],
  onProgress?: (pct: number, statusText: string) => void
): Promise<string> {
  if (pages.length === 0) return '';
  onProgress?.(10, 'Starte lokale Texterkennung (Deutsch)...');

  const tesseractBase = new URL('./tesseract', window.location.href).href.replace(/\/$/, '');

  const worker = await createWorker('deu', 1, {
    workerPath: `${tesseractBase}/worker.min.js`,
    corePath: tesseractBase,
    langPath: tesseractBase,
    workerBlobURL: false,
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.(20 + Math.round(m.progress * 70), 'Lese Text direkt auf deinem Gerät...');
      }
    },
  });

  try {
    const texts: string[] = [];
    const targetPages = pages.slice(0, 2);
    for (let i = 0; i < targetPages.length; i++) {
      onProgress?.(20 + i * 35, `Analysiere Seite ${i + 1} von ${targetPages.length}...`);
      const res = await worker.recognize(targetPages[i].dataUrl);
      if (res.data?.text) texts.push(res.data.text);
    }
    onProgress?.(95, 'Kategorisiere Dokument...');
    return texts.join('\n\n').trim();
  } finally {
    await worker.terminate();
  }
}

export async function extractQuickPdfText(blob: Blob, fallbackHint = ''): Promise<string> {
  try {
    const buf = await blob.arrayBuffer();
    const raw = new TextDecoder('latin1').decode(new Uint8Array(buf));
    const matches = raw.match(/\(([^()\\]{3,120})\)/g) || [];
    const extracted = matches
      .map((m) => m.slice(1, -1))
      .filter((s) => /[a-zA-ZäöüÄÖÜß]{3,}/.test(s))
      .slice(0, 200)
      .join(' ');
    return `${fallbackHint}\n${extracted}`.trim();
  } catch {
    return fallbackHint;
  }
}

function isPdfMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}

function looksLikeUtf8Text(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType.startsWith('text/')) return true;
  if (bytes.length === 0 || bytes.length > 500_000) return false;
  const sampleLen = Math.min(bytes.length, 2048);
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0) return false;
  }
  return true;
}

/**
 * Reliable 100% local text extractor for PDFs, plain-text files (even if named .pdf),
 * and scanned image-only PDFs (falls back to self-hosted Tesseract OCR on page 1).
 */
export async function extractDocumentText(
  blob: Blob,
  fallbackHint = '',
  onProgress?: (pct: number, text: string) => void
): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);

  // Non-PDF files (e.g. text/plain saved as reservation-confirmation.pdf, .txt, .csv, etc.)
  if (!isPdfMagicBytes(bytes)) {
    if (looksLikeUtf8Text(bytes, blob.type || '')) {
      const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes).slice(0, 12_000).trim();
      return `${fallbackHint}\n${decoded}`.trim();
    }
    return fallbackHint;
  }

  // Real PDF (%PDF-): extract via self-hosted pdfjs-dist worker (CSP 'self' compliant)
  try {
    onProgress?.(35, 'Lese PDF-Text lokal...');
    const pdfjs = await import('pdfjs-dist');
    if (typeof window !== 'undefined') {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        './pdfjs/pdf.worker.min.mjs',
        window.location.href
      ).href;
    }

    const loadingTask = pdfjs.getDocument({
      data: bytes,
      useWorkerFetch: false,
      isEvalSupported: false,
    });
    const pdf = await loadingTask.promise;
    const maxPages = Math.min(pdf.numPages, 4);
    const chunks: string[] = [];

    for (let p = 1; p <= maxPages; p++) {
      onProgress?.(35 + Math.round((p / maxPages) * 35), `Lese PDF-Seite ${p} von ${maxPages}...`);
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const pageText = tc.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (pageText) chunks.push(pageText);
    }

    const combined = chunks.join('\n\n').trim();
    const alphaCount = (combined.match(/[a-zA-ZäöüÄÖÜß]/g) || []).length;

    // Image-only scanned PDF fallback: render page 1 onto canvas and run local Tesseract OCR
    if (alphaCount < 25 && typeof document !== 'undefined' && pdf.numPages >= 1) {
      onProgress?.(55, 'Scan-PDF erkannt – starte lokale Texterkennung (OCR)...');
      const firstPage = await pdf.getPage(1);
      const viewport = firstPage.getViewport({ scale: 2.0 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await firstPage.render({ canvasContext: ctx, viewport }).promise;
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        const ocrText = await runOnDeviceOcr(
          [{ id: 'pdf_p1', dataUrl, rotation: 0, filter: 'original', label: 'Seite 1' }],
          onProgress
        );
        await pdf.destroy();
        return `${fallbackHint}\n${ocrText}`.trim();
      }
    }

    await pdf.destroy();
    return `${fallbackHint}\n${combined}`.trim();
  } catch {
    return extractQuickPdfText(blob, fallbackHint);
  }
}

function detectDate(text: string): string {
  const today = new Date().toISOString().slice(0, 10);
  const iso = text.match(/\b(202[0-9])[-./](0[1-9]|1[0-2])[-./](0[1-9]|[12]\d|3[01])\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const de = text.match(/\b(0?[1-9]|[12]\d|3[01])\.(0?[1-9]|1[0-2])\.(202[0-9])\b/);
  if (de) return `${de[3]}-${de[2].padStart(2, '0')}-${de[1].padStart(2, '0')}`;
  return today;
}

function detectDueDate(text: string, invoiceDate: string): string | undefined {
  const m = text.match(
    /(?:zahlbar bis|fällig am|frist|bis zum)\s*[:.]?\s*(0?[1-9]|[12]\d|3[01])\.(0?[1-9]|1[0-2])\.(202[0-9])/i
  );
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(invoiceDate);
  if (!Number.isNaN(d.getTime())) {
    d.setDate(d.getDate() + 21);
    return d.toISOString().slice(0, 10);
  }
  return undefined;
}

function detectAmount(text: string): number | undefined {
  const candidates: number[] = [];
  const patterns = [
    /(?:gesamtbetrag|rechnungsbetrag|zu zahlen|endbetrag|summe|erstattung|auszahlungsbetrag|betrag)[^\d]{0,20}(\d{1,5}[.,]\d{2})/gi,
    /(\d{1,5},\d{2})\s*(?:€|eur)/gi,
  ];
  for (const re of patterns) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const val = Number(match[1].replace(',', '.'));
      if (val > 0 && val < 50000) candidates.push(val);
    }
  }
  if (candidates.length === 0) return undefined;
  return Math.max(...candidates);
}

function detectPerson(text: string, config: DocPilotConfig): PersonId {
  const low = text.toLowerCase();
  const ordered = [
    ...config.persons.filter((p) => normalizeProfileType(p.profileType) === 'kind_80_20_b80'),
    ...config.persons.filter((p) => normalizeProfileType(p.profileType) !== 'kind_80_20_b80'),
  ];
  for (const p of ordered) {
    for (const alias of [p.id, ...p.aliases]) {
      if (alias && new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(low)) {
        return p.id;
      }
    }
  }
  return 'Familie';
}

function sanitizeSlug(str: string): string {
  return str
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/Ä/g, 'Ae')
    .replace(/Ö/g, 'Oe')
    .replace(/Ü/g, 'Ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-zA-Z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 36);
}

function detectSender(text: string, filenameHint: string, config: DocPilotConfig): string {
  for (const hint of config.senderHints) {
    try {
      if (new RegExp(hint.pattern, 'i').test(text)) return hint.label;
    } catch {
      // ignore invalid regex
    }
  }
  const docMatch = text.match(/dr\.?\s+[A-ZÄÖÜ][a-zäöüß]+/i);
  if (docMatch) return sanitizeSlug(docMatch[0]);

  const cleanHint = filenameHint.replace(/\.[^.]+$/, '');
  return sanitizeSlug(cleanHint || 'Dokument') || 'Dokument';
}

export function classifyDocumentLocally(params: {
  text: string;
  filenameHint: string;
  config: DocPilotConfig;
  rules: LearningRule[];
  caseNumberHint?: number;
  preserveExtension?: string;
}): AnalysisResult {
  const { config } = params;
  const activeFolders = config.folders.filter((f) => !f.isArchive);
  const combined = `${params.filenameHint}\n${params.text}`;
  const low = combined.toLowerCase();

  const ext = params.preserveExtension !== undefined ? params.preserveExtension : '.pdf';
  const date = detectDate(combined);
  const amount = detectAmount(combined);
  const person = detectPerson(combined, config);
  const sender = detectSender(combined, params.filenameHint, config);
  const dueDate = detectDueDate(combined, date);

  // 1. User's learned rules first
  for (const rule of params.rules) {
    if (rule.pattern && low.includes(rule.pattern.toLowerCase())) {
      const slugTopic = sanitizeSlug(params.filenameHint.replace(/\.[^.]+$/, '') || 'Dokument');
      return {
        extractedText: params.text,
        sender,
        date,
        dueDate,
        amount,
        person,
        docKind: rule.docKind || 'allgemein',
        suggestedPath: rule.targetPath,
        alternatives: ['00_Posteingang', config.taxFolderPath].filter((p) => p !== rule.targetPath),
        confidence: 98,
        reason: `Gelernte Ablageregel erkannt („${rule.pattern}“).`,
        suggestedFilename: `${date}_${sender}_${slugTopic}${ext}`,
        taxShortcut: Boolean(rule.taxShortcut),
        kfzShortcutPath: rule.kfzVehiclePath,
        matchedRuleId: rule.id,
      };
    }
  }

  // 2. Specialized PKV / Beihilfe / B80 / KFZ detection (generic, zero insurer names hardcoded)
  const isB80 = /\b(b80|beihilfeerg[äa]nzung|erg[äa]nzungstarif)\b/i.test(combined);
  const isBeihilfeBescheid =
    /(beihilfebescheid|lbv|landesamt f[üu]r besoldung|beihilfef[äa]hig|festsetzungsbescheid)/i.test(combined);
  const isPkvBescheid =
    /(erstattungsbescheid|leistungsabrechnung|kostenerstattung|abrechnungsbescheid)/i.test(combined) &&
    /(pkv|krankenversicherung|erstattung)/i.test(combined);
  const isArztRechnung =
    /(go[äa]|goz|pvs|privat[äa]rztlich|liquidation|arztrechnung|osteopathie|kinderarzt|zahnarzt|facharzt|praxis|behandlungsdatum|rezept)/i.test(
      combined
    ) &&
    !isBeihilfeBescheid &&
    !isPkvBescheid;
  const isKfzVersicherung =
    /(kfz-?versicherung|kraftfahrtversicherung|schadenfreiheitsklasse|vollkasko|teilkasko|evb)/i.test(combined);
  const isTravelBooking =
    /(flug|flight|boarding|bordkarte|flughafen|airline|hotel|airbnb|ferienwohnung|mietwagen|reisebest[äa]tigung|urlaub|check-?in)/i.test(
      combined
    );
  const hasFlightOrHotel =
    /(flug|flight|boarding|bordkarte|flughafen|airline|hotel|airbnb|ferienwohnung|mietwagen|reisebest[äa]tigung)/i.test(
      combined
    );
  const isLeisureBooking =
    /(therme|mineralbad|wellness|massage|sauna|\bspa\b|konzert|eintritt|museum|kino|restaurant|tischreservierung|ausflug|gutschein|ticket|dauerkarte|veranstaltung|event)/i.test(
      combined
    );
  const isGenericReservation =
    /(reservation|reservierung|buchungsbest[äa]tigung|booking confirmation|terminbest[äa]tigung)/i.test(combined);

  let docKind: DocCategoryKind = 'allgemein';
  let suggestedPath = '00_Posteingang';
  let confidence = 68;
  let reason = 'Allgemeines Dokument erkannt – bitte Zielordner kurz prüfen.';
  let taxShortcut = false;
  let kfzShortcutPath: string | undefined;
  let alternatives: string[] = [];

  if (isB80) {
    docKind = 'b80_bescheid';
    suggestedPath = config.bescheidPaths.b80;
    confidence = 96;
    reason = 'Erkannt: B80-Zusatzversicherungs-Bescheid (Beihilfeergänzung).';
    alternatives = [config.bescheidPaths.pkv, '00_Posteingang'];
  } else if (isBeihilfeBescheid) {
    docKind = 'beihilfe_bescheid';
    suggestedPath = config.bescheidPaths.beihilfe;
    confidence = 96;
    reason = 'Erkannt: Beihilfebescheid (80 %). Kann direkt mit offenen Fällen verknüpft werden.';
    alternatives = config.persons
      .filter((p) => normalizeProfileType(p.profileType) === 'kind_80_20_b80')
      .map((p) => p.openPath)
      .slice(0, 2);
  } else if (isPkvBescheid) {
    docKind = 'pkv_bescheid';
    suggestedPath = config.bescheidPaths.pkv;
    confidence = 95;
    reason = 'Erkannt: PKV-Erstattungsbescheid. Kann direkt mit offenen Fällen verknüpft werden.';
    alternatives = [config.bescheidPaths.b80, '00_Posteingang'];
  } else if (isArztRechnung) {
    docKind = 'arzt_rechnung';
    const matchedPerson =
      config.persons.find((p) => p.id === person) ||
      config.persons.find((p) => normalizeProfileType(p.profileType) === 'kind_80_20_b80') ||
      config.persons[0];
    const matchedType = normalizeProfileType(matchedPerson?.profileType);
    suggestedPath = matchedPerson?.openPath || '00_Posteingang';
    confidence = 93;
    const modeLabel =
      matchedType === 'kind_80_20_b80'
        ? '80\u00A0% Beihilfe + 20\u00A0% PKV + B80'
        : matchedType === 'pkv_100'
          ? '100\u00A0% PKV'
          : 'Eigene Einreichung';
    reason = `Erkannt: Arztrechnung für ${matchedPerson?.label || person} (${modeLabel}) – wird als offener Fall angelegt.`;
    alternatives = config.persons
      .map((p) => p.openPath)
      .filter((p) => p !== suggestedPath)
      .slice(0, 2);
  } else if (isKfzVersicherung) {
    docKind = 'kfz_versicherung';
    suggestedPath = config.kfzVersicherungPath;
    confidence = 95;
    const matchedVeh = config.vehicles.find((v) => {
      try {
        return new RegExp(v.pattern, 'i').test(combined);
      } catch {
        return false;
      }
    });
    kfzShortcutPath = matchedVeh?.path || config.vehicles[0]?.path;
    taxShortcut = /beitragsrechnung|versicherungsschein|haftpflicht/i.test(combined);
    reason = `Erkannt: KFZ-Versicherungsdokument. Original zentral${
      kfzShortcutPath ? ` + automatischer Shortcut unter ${kfzShortcutPath}` : ''
    }.`;
    alternatives = [kfzShortcutPath || '00_Posteingang', config.taxFolderPath];
  } else {
    const scored = activeFolders
      .map((folder) => {
        let score = 0;
        const hits: string[] = [];
        for (const kw of folder.keywords) {
          if (low.includes(kw.toLowerCase())) {
            score += kw.length > 6 ? 3 : 2;
            hits.push(kw);
          }
        }
        const leafName = (folder.path.split('/').pop() || '').toLowerCase();
        const folderHaystack = `${leafName} ${folder.keywords.join(' ')}`.toLowerCase();
        if (isTravelBooking && (!isLeisureBooking || hasFlightOrHotel)) {
          if (/(reisen|flug|hotel)/.test(folderHaystack)) {
            score += 4;
            hits.push('Reisebuchung');
          }
        }
        if (isLeisureBooking) {
          if (/(freizeit|events|buchungen|tickets|gutscheine)/.test(folderHaystack)) {
            score += 4;
            hits.push('Freizeit/Buchung');
          }
        } else if (isGenericReservation && !isTravelBooking) {
          if (/(freizeit|events|buchungen|tickets|gutscheine)/.test(folderHaystack)) {
            score += 3;
            hits.push('Reservierung/Bestätigung');
          }
        }
        if (folder.person && folder.person === person) score += 2;
        return { folder, score, hits };
      })
      .sort((a, b) => b.score - a.score);

    const best = scored[0];
    if (best && best.score >= 2) {
      suggestedPath = best.folder.path;
      confidence = Math.min(95, 72 + best.score * 4);
      reason = `Schlagwörter erkannt (${Array.from(new Set(best.hits)).slice(0, 3).join(', ')}) → ${best.folder.description}.`;
      alternatives = scored
        .slice(1, 3)
        .filter((s) => s.score > 0)
        .map((s) => s.folder.path);
      if (alternatives.length < 2) alternatives.push('00_Posteingang');
    } else {
      alternatives = activeFolders.slice(0, 2).map((f) => f.path);
    }

    if (
      suggestedPath !== config.taxFolderPath &&
      /(steuerlich|§\s*10|§\s*35a|handwerker|spendenquittung|zuwendungsbestätigung|steuerreport|beitragsbescheinigung|nebenkostenabrechnung|hausgeldabrechnung|kita-?gebühr)/i.test(
        combined
      )
    ) {
      taxShortcut = true;
      docKind = 'steuer_beleg';
    }
  }

  const year2 = date.slice(2, 4) || '26';
  const caseIdPart =
    docKind === 'arzt_rechnung' && params.caseNumberHint
      ? `_G${year2}-${String(params.caseNumberHint).padStart(3, '0')}`
      : '';
  const amtPart = amount ? `_${amount.toFixed(2).replace('.', '-')}EUR` : '';
  const personPart = person !== 'Familie' ? `_${sanitizeSlug(person)}` : '';
  const docLabel =
    docKind === 'arzt_rechnung'
      ? 'Arztrechnung'
      : docKind === 'beihilfe_bescheid'
        ? 'Beihilfebescheid'
        : docKind === 'pkv_bescheid'
          ? 'PKV-Bescheid'
          : docKind === 'b80_bescheid'
            ? 'B80-Bescheid'
            : docKind === 'kfz_versicherung'
              ? 'KFZ-Versicherung'
              : sanitizeSlug(params.filenameHint.replace(/\.[^.]+$/, '') || 'Dokument');

  const suggestedFilename = `${date}${caseIdPart}_${sender}_${docLabel}${amtPart}${personPart}${ext}`.replace(
    /_+/g,
    '_'
  );

  return {
    extractedText: params.text,
    sender,
    date,
    dueDate,
    amount,
    person,
    docKind,
    suggestedPath,
    alternatives: Array.from(new Set(alternatives)).slice(0, 3),
    confidence,
    reason,
    suggestedFilename,
    taxShortcut,
    kfzShortcutPath,
    reimbursedAmount:
      docKind === 'beihilfe_bescheid' || docKind === 'pkv_bescheid' || docKind === 'b80_bescheid'
        ? amount
        : undefined,
  };
}
