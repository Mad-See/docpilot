declare global {
  interface ImportMeta {
    readonly env?: Record<string, string>;
  }
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (res: {
              access_token?: string;
              expires_in?: number;
              error?: string;
              error_description?: string;
            }) => void;
            error_callback?: (err: { type: string; message?: string }) => void;
          }) => { requestAccessToken: (cfg?: { prompt?: string }) => void };
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

export const SCOPES: string[] = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/gmail.readonly',
];

const CLIENT_ID_STORAGE_KEY = 'docpilot_public_oauth_client_id';
const DEFAULT_EXPIRY_S = 3599;
const EXPIRY_BUFFER_S = 300;
const AUTH_TIMEOUT_MS = 60_000;

let tokenClient: { requestAccessToken: (cfg?: { prompt?: string }) => void } | null = null;
let inFlightRequest: Promise<string> | null = null;
let authInitialized = false;
let initializedClientId = '';
// In-memory only: NEVER store OAuth access tokens in localStorage, sessionStorage, or IndexedDB.
let cachedAccessToken: string | null = null;
let tokenExpiryTime: number | null = null;
let pendingResolve: ((token: string) => void) | null = null;
let pendingReject: ((err: Error) => void) | null = null;

export function getConfiguredClientId(): string {
  const fromEnv = import.meta.env?.VITE_GOOGLE_CLIENT_ID || '';
  if (fromEnv && !fromEnv.startsWith('YOUR_CLIENT_ID')) return fromEnv.trim();
  if (typeof window !== 'undefined') {
    const saved = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY) || '';
    if (saved.trim()) return saved.trim();
  }
  return '';
}

export function savePublicClientId(clientId: string): void {
  const clean = clientId.trim();
  if (typeof window !== 'undefined') {
    if (clean) {
      window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, clean);
    } else {
      window.localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
    }
  }
  authInitialized = false;
  tokenClient = null;
  initializedClientId = '';
  clearAccessToken();
}

export function setAccessToken(token: string, expiresInSeconds = DEFAULT_EXPIRY_S): void {
  cachedAccessToken = token;
  tokenExpiryTime = Date.now() + (expiresInSeconds - EXPIRY_BUFFER_S) * 1000;
}

export function initGoogleAuth(clientId = getConfiguredClientId()): void {
  if (typeof window === 'undefined' || !window.google?.accounts?.oauth2) return;
  if (!clientId) return;
  if (authInitialized && initializedClientId === clientId) return;

  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: SCOPES.join(' '),
    callback: (res) => {
      const [resolve, reject] = [pendingResolve, pendingReject];
      pendingResolve = pendingReject = null;
      if (res.error) return reject?.(new Error(res.error_description || res.error));
      if (!res.access_token) return reject?.(new Error('Kein Access-Token von Google erhalten.'));
      if (!resolve) return;
      setAccessToken(res.access_token, res.expires_in || DEFAULT_EXPIRY_S);
      resolve(res.access_token);
    },
    error_callback: (err) => {
      const reject = pendingReject;
      pendingResolve = pendingReject = null;
      reject?.(new Error(err.message || err.type || 'popup_closed_or_blocked'));
    },
  });
  authInitialized = true;
  initializedClientId = clientId;
}

export function hasValidAccessToken(): boolean {
  return Boolean(cachedAccessToken && tokenExpiryTime && Date.now() < tokenExpiryTime);
}

export function clearAccessToken(): void {
  cachedAccessToken = tokenExpiryTime = null;
  const reject = pendingReject;
  pendingResolve = pendingReject = inFlightRequest = null;
  reject?.(new Error('Authentication cleared'));
}

export function revokeAccessToken(): void {
  const token = cachedAccessToken;
  clearAccessToken();
  if (token && typeof window !== 'undefined' && window.google?.accounts?.oauth2) {
    window.google.accounts.oauth2.revoke(token, () => {});
  }
}

export async function getAccessToken(
  options: { interactive?: boolean; prompt?: string } = { interactive: true }
): Promise<string> {
  if (hasValidAccessToken() && cachedAccessToken) return cachedAccessToken;
  if (!options.interactive) throw new Error('Not authenticated');

  const cid = getConfiguredClientId();
  if (!cid) {
    throw new Error('Bitte hinterlege zuerst deine öffentliche Google OAuth Client ID unter „Einstellungen“.');
  }
  if (!authInitialized || initializedClientId !== cid) initGoogleAuth(cid);
  if (!tokenClient) {
    throw new Error('Google Sign-In Skript lädt noch. Bitte versuche es in 2 Sekunden erneut.');
  }
  if (inFlightRequest) return inFlightRequest;

  const client = tokenClient;
  inFlightRequest = new Promise<string>((resolve, reject) => {
    const tid = window.setTimeout(() => {
      if (!pendingReject) return;
      pendingResolve = pendingReject = inFlightRequest = null;
      reject(new Error('Zeitüberschreitung beim Google-Login-Fenster.'));
    }, AUTH_TIMEOUT_MS);

    pendingResolve = (t) => {
      window.clearTimeout(tid);
      inFlightRequest = null;
      resolve(t);
    };
    pendingReject = (e) => {
      window.clearTimeout(tid);
      inFlightRequest = null;
      reject(e);
    };
    try {
      client.requestAccessToken(options.prompt !== undefined ? { prompt: options.prompt } : {});
    } catch (err) {
      window.clearTimeout(tid);
      pendingResolve = pendingReject = inFlightRequest = null;
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
  return inFlightRequest;
}

export async function fetchWorkspaceApi<T = unknown>(
  url: string,
  init: RequestInit = {},
  options: { interactive?: boolean; rawResponse?: boolean } = { interactive: true }
): Promise<T> {
  const token = await getAccessToken({ interactive: options.interactive });
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    clearAccessToken();
    throw new Error('401 Unauthorized: Google-Sitzung abgelaufen. Bitte erneut autorisieren.');
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google API Fehler (${res.status}): ${errText || res.statusText}`);
  }
  if (options.rawResponse) return res as unknown as T;
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}
