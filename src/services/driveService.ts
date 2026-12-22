import { CONFIG_FILE_NAME, RULES_FILE_NAME } from '../data/driveFolders';
import type { DocPilotConfig, DriveInboxItem, LearningRule } from '../types';
import { normalizeProfileType } from '../types';
import { fetchWorkspaceApi } from './googleAuth';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

const PINNED_CONFIG_ID_KEY = 'docpilot_pinned_config_id';
const PINNED_CONFIG_OWNER_KEY = 'docpilot_pinned_config_owner';

export interface UploadedDriveFile {
  id: string;
  name: string;
  webViewLink?: string;
}

export interface PinnedConfigMeta {
  fileId: string;
  ownerEmail: string;
}

export interface LoadedDriveConfigResult {
  config: DocPilotConfig;
  fileId: string;
  ownerEmail: string;
  isOwnFile: boolean;
  needsTrustConfirm: boolean;
}

interface DriveOwner {
  emailAddress?: string;
  me?: boolean;
}

interface DriveFileMeta {
  id: string;
  name: string;
  trashed?: boolean;
  owners?: DriveOwner[];
}

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function normalizeLoadedConfig(raw: DocPilotConfig): DocPilotConfig {
  return {
    ...raw,
    persons: Array.isArray(raw.persons)
      ? raw.persons.map((p) => ({
          ...p,
          profileType: normalizeProfileType(p.profileType),
        }))
      : [],
  };
}

export function getPinnedConfigMeta(): PinnedConfigMeta | null {
  if (typeof window === 'undefined') return null;
  const fileId = window.localStorage.getItem(PINNED_CONFIG_ID_KEY) || '';
  if (!fileId) return null;
  const ownerEmail = window.localStorage.getItem(PINNED_CONFIG_OWNER_KEY) || 'Unbekannt';
  return { fileId, ownerEmail };
}

export function pinVerifiedConfig(fileId: string, ownerEmail: string): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(PINNED_CONFIG_ID_KEY, fileId);
  window.localStorage.setItem(PINNED_CONFIG_OWNER_KEY, ownerEmail || 'Eigenes Konto');
}

export function clearPinnedConfigPin(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(PINNED_CONFIG_ID_KEY);
  window.localStorage.removeItem(PINNED_CONFIG_OWNER_KEY);
}

/**
 * Loads docpilot_config.json safely:
 * 1) Reuses pinned file ID if previously verified and not trashed.
 * 2) Otherwise prefers a file owned by the current user (`me === true`) and auto-pins it.
 * 3) If only a shared config exists (e.g. spouse sharing the family Drive), returns
 *    `needsTrustConfirm: true` so the UI asks for explicit confirmation before pinning/applying.
 */
export async function loadAppConfigFromDrive(): Promise<LoadedDriveConfigResult | null> {
  const pinned = getPinnedConfigMeta();
  if (pinned) {
    try {
      const meta = await fetchWorkspaceApi<DriveFileMeta>(
        `${DRIVE_API}/files/${encodeURIComponent(pinned.fileId)}?fields=id,name,trashed,owners(emailAddress,me)`
      );
      if (!meta.trashed && meta.name === CONFIG_FILE_NAME) {
        const blob = await downloadDriveFileBlob(meta.id);
        const parsed = normalizeLoadedConfig(JSON.parse(await blob.text()) as DocPilotConfig);
        const isOwnFile = Boolean(meta.owners?.some((o) => o.me));
        const ownerEmail = meta.owners?.[0]?.emailAddress || pinned.ownerEmail;
        return {
          config: parsed,
          fileId: meta.id,
          ownerEmail,
          isOwnFile,
          needsTrustConfirm: false,
        };
      }
      clearPinnedConfigPin();
    } catch {
      clearPinnedConfigPin();
    }
  }

  const q = encodeURIComponent(`name = '${escapeDriveQuery(CONFIG_FILE_NAME)}' and trashed = false`);
  const data = await fetchWorkspaceApi<{ files?: DriveFileMeta[] }>(
    `${DRIVE_API}/files?q=${q}&fields=files(id,name,owners(emailAddress,me),modifiedTime)&orderBy=modifiedTime desc&pageSize=10`
  );
  const files = data.files || [];
  if (files.length === 0) return null;

  const ownFile = files.find((f) => f.owners?.some((o) => o.me));
  const chosen = ownFile || files[0];
  const isOwnFile = Boolean(ownFile);
  const ownerEmail = chosen.owners?.[0]?.emailAddress || (isOwnFile ? 'Eigenes Konto' : 'Geteiltes Konto');

  const blob = await downloadDriveFileBlob(chosen.id);
  const parsed = normalizeLoadedConfig(JSON.parse(await blob.text()) as DocPilotConfig);

  if (isOwnFile) {
    pinVerifiedConfig(chosen.id, ownerEmail);
  }

  return {
    config: parsed,
    fileId: chosen.id,
    ownerEmail,
    isOwnFile,
    needsTrustConfirm: !isOwnFile,
  };
}

export async function checkDuplicateInFolder(
  filename: string,
  folderId: string
): Promise<Array<{ id: string; name: string; modifiedTime?: string }>> {
  const escaped = escapeDriveQuery(filename);
  const escapedFolder = escapeDriveQuery(folderId);
  const q = encodeURIComponent(`'${escapedFolder}' in parents and name = '${escaped}' and trashed = false`);
  const data = await fetchWorkspaceApi<{ files?: Array<{ id: string; name: string; modifiedTime?: string }> }>(
    `${DRIVE_API}/files?q=${q}&fields=files(id,name,modifiedTime)&pageSize=5`
  );
  return data.files || [];
}

export async function uploadPdfToFolder(
  blob: Blob,
  filename: string,
  folderId: string
): Promise<UploadedDriveFile> {
  const metadata = {
    name: filename,
    parents: [folderId],
    mimeType: blob.type || 'application/pdf',
  };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', blob, filename);

  return fetchWorkspaceApi<UploadedDriveFile>(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,webViewLink`,
    {
      method: 'POST',
      body: form,
    }
  );
}

export async function createDriveShortcut(
  targetFileId: string,
  shortcutName: string,
  parentFolderId: string
): Promise<UploadedDriveFile> {
  const body = {
    name: shortcutName,
    mimeType: 'application/vnd.google-apps.shortcut',
    parents: [parentFolderId],
    shortcutDetails: {
      targetId: targetFileId,
    },
  };

  return fetchWorkspaceApi<UploadedDriveFile>(`${DRIVE_API}/files?fields=id,name,webViewLink`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function moveFileBetweenFolders(
  fileId: string,
  removeParentId: string,
  addParentId: string
): Promise<UploadedDriveFile> {
  const id = encodeURIComponent(fileId);
  const url = `${DRIVE_API}/files/${id}?addParents=${encodeURIComponent(addParentId)}&removeParents=${encodeURIComponent(removeParentId)}&fields=id,name,webViewLink`;
  return fetchWorkspaceApi<UploadedDriveFile>(url, {
    method: 'PATCH',
    body: JSON.stringify({}),
  });
}

export async function createSubfolderInDrive(
  name: string,
  parentFolderId: string
): Promise<{ id: string; name: string }> {
  return fetchWorkspaceApi<{ id: string; name: string }>(`${DRIVE_API}/files?fields=id,name`, {
    method: 'POST',
    body: JSON.stringify({
      name: name.trim(),
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentFolderId],
    }),
  });
}

export async function downloadDriveFileBlob(fileId: string): Promise<Blob> {
  const res = await fetchWorkspaceApi<Response>(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`,
    { method: 'GET' },
    { interactive: true, rawResponse: true }
  );
  return res.blob();
}

export async function exportGoogleDocAsText(fileId: string): Promise<string> {
  const res = await fetchWorkspaceApi<Response>(
    `${DRIVE_API}/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent('text/plain')}`,
    { method: 'GET' },
    { interactive: true, rawResponse: true }
  );
  return res.text();
}

export async function listFilesInFolder(folderId: string): Promise<DriveInboxItem[]> {
  if (!folderId) return [];
  const escapedFolder = escapeDriveQuery(folderId);
  const q = encodeURIComponent(
    `'${escapedFolder}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`
  );
  const data = await fetchWorkspaceApi<{
    files?: Array<{
      id: string;
      name: string;
      mimeType?: string;
      size?: string;
      modifiedTime?: string;
      webViewLink?: string;
    }>;
  }>(
    `${DRIVE_API}/files?q=${q}&fields=files(id,name,mimeType,size,modifiedTime,webViewLink)&orderBy=modifiedTime desc&pageSize=50`
  );
  return (data.files || [])
    .filter((f) => f.name !== CONFIG_FILE_NAME && f.name !== RULES_FILE_NAME)
    .map((f) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType || 'application/octet-stream',
      sizeBytes: f.size ? Number(f.size) || 0 : 0,
      modifiedTime: f.modifiedTime || '',
      webViewLink: f.webViewLink,
    }));
}

export async function moveAndRenameFileInDrive(
  fileId: string,
  newName: string,
  removeParentId: string,
  addParentId: string
): Promise<UploadedDriveFile> {
  const id = encodeURIComponent(fileId);
  const url =
    removeParentId === addParentId
      ? `${DRIVE_API}/files/${id}?fields=id,name,webViewLink`
      : `${DRIVE_API}/files/${id}?addParents=${encodeURIComponent(addParentId)}&removeParents=${encodeURIComponent(removeParentId)}&fields=id,name,webViewLink`;
  return fetchWorkspaceApi<UploadedDriveFile>(url, {
    method: 'PATCH',
    body: JSON.stringify({ name: newName }),
  });
}

export async function trashDriveFile(fileId: string): Promise<void> {
  const id = encodeURIComponent(fileId);
  await fetchWorkspaceApi(`${DRIVE_API}/files/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ trashed: true }),
  });
}

export async function findFileInFolder(
  name: string,
  folderId: string,
  mimeType?: string
): Promise<{ id: string; name: string; webViewLink?: string } | null> {
  const escaped = escapeDriveQuery(name);
  const escapedFolder = escapeDriveQuery(folderId);
  const mimeClause = mimeType ? ` and mimeType = '${escapeDriveQuery(mimeType)}'` : '';
  const q = encodeURIComponent(`'${escapedFolder}' in parents and name = '${escaped}'${mimeClause} and trashed = false`);
  const data = await fetchWorkspaceApi<{ files?: Array<{ id: string; name: string; webViewLink?: string }> }>(
    `${DRIVE_API}/files?q=${q}&fields=files(id,name,webViewLink)&pageSize=1`
  );
  return data.files?.[0] || null;
}

export async function loadLearningRulesFromDrive(rootFolderId: string): Promise<LearningRule[]> {
  if (!rootFolderId) return [];
  const existing = await findFileInFolder(RULES_FILE_NAME, rootFolderId);
  if (!existing) return [];
  const blob = await downloadDriveFileBlob(existing.id);
  const text = await blob.text();
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveLearningRulesToDrive(
  rootFolderId: string,
  rules: LearningRule[]
): Promise<void> {
  if (!rootFolderId) return;
  const existing = await findFileInFolder(RULES_FILE_NAME, rootFolderId);
  const blob = new Blob([JSON.stringify(rules, null, 2)], { type: 'application/json' });

  if (existing) {
    await fetchWorkspaceApi(`${DRIVE_UPLOAD_API}/files/${encodeURIComponent(existing.id)}?uploadType=media`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: blob,
    });
    return;
  }

  const form = new FormData();
  form.append(
    'metadata',
    new Blob(
      [
        JSON.stringify({
          name: RULES_FILE_NAME,
          parents: [rootFolderId],
          mimeType: 'application/json',
        }),
      ],
      { type: 'application/json' }
    )
  );
  form.append('file', blob, RULES_FILE_NAME);

  await fetchWorkspaceApi(`${DRIVE_UPLOAD_API}/files?uploadType=multipart`, {
    method: 'POST',
    body: form,
  });
}
