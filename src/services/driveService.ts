import { CONFIG_FILE_NAME, RULES_FILE_NAME } from '../data/driveFolders';
import type { DocPilotConfig, LearningRule } from '../types';
import { fetchWorkspaceApi } from './googleAuth';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

export interface UploadedDriveFile {
  id: string;
  name: string;
  webViewLink?: string;
}

export async function loadAppConfigFromDrive(): Promise<DocPilotConfig | null> {
  const q = encodeURIComponent(`name = '${CONFIG_FILE_NAME}' and trashed = false`);
  const data = await fetchWorkspaceApi<{ files?: Array<{ id: string; name: string }> }>(
    `${DRIVE_API}/files?q=${q}&fields=files(id,name)&orderBy=modifiedTime desc&pageSize=1`
  );
  const file = data.files?.[0];
  if (!file) return null;
  const blob = await downloadDriveFileBlob(file.id);
  const text = await blob.text();
  return JSON.parse(text) as DocPilotConfig;
}

export async function checkDuplicateInFolder(
  filename: string,
  folderId: string
): Promise<Array<{ id: string; name: string; modifiedTime?: string }>> {
  const escaped = filename.replace(/'/g, "\\'");
  const q = encodeURIComponent(`'${folderId}' in parents and name = '${escaped}' and trashed = false`);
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

export async function findFileInFolder(
  name: string,
  folderId: string,
  mimeType?: string
): Promise<{ id: string; name: string; webViewLink?: string } | null> {
  const escaped = name.replace(/'/g, "\\'");
  const mimeClause = mimeType ? ` and mimeType = '${mimeType}'` : '';
  const q = encodeURIComponent(`'${folderId}' in parents and name = '${escaped}'${mimeClause} and trashed = false`);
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
