import { describe, expect, it } from 'vitest';
import { DriveRequestError, GoogleDriveRemote } from './drive';

function response(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(String(body)).buffer
  } as Response;
}

describe('Google Drive adapter', () => {
  it('lists only Journey snapshot zips from the folder', async () => {
    const calls: string[] = [];
    const remote = new GoogleDriveRemote('token', 'Journey 同步', async (input) => {
      calls.push(String(input));
      if (!String(input).includes('upload')) {
        return response({
          files: [
            { id: 'folder', name: 'Journey 同步' },
            { id: 's1', name: 'journey-device-a.zip' },
            { id: 'other', name: 'notes.txt' }
          ]
        });
      }
      throw new Error('unexpected upload');
    });
    const files = await remote.listSnapshots();
    expect(files.map((file) => file.id)).toEqual(['s1']);
    expect(calls.some((url) => url.includes('/drive/v3/files'))).toBe(true);
  });

  it('uses resumable upload for binary zip content and reports 401 clearly', async () => {
    const requests: { url: string; init?: RequestInit }[] = [];
    const remote = new GoogleDriveRemote('token', 'Journey 同步', async (input, init = {}) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.includes('upload/drive/v3/files') && url.includes('uploadType=resumable')) {
        return response({}, 200, { Location: 'https://upload.example/session-1' });
      }
      if (url === 'https://upload.example/session-1') return response({ id: 'own', name: 'journey-device-a.zip' });
      if (url.includes('alt=media')) return response({}, 401);
      return response({ files: [{ id: 'folder', name: 'Journey 同步' }] });
    });
    const file = await remote.upload('journey-device-a.zip', new Uint8Array([1, 2, 3]), 'own');
    expect(file.id).toBe('own');
    const prepare = requests.find((item) => item.url.includes('uploadType=resumable'));
    expect(prepare?.init?.method).toBe('PATCH');
    expect((prepare?.init?.headers as Record<string, string>)['X-Upload-Content-Type']).toBe('application/zip');
    const transfer = requests.find((item) => item.url === 'https://upload.example/session-1');
    expect(transfer?.init?.method).toBe('PUT');
    expect(transfer?.init?.body).toBeInstanceOf(Blob);
    await expect(remote.download('own')).rejects.toBeInstanceOf(DriveRequestError);
    await expect(remote.download('own')).rejects.toMatchObject({ status: 401 });
  });
});
