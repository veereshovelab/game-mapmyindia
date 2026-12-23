import type { LatLng, PlaceSummary } from '@mapplsworld/sdk';

export type ViewMode = '3d' | '2d';

export type QualitySetting = 'auto' | 'low' | 'medium' | 'high' | 'ultra';
export type QualityTier = 'low' | 'medium' | 'high' | 'ultra';
export type LightingMode = 'day' | 'dawn' | 'noon' | 'sunset' | 'night' | 'real';
export type WeatherMode = 'clear' | 'fair' | 'haze' | 'overcast' | 'rain';
export type SkateCameraMode = 'pov' | 'chase';

export type GameStatus = 'menu' | 'loading_route' | 'ready' | 'playing' | 'paused' | 'finished';

export type SkateCoursePreset = {
  id: string;
  name: string;
  neighborhood: string;
  vibe: string;
  origin: { label: string; location: LatLng };
  destination: { label: string; location: LatLng };
};

export type FormattedApiError = {
  code: string;
  message: string;
  status?: number;
  requestId?: string;
};

export type SkateItemKind = 'coin' | 'pedestrian' | 'pothole' | 'cone' | 'bump' | 'car';

export type SkateVehicleKind =
  | 'vehicle.sedan'
  | 'vehicle.auto'
  | 'vehicle.truck'
  | 'vehicle.motorcycle';

export type SkateEntity = {
  id: string;
  kind: SkateItemKind;
  distanceM: number;
  lateralM: number;
  lng: number;
  lat: number;
  heading: number;
  rotationDeg?: number;
  scale?: number;
  vehicleKind?: SkateVehicleKind;
  speedMps?: number;
  collected?: boolean;
  resolved?: boolean;
};

export type SkateTrack = {
  title: string;
  points: [number, number][];
  cumDistM: number[];
  headingsDeg: number[];
  totalLengthM: number;
  entities: SkateEntity[];
};

export type SkateHudState = {
  score: number;
  dollars: number;
  combo: number;
  maxCombo: number;
  speedKmh: number;
  boost: number;
  progressM: number;
  totalLengthM: number;
  elapsedS: number;
  coinsCollected: number;
  totalCoins: number;
  potholesHit: number;
  tricksLanded: number;
  airborne: boolean;
  lastEventText: string | null;
};

export type LiveStats3D = {
  activeTier: QualityTier;
  reason: 'initial' | 'auto' | 'manual';
  fps: number;
  memoryMB: number;
  struggling: boolean;
  sceneStatus: 'live' | 'unavailable' | 'loading';
  sceneDetail?: 'overview' | 'detailed' | 'partial' | 'coarse' | 'none';
};

export type CustomStop = {
  label: string;
  location: LatLng;
  place?: PlaceSummary;
};
