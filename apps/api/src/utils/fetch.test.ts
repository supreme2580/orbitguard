/**
 * orbitFetch contract tests.
 *
 * The wrapper must (a) call the runtime's native fetch unchanged and
 * (b) fail closed with a clear error when no fetch exists. These tests also
 * document the explicitly typed surface the API relies on, so a broken
 * ambient Response type in some build environment can never silently change
 * request behavior.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { orbitFetch } from './fetch';

describe('orbitFetch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('calls the runtime fetch with the same url and init, returning the typed surface', async () => {
    const fakeFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: (name: string) => (name === 'content-type' ? 'application/json' : null) },
      text: async () => '{"city":"Lagos"}',
      json: async () => ({ city: 'Lagos' }),
      body: null,
    }));
    vi.stubGlobal('fetch', fakeFetch);

    const init = {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'error' as const,
      signal: undefined,
    };
    const response = await orbitFetch('https://example.test/weather?city=Lagos', init);

    // Native fetch receives exactly what we pass — no rewriting.
    expect(fakeFetch).toHaveBeenCalledWith('https://example.test/weather?city=Lagos', init);
    expect(response.ok).toBe(true);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.text()).toBe('{"city":"Lagos"}');
    expect(await response.json()).toEqual({ city: 'Lagos' });
  });

  it('passes a streaming body reader through to callers', async () => {
    const chunks = [new Uint8Array([104, 105]), null];
    let reads = 0;
    const fakeFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => '',
      json: async () => ({}),
      body: {
        getReader: () => ({
          read: async () => {
            const value = chunks[reads];
            reads += 1;
            return { done: value === null, value: value ?? undefined };
          },
          releaseLock: () => undefined,
        }),
      },
    }));
    vi.stubGlobal('fetch', fakeFetch);

    const response = await orbitFetch('https://example.test/stream');
    const reader = response.body?.getReader();
    expect(reader).toBeDefined();
    const first = await reader!.read();
    expect(new TextDecoder().decode(first.value)).toBe('hi');
    const second = await reader!.read();
    expect(second.done).toBe(true);
  });

  it('fails closed with a clear error when the runtime has no fetch', async () => {
    vi.stubGlobal('fetch', undefined);
    await expect(orbitFetch('https://example.test')).rejects.toThrow(
      'fetch is not available in this runtime'
    );
  });
});
