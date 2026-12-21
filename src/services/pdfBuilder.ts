import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { ScanPage } from '../types';

/**
 * Renders a scanned photo with rotation and document enhancement filter onto a compressed JPEG data URL.
 */
export async function renderEnhancedPageToJpeg(page: ScanPage, maxDim = 1800): Promise<Uint8Array> {
  const img = await loadImage(page.dataUrl);
  const rotated = page.rotation % 180 !== 0;
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const drawW = Math.round(srcW * scale);
  const drawH = Math.round(srcH * scale);

  const canvas = document.createElement('canvas');
  canvas.width = rotated ? drawH : drawW;
  canvas.height = rotated ? drawW : drawH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas-Kontext nicht verfügbar.');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((page.rotation * Math.PI) / 180);
  if (page.filter === 'document') {
    ctx.filter = 'contrast(1.22) brightness(1.06) saturate(0.85)';
  } else if (page.filter === 'bw') {
    ctx.filter = 'grayscale(1) contrast(1.45) brightness(1.1)';
  }
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('JPEG-Export fehlgeschlagen.'))),
      'image/jpeg',
      0.84
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Combines 1..N scanned pages into a single A4-proportional multi-page PDF.
 */
export async function buildMultiPagePdf(pages: ScanPage[]): Promise<Blob> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setCreator('DocPilot');
  pdfDoc.setProducer('DocPilot On-Device Scanner');

  for (const page of pages) {
    const jpegBytes = await renderEnhancedPageToJpeg(page);
    const embedded = await pdfDoc.embedJpg(jpegBytes);
    const { width, height } = embedded.scale(1);

    // Fit nicely on A4 width (595 pt) preserving aspect ratio
    const targetW = 595;
    const targetH = Math.round((height / width) * targetW);
    const pdfPage = pdfDoc.addPage([targetW, targetH]);
    pdfPage.drawImage(embedded, { x: 0, y: 0, width: targetW, height: targetH });
  }

  const pdfBytes = await pdfDoc.save();
  return new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
}

/**
 * Renders a plain email (from Gmail or .eml file) cleanly into a searchable PDF.
 */
export async function buildEmailTextPdf(params: {
  subject: string;
  from: string;
  date: string;
  body: string;
}): Promise<Blob> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageW = 595;
  const pageH = 842;
  const margin = 48;
  const maxWidth = pageW - margin * 2;
  const lineHeight = 14;

  const sanitize = (text: string) =>
    text
      .replace(/[\r\t]/g, ' ')
      .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');

  const wrapLines = (text: string, fontSize: number, f = font): string[] => {
    const result: string[] = [];
    for (const para of sanitize(text).split('\n')) {
      const words = para.split(/\s+/);
      let line = '';
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (f.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
          line = candidate;
        } else {
          if (line) result.push(line);
          line = word;
        }
      }
      result.push(line);
    }
    return result;
  };

  let page = pdfDoc.addPage([pageW, pageH]);
  let y = pageH - margin;

  page.drawText(sanitize(params.subject || 'E-Mail Dokument'), {
    x: margin,
    y,
    size: 14,
    font: fontBold,
    color: rgb(0.08, 0.37, 0.29),
  });
  y -= 22;

  for (const meta of [`Von: ${params.from}`, `Datum: ${params.date}`]) {
    page.drawText(sanitize(meta), { x: margin, y, size: 9.5, font, color: rgb(0.35, 0.35, 0.35) });
    y -= 14;
  }

  y -= 8;
  page.drawLine({
    start: { x: margin, y },
    end: { x: pageW - margin, y },
    thickness: 0.75,
    color: rgb(0.82, 0.82, 0.8),
  });
  y -= 18;

  const bodyLines = wrapLines(params.body || '(Kein Nachrichtentext)', 10, font);
  for (const line of bodyLines) {
    if (y < margin + 20) {
      page = pdfDoc.addPage([pageW, pageH]);
      y = pageH - margin;
    }
    if (line) {
      page.drawText(line, { x: margin, y, size: 10, font, color: rgb(0.1, 0.1, 0.1) });
    }
    y -= lineHeight;
  }

  const bytes = await pdfDoc.save();
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
}

/**
 * Merges multiple PDF blobs (e.g. Original Invoice + Beihilfebescheid for B80 submission!).
 */
export async function mergePdfs(blobs: Blob[]): Promise<Blob> {
  const merged = await PDFDocument.create();
  merged.setCreator('DocPilot B80-Paket');

  for (const blob of blobs) {
    const arr = await blob.arrayBuffer();
    const src = await PDFDocument.load(arr);
    const copied = await merged.copyPages(src, src.getPageIndices());
    for (const p of copied) merged.addPage(p);
  }

  const bytes = await merged.save();
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Bild konnte nicht geladen werden.'));
    img.src = src;
  });
}
