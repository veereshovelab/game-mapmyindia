import {
  MapplsClient,
  MapplsError,
  decodePolylineToLngLat,
  type LatLng,
  type PlaceSummary,
  type Suggestion,
} from '@mapplsworld/sdk';
import type { FormattedApiError, SkateCoursePreset } from '../types/app';

export const DEFAULT_API_BASE = 'https://api.mappls.world';

/** Default Bengaluru center: Church Street / Cubbon Park. */
export const DEFAULT_CENTER: LatLng = { lat: 12.9756, lng: 77.6046 };

export const SKATE_COURSES: SkateCoursePreset[] = [
  {
    id: 'church-street',
    name: 'Church Street Dash',
    neighborhood: 'CBD · MG Road',
    vibe: 'Cobblestone sidewalk, cafes & metro corridor',
    origin: { label: 'Rest House Crescent / Church St West', location: { lat: 12.9759, lng: 77.6012 } },
    destination: { label: 'Brigade Rd & Church St Junction', location: { lat: 12.9746, lng: 77.6078 } },
  },
  {
    id: 'cubbon-vidhana',
    name: 'Cubbon Park & Vidhana Run',
    neighborhood: 'Central Bengaluru',
    vibe: 'Shaded avenue past High Court & Vidhana Soudha',
    origin: { label: 'Cubbon Park Bandstand', location: { lat: 12.9742, lng: 77.5936 } },
    destination: { label: 'Vidhana Soudha East Gate', location: { lat: 12.9797, lng: 77.5924 } },
  },
  {
    id: 'indiranagar-100ft',
    name: 'Indiranagar 100 Ft Sprint',
    neighborhood: 'Indiranagar',
    vibe: 'Wide tree-lined footpath & lively storefronts',
    origin: { label: 'CMH Road Metro', location: { lat: 12.9784, lng: 77.6386 } },
    destination: { label: '12th Main, 100 Ft Rd', location: { lat: 12.9702, lng: 77.6412 } },
  },
  {
    id: 'lalbagh-loop',
    name: 'Lalbagh Glass House Glide',
    neighborhood: 'Lalbagh',
    vibe: 'Botanical garden footpath & heritage lawns',
    origin: { label: 'Lalbagh West Gate', location: { lat: 12.9498, lng: 77.5802 } },
    destination: { label: 'Lalbagh Glass House', location: { lat: 12.9507, lng: 77.5848 } },
  },
];

export const KEY_STORAGE_KEY = 'mapindia_publishable_key';
export const BASE_STORAGE_KEY = 'mapindia_api_base';
export const BEST_SCORES_STORAGE_KEY = 'nammaskate_best_scores';

export type KeyValidationResult =
  | { valid: true; key: string; warning?: string }
  | { valid: false; reason: string };

/**
 * Validates a Mappls World API key for client-side browser usage.
 * Rejects secret keys (`msk_`) so they are never used in the browser.
 */
export function validatePublishableKey(raw: string): KeyValidationResult {
  const key = raw.trim();
  if (!key) {
    return { valid: false, reason: 'Enter your publishable key (starts with mpk_).' };
  }
  if (key.startsWith('msk_')) {
    return {
      valid: false,
      reason:
        'Secret keys (msk_...) are for backend servers only and are rejected in browsers. Generate a publishable key (mpk_...) in the Mappls World Console.',
    };
  }
  if (/\s/.test(key)) {
    return { valid: false, reason: 'API key must not contain spaces or line breaks.' };
  }
  if (!key.startsWith('mpk_')) {
    return {
      valid: true,
      key,
      warning: 'Publishable keys normally start with "mpk_". Double-check your key if requests return 401.',
    };
  }
  return { valid: true, key };
}

/**
 * Reads initial publishable key and API base from Vite env variables or localStorage.
 * Never hardcodes an API key in source code.
 */
export function loadInitialCredentials(): { apiKey: string; apiBase: string; source: 'env' | 'storage' | 'none' } {
  const envKey = (import.meta.env.VITE_MAPPLS_API_KEY ?? '').trim();
  const envBase = (import.meta.env.VITE_MAPPLS_API_BASE ?? '').trim();
  const storedBase = typeof window !== 'undefined' ? (window.localStorage.getItem(BASE_STORAGE_KEY) ?? '').trim() : '';
  const apiBase = envBase || storedBase || DEFAULT_API_BASE;

  if (envKey && !envKey.startsWith('msk_')) {
    return { apiKey: envKey, apiBase, source: 'env' };
  }

  if (typeof window !== 'undefined') {
    const storedKey = (window.localStorage.getItem(KEY_STORAGE_KEY) ?? '').trim();
    if (storedKey && !storedKey.startsWith('msk_')) {
      return { apiKey: storedKey, apiBase, source: 'storage' };
    }
  }

  return { apiKey: '', apiBase, source: 'none' };
}

export function createMapplsSdkClient(apiKey: string, baseUrl: string = DEFAULT_API_BASE): MapplsClient {
  return new MapplsClient({
    apiKey,
    baseUrl: baseUrl.trim() || DEFAULT_API_BASE,
  });
}

export function formatMapplsError(err: unknown): FormattedApiError {
  if (MapplsError.is(err)) {
    return {
      code: err.code,
      message: err.message,
      status: err.status || undefined,
      requestId: err.requestId,
    };
  }
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (typeof rec.code === 'string' && typeof rec.message === 'string') {
      return {
        code: rec.code,
        message: rec.message,
        status: typeof rec.status === 'number' ? rec.status : undefined,
      };
    }
    if (err instanceof Error) {
      return { code: 'client_error', message: err.message };
    }
  }
  return { code: 'unknown_error', message: String(err) };
}

export function extractPlaceSuggestions(items: Suggestion[]): PlaceSummary[] {
  const out: PlaceSummary[] = [];
  for (const item of items) {
    if (item.type === 'place' || item.type === 'pin') {
      out.push(item.place);
    }
  }
  return out;
}

export function decodeRouteCoordinates(geometry: string): [number, number][] {
  return decodePolylineToLngLat(geometry, 6);
}

export function formatRaceTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const rem = (s % 60).toFixed(1).padStart(4, '0');
  return `${mins}:${rem}`;
}

export function getConsoleOriginPattern(origin: string): string {
  try {
    const url = new URL(origin);
    return url.origin;
  } catch {
    return origin;
  }
}
