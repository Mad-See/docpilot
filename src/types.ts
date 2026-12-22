export type PersonId = string;

export type DocCategoryKind =
  | 'arzt_rechnung'
  | 'beihilfe_bescheid'
  | 'pkv_bescheid'
  | 'b80_bescheid'
  | 'kfz_versicherung'
  | 'steuer_beleg'
  | 'allgemein';

export interface DriveFolderEntry {
  path: string;
  id: string;
  description: string;
  keywords: string[];
  isArchive?: boolean;
  person?: PersonId;
}

export interface PersonConfig {
  id: string;
  label: string;
  profileType: PkvProfileType;
  aliases: string[];
  openPath: string;
  openId: string;
  archivePath: string;
  archiveId: string;
}

export interface VehicleConfig {
  label: string;
  path: string;
  pattern: string;
}

export interface SenderHint {
  pattern: string;
  label: string;
}

export interface DocPilotConfig {
  version: number;
  householdName: string;
  rootFolderId: string;
  gesundheitFolderId: string;
  taxFolderPath: string;
  kfzVersicherungPath: string;
  bescheidPaths: {
    beihilfe: string;
    pkv: string;
    b80: string;
  };
  persons: PersonConfig[];
  vehicles: VehicleConfig[];
  senderHints: SenderHint[];
  folders: DriveFolderEntry[];
}

export interface LearningRule {
  id: string;
  pattern: string;
  targetPath: string;
  docKind?: DocCategoryKind;
  taxShortcut?: boolean;
  kfzVehiclePath?: string;
  createdAt: string;
}

export interface ScanPage {
  id: string;
  dataUrl: string;
  originalFile?: File;
  rotation: number;
  filter: 'original' | 'document' | 'bw';
  label: string;
}

export interface AnalysisResult {
  extractedText: string;
  sender: string;
  date: string; // YYYY-MM-DD
  dueDate?: string; // YYYY-MM-DD
  amount?: number;
  person: PersonId;
  docKind: DocCategoryKind;
  suggestedPath: string;
  alternatives: string[];
  confidence: number;
  reason: string;
  suggestedFilename: string;
  taxShortcut: boolean;
  kfzShortcutPath?: string;
  matchedRuleId?: string;
  reimbursedAmount?: number;
}

export type PkvProfileType = 'pkv_100' | 'beihilfe_own' | 'kind_80_20_b80';

/**
 * Backward-compatible normalizer mapping legacy profile keys stored in existing
 * Google Drive configs/sheets to generic public-repo profile identifiers.
 */
export function normalizeProfileType(raw: string | undefined): PkvProfileType {
  if (raw === 'pkv_100' || raw === 'matze_100') return 'pkv_100';
  if (raw === 'beihilfe_own' || raw === 'melzi_own') return 'beihilfe_own';
  if (raw === 'kind_80_20_b80') return 'kind_80_20_b80';
  return 'kind_80_20_b80';
}

export type TrackStatus =
  | 'offen'
  | 'eingereicht'
  | 'erstattet'
  | 'gekuerzt'
  | 'nicht_noetig'
  | 'handlungsbedarf';

export interface PkvCase {
  caseId: string;
  person: string;
  profileType: PkvProfileType;
  provider: string;
  description: string;
  invoiceDate: string;
  dueDate: string;
  totalAmount: number;

  paid: boolean;
  paidDate: string;

  beihilfeStatus: TrackStatus;
  beihilfeSubmittedDate: string;
  beihilfeReimbursedDate: string;
  beihilfeAmount: number;
  beihilfeDocId: string;
  beihilfeDocName: string;

  pkvStatus: TrackStatus;
  pkvSubmittedDate: string;
  pkvReimbursedDate: string;
  pkvAmount: number;
  pkvDocId: string;
  pkvDocName: string;

  b80Status: TrackStatus;
  b80SubmittedDate: string;
  b80ReimbursedDate: string;
  b80Amount: number;
  b80DocId: string;
  b80DocName: string;

  invoiceDriveFileId: string;
  invoiceFilename: string;
  invoiceFolderPath: string;
  archived: boolean;
  notes: string;
  updatedAt: string;
}

export interface InboxMailItem {
  id: string;
  messageId: string;
  attachmentId?: string;
  source: 'gmail' | 'eml';
  from: string;
  subject: string;
  date: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  snippet: string;
  isLabeledAblage: boolean;
  rawTextBody?: string;
}

export interface DriveInboxItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  modifiedTime: string;
  webViewLink?: string;
}

export interface IncomingDocument {
  blob: Blob | null;
  filename: string;
  textHint?: string;
  sourceLabel: string;
  sourceDriveFileId?: string;
  sourceDriveFolderId?: string;
  sourceMimeType?: string;
}

export interface IncomingImageBatch {
  pages: ScanPage[];
  sourceLabel: string;
  sourceDriveFileId?: string;
  sourceDriveFolderId?: string;
  sourceFilename?: string;
}

export interface ConfirmActionState {
  title: string;
  actionLabel: string;
  targetDescription: string;
  itemCount: number;
  details: string[];
  onConfirm: () => Promise<void>;
}
