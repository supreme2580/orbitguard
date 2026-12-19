/**
 * Explicitly typed fetch surface for the OrbitGuard API.
 *
 * WHY THIS EXISTS
 * ---------------
 * The API build must not depend on ambient DOM/undici type resolution.
 * In some build environments (observed in Vercel remote builds), the global
 * `Response` type resolves to an EMPTY type because @types/node declares it
 * behind a guard:
 *
 *   type _Response = typeof globalThis extends { onmessage: any } ? {} : undici.Response;
 *   interface Response extends _Response {}
 *
 * When anything in the compilation scope contributes a global `onmessage`,
 * `_Response` collapses to `{}` and every `response.ok` / `.status` /
 * `.text()` / `.json()` / `.body` usage fails to compile — even though the
 * runtime `fetch` works perfectly.
 *
 * This module types exactly the fetch surface OrbitGuard uses and resolves
 * `fetch` from `globalThis` with an explicit cast, so compilation is
 * identical in every environment.
 *
 * TYPE-LEVEL ONLY: at runtime this calls the platform's native `fetch`
 * unchanged — same URLs, methods, headers, bodies, signals, and redirect
 * behavior. No request semantics or payment security boundaries are altered.
 */

export interface FetchLikeBodyReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  releaseLock(): void;
}

/** The response body surface OrbitGuard uses (streaming reads for SSE/MCP). */
export interface FetchLikeBody {
  getReader(): FetchLikeBodyReader;
}

export interface FetchLikeResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: {
    get(name: string): string | null;
  };
  text(): Promise<string>;
  json(): Promise<unknown>;
  readonly body?: FetchLikeBody | null;
}

export interface FetchLikeInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  redirect?: 'error' | 'follow' | 'manual';
  /**
   * AbortSignal (or compatible). Typed as `unknown` so callers can pass the
   * runtime signal without depending on ambient DOM/undici signal types.
   */
  signal?: unknown;
}

type FetchLikeFn = (url: string, init?: FetchLikeInit) => Promise<FetchLikeResponse>;

/**
 * Call the runtime's native `fetch` through an explicitly typed surface.
 * Throws a clear error if the runtime provides no `fetch` (Node 18+ always
 * does; this is a fail-closed guard, never a silent downgrade).
 */
export async function orbitFetch(
  url: string,
  init?: FetchLikeInit
): Promise<FetchLikeResponse> {
  const globals = globalThis as unknown as { fetch?: FetchLikeFn };
  if (typeof globals.fetch !== 'function') {
    throw new Error('fetch is not available in this runtime');
  }
  return globals.fetch(url, init);
}
