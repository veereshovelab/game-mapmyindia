/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MAPPLS_API_KEY?: string;
  readonly VITE_MAPPLS_API_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
