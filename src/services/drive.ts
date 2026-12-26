export interface RemoteFile {
  id: string;
  name: string;
  modifiedTime?: string;
}

/** Small test seam: production uses GoogleDriveRemote, tests use an in-memory remote. */
export interface SyncRemote {
  listSnapshots(): Promise<RemoteFile[]>;
  download(id: string): Promise<Uint8Array>;
  upload(name: string, content: Uint8Array, existingId?: string): Promise<RemoteFile>;
}

export class DriveRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'DriveRequestError';
  }
}

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const SYNC_PREFIX = 'journey-device-';

function escapeQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function asBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Google Drive v3 adapter. Scope `drive.file` can only see files this app creates. */
export class GoogleDriveRemote implements SyncRemote {
  private folderId: string | null = null;

  constructor(
    private readonly accessToken: string,
    private readonly folderName = 'Journey 同步',
    private readonly fetchImpl: FetchLike = fetch.bind(globalThis)
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `Bearer ${this.accessToken}`, ...extra };
  }

  private async check(response: Response, action: string): Promise<Response> {
    if (response.ok) return response;
    let detail = '';
    try {
      const data = (await response.json()) as { error?: { message?: string } };
      detail = data.error?.message ? `：${data.error.message}` : '';
    } catch {
      // The status code is still useful when an error page is not JSON.
    }
    if (response.status === 401) {
      throw new DriveRequestError(`Google Drive 登录已过期，请重新连接${detail}`, 401);
    }
    throw new DriveRequestError(`${action}失败（${response.status}）${detail}`, response.status);
  }

  private async findFolder(): Promise<string | null> {
    const query = [
      "mimeType = 'application/vnd.google-apps.folder'",
      `name = '${escapeQueryValue(this.folderName)}'`,
      'trashed = false'
    ].join(' and ');
    const params = new URLSearchParams({
      q: query,
      spaces: 'drive',
      fields: 'files(id,name,modifiedTime)',
      pageSize: '10'
    });
    const response = await this.check(
      await this.fetchImpl(`https://www.googleapis.com/drive/v3/files?${params}`, { headers: this.headers() }),
      '查找同步文件夹'
    );
    const data = (await response.json()) as { files?: RemoteFile[] };
    return data.files?.[0]?.id ?? null;
  }

  private async ensureFolder(): Promise<string> {
    if (this.folderId) return this.folderId;
    let id = await this.findFolder();
    if (!id) {
      const response = await this.check(
        await this.fetchImpl('https://www.googleapis.com/drive/v3/files?fields=id,name', {
          method: 'POST',
          headers: this.headers({ 'Content-Type': 'application/json; charset=UTF-8' }),
          body: JSON.stringify({
            name: this.folderName,
            mimeType: 'application/vnd.google-apps.folder',
            appProperties: { journey: 'sync-folder-v1' }
          })
        }),
        '创建同步文件夹'
      );
      const data = (await response.json()) as { id?: string };
      if (!data.id) throw new DriveRequestError('Google Drive 没有返回文件夹 ID', 500);
      id = data.id;
    }
    this.folderId = id;
    return id;
  }

  async listSnapshots(): Promise<RemoteFile[]> {
    const folderId = await this.ensureFolder();
    const files: RemoteFile[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: `'${escapeQueryValue(folderId)}' in parents and trashed = false`,
        spaces: 'drive',
        fields: 'nextPageToken,files(id,name,modifiedTime)',
        pageSize: '1000'
      });
      if (pageToken) params.set('pageToken', pageToken);
      const response = await this.check(
        await this.fetchImpl(`https://www.googleapis.com/drive/v3/files?${params}`, { headers: this.headers() }),
        '读取同步目录'
      );
      const data = (await response.json()) as { files?: RemoteFile[]; nextPageToken?: string };
      for (const file of data.files ?? []) {
        if (file.name.startsWith(SYNC_PREFIX) && file.name.endsWith('.zip')) files.push(file);
      }
      pageToken = data.nextPageToken;
    } while (pageToken);
    return files;
  }

  async download(id: string): Promise<Uint8Array> {
    const response = await this.check(
      await this.fetchImpl(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`, {
        headers: this.headers()
      }),
      '下载设备快照'
    );
    return new Uint8Array(await response.arrayBuffer());
  }

  /** Resumable upload works for photo libraries larger than Drive's 5 MB simple-upload limit. */
  async upload(name: string, content: Uint8Array, existingId?: string): Promise<RemoteFile> {
    const folderId = existingId ? null : await this.ensureFolder();
    const metadata = {
      name,
      mimeType: 'application/zip',
      ...(folderId ? { parents: [folderId] } : {}),
      appProperties: { journey: 'sync-device-v1' }
    };
    const endpoint = existingId
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingId)}?uploadType=resumable&fields=id,name,modifiedTime`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,modifiedTime';
    const init = await this.check(
      await this.fetchImpl(endpoint, {
        method: existingId ? 'PATCH' : 'POST',
        headers: this.headers({
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': 'application/zip',
          'X-Upload-Content-Length': String(content.byteLength)
        }),
        body: JSON.stringify(metadata)
      }),
      '准备上传设备快照'
    );
    const uploadUrl = init.headers.get('Location') ?? init.headers.get('location');
    if (!uploadUrl) throw new DriveRequestError('Google Drive 没有返回上传地址', 500);
    const response = await this.check(
      await this.fetchImpl(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/zip' },
        body: new Blob([asBuffer(content)], { type: 'application/zip' })
      }),
      '上传设备快照'
    );
    return (await response.json()) as RemoteFile;
  }
}

export interface DriveAccessGrant {
  accessToken: string;
  expiresIn: number;
}

export async function fetchDriveAccessToken(clientId: string): Promise<DriveAccessGrant> {
  if (!clientId.trim()) throw new Error('请先填写 Google OAuth 客户端 ID。');
  await loadGoogleIdentity();
  return new Promise<DriveAccessGrant>((resolve, reject) => {
    const oauth = window.google?.accounts?.oauth2;
    if (!oauth) {
      reject(new Error('Google 登录组件未能加载，请检查网络后重试。'));
      return;
    }
    const client = oauth.initTokenClient({
      client_id: clientId.trim(),
      scope: 'https://www.googleapis.com/auth/drive.file',
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(new Error(response.error_description || response.error || 'Google 未返回访问令牌。'));
          return;
        }
        resolve({
          accessToken: response.access_token,
          expiresIn:
            typeof response.expires_in === 'number' && response.expires_in > 0
              ? response.expires_in
              : 3_600
        });
      },
      error_callback: (error) => reject(new Error(error.message || error.type || 'Google 授权窗口被关闭或拦截。'))
    });
    client.requestAccessToken({ prompt: '' });
  });
}

let identityPromise: Promise<void> | null = null;

function loadGoogleIdentity(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (identityPromise) return identityPromise;
  identityPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      identityPromise = null;
      reject(new Error('无法加载 Google 授权组件，请确认设备在线后重试。'));
    };
    document.head.append(script);
  });
  return identityPromise;
}

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleTokenError {
  type?: string;
  message?: string;
}

interface GoogleTokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient(config: {
            client_id: string;
            scope: string;
            callback: (response: GoogleTokenResponse) => void;
            error_callback?: (error: GoogleTokenError) => void;
          }): GoogleTokenClient;
        };
      };
    };
  }
}
