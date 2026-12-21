import { PKV_SHEET_TITLE } from '../data/driveFolders';
import type { PkvCase, PkvProfileType, TrackStatus } from '../types';
import { findFileInFolder } from './driveService';
import { fetchWorkspaceApi } from './googleAuth';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';

const HEADERS = [
  'Fall-ID',
  'Person',
  'Profil',
  'Behandler',
  'Beschreibung',
  'Rechnungsdatum',
  'Zahlungsfrist',
  'Betrag_EUR',
  'Bezahlt',
  'Bezahlt_am',
  'Beihilfe_Status',
  'Beihilfe_Eingereicht',
  'Beihilfe_Erstattet_am',
  'Beihilfe_EUR',
  'Beihilfe_Quote_Pct',
  'Beihilfe_Doc_ID',
  'Beihilfe_Doc_Name',
  'PKV_Status',
  'PKV_Eingereicht',
  'PKV_Erstattet_am',
  'PKV_EUR',
  'PKV_Doc_ID',
  'PKV_Doc_Name',
  'B80_Status',
  'B80_Eingereicht',
  'B80_Erstattet_am',
  'B80_EUR',
  'B80_Doc_ID',
  'B80_Doc_Name',
  'Erstattet_Gesamt_EUR',
  'Offen_oder_Eigenanteil_EUR',
  'Rechnung_Drive_ID',
  'Rechnung_Dateiname',
  'Rechnung_Ordner',
  'Archiviert',
  'Notizen',
  'Aktualisiert_am',
];

async function getFirstSheetTitle(spreadsheetId: string): Promise<string> {
  const meta = await fetchWorkspaceApi<{ sheets?: Array<{ properties?: { title?: string } }> }>(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`
  );
  return meta.sheets?.[0]?.properties?.title || 'Uebersicht';
}

function escapeSheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

export async function ensurePkvSpreadsheet(
  gesundheitFolderId: string
): Promise<{ spreadsheetId: string; webViewLink: string }> {
  if (!gesundheitFolderId) {
    throw new Error('Gesundheits-Ordner-ID fehlt. Bitte stelle sicher, dass docpilot_config.json in deinem Drive liegt.');
  }

  const existing = await findFileInFolder(
    PKV_SHEET_TITLE,
    gesundheitFolderId,
    'application/vnd.google-apps.spreadsheet'
  );
  if (existing) {
    return {
      spreadsheetId: existing.id,
      webViewLink: existing.webViewLink || `https://docs.google.com/spreadsheets/d/${existing.id}`,
    };
  }

  const created = await fetchWorkspaceApi<{ id: string; webViewLink?: string }>(
    `${DRIVE_API}/files?fields=id,webViewLink`,
    {
      method: 'POST',
      body: JSON.stringify({
        name: PKV_SHEET_TITLE,
        mimeType: 'application/vnd.google-apps.spreadsheet',
        parents: [gesundheitFolderId],
      }),
    }
  );

  const tabTitle = await getFirstSheetTitle(created.id);
  const range = `${escapeSheetTitle(tabTitle)}!A1:AK1`;
  await fetchWorkspaceApi(
    `${SHEETS_API}/${encodeURIComponent(created.id)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ values: [HEADERS] }),
    }
  );

  return {
    spreadsheetId: created.id,
    webViewLink: created.webViewLink || `https://docs.google.com/spreadsheets/d/${created.id}`,
  };
}

function parseNum(v: string | undefined): number {
  if (!v) return 0;
  const clean = String(v).replace(/\s/g, '').replace('€', '').replace(',', '.');
  const n = Number(clean);
  return Number.isFinite(n) ? n : 0;
}

export async function loadPkvCasesFromSheet(spreadsheetId: string): Promise<PkvCase[]> {
  const tabTitle = await getFirstSheetTitle(spreadsheetId);
  const range = `${escapeSheetTitle(tabTitle)}!A2:AK500`;
  const data = await fetchWorkspaceApi<{ values?: string[][] }>(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`
  );

  const rows = data.values || [];
  return rows
    .filter((r) => r[0] && r[0].trim().length > 0)
    .map((r) => ({
      caseId: r[0] || '',
      person: r[1] || '',
      profileType: (r[2] as PkvProfileType) || 'kind_80_20_b80',
      provider: r[3] || '',
      description: r[4] || '',
      invoiceDate: r[5] || '',
      dueDate: r[6] || '',
      totalAmount: parseNum(r[7]),
      paid: r[8] === 'JA' || r[8] === 'true',
      paidDate: r[9] || '',
      beihilfeStatus: (r[10] as TrackStatus) || 'offen',
      beihilfeSubmittedDate: r[11] || '',
      beihilfeReimbursedDate: r[12] || '',
      beihilfeAmount: parseNum(r[13]),
      beihilfeDocId: r[15] || '',
      beihilfeDocName: r[16] || '',
      pkvStatus: (r[17] as TrackStatus) || 'offen',
      pkvSubmittedDate: r[18] || '',
      pkvReimbursedDate: r[19] || '',
      pkvAmount: parseNum(r[20]),
      pkvDocId: r[21] || '',
      pkvDocName: r[22] || '',
      b80Status: (r[23] as TrackStatus) || 'nicht_noetig',
      b80SubmittedDate: r[24] || '',
      b80ReimbursedDate: r[25] || '',
      b80Amount: parseNum(r[26]),
      b80DocId: r[27] || '',
      b80DocName: r[28] || '',
      invoiceDriveFileId: r[31] || '',
      invoiceFilename: r[32] || '',
      invoiceFolderPath: r[33] || '',
      archived: r[34] === 'JA' || r[34] === 'true',
      notes: r[35] || '',
      updatedAt: r[36] || '',
    }));
}

export async function savePkvCasesToSheet(spreadsheetId: string, cases: PkvCase[]): Promise<void> {
  const tabTitle = await getFirstSheetTitle(spreadsheetId);
  const values: (string | number)[][] = [
    HEADERS,
    ...cases.map((c) => {
      const reimbursed = Number((c.beihilfeAmount + c.pkvAmount + c.b80Amount).toFixed(2));
      const openDiff = Number(Math.max(0, c.totalAmount - reimbursed).toFixed(2));
      const bhPct = c.totalAmount > 0 ? Number(((c.beihilfeAmount / c.totalAmount) * 100).toFixed(1)) : 0;
      return [
        c.caseId,
        c.person,
        c.profileType,
        c.provider,
        c.description,
        c.invoiceDate,
        c.dueDate,
        c.totalAmount,
        c.paid ? 'JA' : 'NEIN',
        c.paidDate,
        c.beihilfeStatus,
        c.beihilfeSubmittedDate,
        c.beihilfeReimbursedDate,
        c.beihilfeAmount,
        bhPct,
        c.beihilfeDocId,
        c.beihilfeDocName,
        c.pkvStatus,
        c.pkvSubmittedDate,
        c.pkvReimbursedDate,
        c.pkvAmount,
        c.pkvDocId,
        c.pkvDocName,
        c.b80Status,
        c.b80SubmittedDate,
        c.b80ReimbursedDate,
        c.b80Amount,
        c.b80DocId,
        c.b80DocName,
        reimbursed,
        openDiff,
        c.invoiceDriveFileId,
        c.invoiceFilename,
        c.invoiceFolderPath,
        c.archived ? 'JA' : 'NEIN',
        c.notes,
        c.updatedAt,
      ];
    }),
  ];

  const clearRange = `${escapeSheetTitle(tabTitle)}!A1:AK500`;
  await fetchWorkspaceApi(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(clearRange)}:clear`,
    { method: 'POST', body: JSON.stringify({}) }
  );

  const writeRange = `${escapeSheetTitle(tabTitle)}!A1:AK${values.length}`;
  await fetchWorkspaceApi(
    `${SHEETS_API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(writeRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({ values }),
    }
  );
}
