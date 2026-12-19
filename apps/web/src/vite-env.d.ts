/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Public API base URL for the OrbitGuard backend, including the `/api`
   * suffix (e.g. `https://orbitguard-theta.vercel.app/api`).
   *
   * When unset, the frontend uses same-origin `/api` — in local development
   * the Vite dev server proxies that to `http://localhost:4000`. Production
   * builds pick the value up from `apps/web/.env.production` (committed; it
   * is a public URL, not a secret — it ships inside the bundle).
   */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
