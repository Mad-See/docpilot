import type { InboxMailItem } from '../types';
import { fetchWorkspaceApi } from './googleAuth';

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';

interface GmailMessagePart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { attachmentId?: string; size?: number; data?: string };
  parts?: GmailMessagePart[];
}

interface GmailMessage {
  id: string;
  snippet?: string;
  labelIds?: string[];
  internalDate?: string;
  payload?: GmailMessagePart;
}

const NEWSLETTER_HINTS = ['unsubscribe', 'newsletter', 'noreply@news', 'marketing@', 'werbung', 'angebot der woche'];

function getHeader(headers: Array<{ name: string; value: string }> | undefined, name: string): string {
  return headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
}

function decodeBase64Url(data: string): Uint8Array {
  const b64 = data.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function extractPlainText(part: GmailMessagePart | undefined): string {
  if (!part) return '';
  if (part.mimeType === 'text/plain' && part.body?.data) {
    return new TextDecoder('utf-8').decode(decodeBase64Url(part.body.data));
  }
  if (part.parts) {
    for (const sub of part.parts) {
      const found = extractPlainText(sub);
      if (found) return found;
    }
  }
  return '';
}

function collectAttachments(part: GmailMessagePart | undefined, list: Array<{ filename: string; mimeType: string; attachmentId: string; size: number }> = []) {
  if (!part) return list;
  if (part.filename && part.body?.attachmentId) {
    list.push({
      filename: part.filename,
      mimeType: part.mimeType || 'application/octet-stream',
      attachmentId: part.body.attachmentId,
      size: part.body.size || 0,
    });
  }
  if (part.parts) {
    for (const sub of part.parts) collectAttachments(sub, list);
  }
  return list;
}

/**
 * Smart Inbox fetch: queries Gmail for recent PDFs/document emails OR mails with label "Ablage".
 */
export async function fetchSmartInboxMails(daysBack = 14): Promise<InboxMailItem[]> {
  // Resolve optional "Ablage" label ID
  let ablageLabelId = '';
  try {
    const labelsRes = await fetchWorkspaceApi<{ labels?: Array<{ id: string; name: string }> }>(
      `${GMAIL_API}/labels`
    );
    const match = labelsRes.labels?.find((l) => l.name.toLowerCase() === 'ablage');
    if (match) ablageLabelId = match.id;
  } catch {
    // Non-fatal
  }

  const query = encodeURIComponent(
    `(label:Ablage OR (newer_than:${daysBack}d (has:attachment filename:pdf OR subject:(Rechnung OR Bescheid OR Beihilfe OR Signal OR WEG OR Vertrag OR Steuer OR Kündigung)))) -category:promotions -category:social`
  );
  const listRes = await fetchWorkspaceApi<{ messages?: Array<{ id: string }> }>(
    `${GMAIL_API}/messages?q=${query}&maxResults=18`
  );

  const ids = listRes.messages || [];
  const items: InboxMailItem[] = [];

  for (const m of ids) {
    const full = await fetchWorkspaceApi<GmailMessage>(
      `${GMAIL_API}/messages/${encodeURIComponent(m.id)}?format=full`
    );
    const headers = full.payload?.headers;
    const from = getHeader(headers, 'From');
    const subject = getHeader(headers, 'Subject') || '(Ohne Betreff)';
    const dateMs = full.internalDate ? Number(full.internalDate) : Date.now();
    const isoDate = new Date(dateMs).toISOString().slice(0, 10);
    const isLabeledAblage = Boolean(ablageLabelId && full.labelIds?.includes(ablageLabelId));

    const combinedCheck = `${from} ${subject} ${full.snippet || ''}`.toLowerCase();
    if (!isLabeledAblage && NEWSLETTER_HINTS.some((h) => combinedCheck.includes(h))) {
      continue;
    }

    const attachments = collectAttachments(full.payload).filter((a) => {
      const isPdf = a.mimeType.includes('pdf') || a.filename.toLowerCase().endsWith('.pdf');
      const isLargeImage = a.mimeType.startsWith('image/') && a.size >= 45_000;
      return isPdf || isLargeImage;
    });

    if (attachments.length > 0) {
      for (const att of attachments) {
        items.push({
          id: `${full.id}:${att.attachmentId}`,
          messageId: full.id,
          attachmentId: att.attachmentId,
          source: 'gmail',
          from,
          subject,
          date: isoDate,
          filename: att.filename,
          mimeType: att.mimeType,
          sizeBytes: att.size,
          snippet: full.snippet || '',
          isLabeledAblage,
        });
      }
    } else if (isLabeledAblage || /(bescheid|kündigung|bestätigung|rechnung|vertrag)/i.test(subject)) {
      const bodyText = extractPlainText(full.payload) || full.snippet || '';
      items.push({
        id: `${full.id}:body`,
        messageId: full.id,
        source: 'gmail',
        from,
        subject,
        date: isoDate,
        filename: `${isoDate}_${subject.slice(0, 36).replace(/[^a-zA-Z0-9äöüÄÖÜß_-]+/g, '_')}.pdf`,
        mimeType: 'message/rfc822',
        sizeBytes: bodyText.length,
        snippet: full.snippet || bodyText.slice(0, 160),
        isLabeledAblage,
        rawTextBody: bodyText,
      });
    }
  }

  return items;
}

export async function downloadGmailAttachment(
  messageId: string,
  attachmentId: string,
  mimeType: string
): Promise<Blob> {
  const res = await fetchWorkspaceApi<{ data?: string }>(
    `${GMAIL_API}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`
  );
  if (!res.data) throw new Error('Anhang konnte nicht geladen werden.');
  const bytes = decodeBase64Url(res.data);
  return new Blob([bytes.buffer as ArrayBuffer], { type: mimeType || 'application/pdf' });
}

/**
 * Parses an exported .eml file (e.g., from Outlook or Apple Mail) directly in the browser.
 */
export async function parseEmlFile(file: File): Promise<{
  from: string;
  subject: string;
  date: string;
  body: string;
}> {
  const raw = await file.text();
  const splitIdx = raw.search(/\r?\n\r?\n/);
  const headerPart = splitIdx > -1 ? raw.slice(0, splitIdx) : raw;
  const bodyPart = splitIdx > -1 ? raw.slice(splitIdx + 2) : '';

  const readHeader = (key: string) => {
    const m = headerPart.match(new RegExp(`^${key}:\\s*(.+)$`, 'im'));
    return m ? m[1].trim() : '';
  };

  const rawDate = readHeader('Date');
  const parsedDate = rawDate && !Number.isNaN(Date.parse(rawDate))
    ? new Date(rawDate).toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  // Strip rough MIME boundaries / HTML tags for clean readable text
  const cleanBody = bodyPart
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/=\r?\n/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 6000);

  return {
    from: readHeader('From') || 'Outlook / E-Mail',
    subject: readHeader('Subject') || file.name.replace(/\.eml$/i, ''),
    date: parsedDate,
    body: cleanBody || '(E-Mail-Inhalt importiert)',
  };
}
