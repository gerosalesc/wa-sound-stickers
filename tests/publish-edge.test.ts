import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildEdgeHeaders,
  EDGE_API_BASE,
  extractOperationId,
  publishToEdgeAddons,
} from '../scripts/publish-edge.mjs';

function makeTempZip(): { dir: string; zipPath: string } {
  const dir = mkdtempSync(join(tmpdir(), 'wa-edge-test-'));
  const zipPath = join(dir, 'ext.zip');
  writeFileSync(zipPath, Buffer.from('PK\x03\x04dummy-zip-payload'));
  return { dir, zipPath };
}

describe('Microsoft Edge Add-ons Publish API v1.1 client', () => {
  it('extractOperationId handles bare IDs, relative paths, and trailing-slash URLs', () => {
    expect(extractOperationId('op-123')).toBe('op-123');
    expect(extractOperationId('/v1/products/p1/submissions/draft/package/operations/op-456')).toBe('op-456');
    expect(
      extractOperationId(
        'https://api.addons.microsoftedge.microsoft.com/v1/products/p1/submissions/operations/op-789/',
      ),
    ).toBe('op-789');

    expect(() => extractOperationId(null)).toThrow(/Location header/i);
    expect(() => extractOperationId('   ')).toThrow(/empty Location/i);
  });

  it('buildEdgeHeaders formats ApiKey authorization and X-ClientID', () => {
    expect(buildEdgeHeaders('client-abc', 'secret-xyz', { 'Content-Type': 'application/zip' })).toEqual({
      Authorization: 'ApiKey secret-xyz',
      'X-ClientID': 'client-abc',
      'Content-Type': 'application/zip',
    });
  });

  it('publishToEdgeAddons uploads draft, polls to Succeeded, and submits notes JSON', async () => {
    const { dir, zipPath } = makeTempZip();
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
    let uploadPolls = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, method, headers, body: init?.body });

      if (method === 'POST' && url.endsWith('/submissions/draft/package')) {
        return new Response(null, {
          status: 202,
          headers: {
            Location: `${EDGE_API_BASE}/products/prod-1/submissions/draft/package/operations/upload-op-1`,
          },
        });
      }

      if (method === 'GET' && url.endsWith('/submissions/draft/package/operations/upload-op-1')) {
        uploadPolls++;
        return new Response(JSON.stringify({ status: uploadPolls === 1 ? 'InProgress' : 'Succeeded' }), {
          status: 200,
        });
      }

      if (method === 'POST' && url.endsWith('/submissions')) {
        return new Response(null, {
          status: 202,
          headers: { Location: 'publish-op-2' },
        });
      }

      if (method === 'GET' && url.endsWith('/submissions/operations/publish-op-2')) {
        return new Response(JSON.stringify({ status: 'Succeeded' }), { status: 200 });
      }

      throw new Error(`Unexpected fetch call: ${method} ${url}`);
    };

    try {
      const result = await publishToEdgeAddons({
        productId: 'prod-1',
        clientId: 'cli-1',
        apiKey: 'key-1',
        zipPath,
        notes: 'Release v0.1.0 notes',
        fetchImpl: mockFetch,
        sleepImpl: async () => {},
        pollIntervalMs: 1,
      });

      expect(result).toEqual({
        uploaded: true,
        published: true,
        uploadOperationId: 'upload-op-1',
        publishOperationId: 'publish-op-2',
      });

      expect(calls).toHaveLength(5);
      expect(calls[0]).toMatchObject({
        url: `${EDGE_API_BASE}/products/prod-1/submissions/draft/package`,
        method: 'POST',
        headers: {
          Authorization: 'ApiKey key-1',
          'X-ClientID': 'cli-1',
          'Content-Type': 'application/zip',
        },
      });
      expect(calls[1].url).toBe(`${EDGE_API_BASE}/products/prod-1/submissions/draft/package/operations/upload-op-1`);
      expect(calls[2].url).toBe(`${EDGE_API_BASE}/products/prod-1/submissions/draft/package/operations/upload-op-1`);
      expect(calls[3]).toMatchObject({
        url: `${EDGE_API_BASE}/products/prod-1/submissions`,
        method: 'POST',
        headers: {
          Authorization: 'ApiKey key-1',
          'X-ClientID': 'cli-1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ notes: 'Release v0.1.0 notes' }),
      });
      expect(calls[4].url).toBe(`${EDGE_API_BASE}/products/prod-1/submissions/operations/publish-op-2`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('publishToEdgeAddons stops after package upload validation when uploadOnly is true', async () => {
    const { dir, zipPath } = makeTempZip();
    const calls: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url}`);

      if (method === 'POST' && url.endsWith('/submissions/draft/package')) {
        return new Response(null, { status: 202, headers: { Location: 'up-only-1' } });
      }
      if (method === 'GET' && url.endsWith('/submissions/draft/package/operations/up-only-1')) {
        return new Response(JSON.stringify({ status: 'Succeeded' }), { status: 200 });
      }
      throw new Error(`Should not have called ${method} ${url}`);
    };

    try {
      const result = await publishToEdgeAddons({
        productId: 'prod-2',
        clientId: 'cli-2',
        apiKey: 'key-2',
        zipPath,
        uploadOnly: true,
        fetchImpl: mockFetch,
        sleepImpl: async () => {},
        pollIntervalMs: 1,
      });

      expect(result).toEqual({
        uploaded: true,
        published: false,
        uploadOperationId: 'up-only-1',
      });
      expect(calls).toEqual([
        `POST ${EDGE_API_BASE}/products/prod-2/submissions/draft/package`,
        `GET ${EDGE_API_BASE}/products/prod-2/submissions/draft/package/operations/up-only-1`,
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('publishToEdgeAddons surfaces errorCode, message, and errors when an operation fails', async () => {
    const { dir, zipPath } = makeTempZip();

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (method === 'POST' && url.endsWith('/submissions/draft/package')) {
        return new Response(null, { status: 202, headers: { Location: 'fail-op-9' } });
      }
      if (method === 'GET' && url.endsWith('/submissions/draft/package/operations/fail-op-9')) {
        return new Response(
          JSON.stringify({
            status: 'Failed',
            errorCode: 'InvalidPackage',
            message: 'Package validation error',
            errors: [{ message: 'Manifest version must be greater than current published version' }],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected call: ${method} ${url}`);
    };

    try {
      await expect(
        publishToEdgeAddons({
          productId: 'prod-3',
          clientId: 'cli-3',
          apiKey: 'key-3',
          zipPath,
          fetchImpl: mockFetch,
          sleepImpl: async () => {},
          pollIntervalMs: 1,
        }),
      ).rejects.toThrow(/InvalidPackage.*Package validation error.*Manifest version/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
