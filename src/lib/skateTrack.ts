import { bearingDeg, distanceM } from '@mapplsworld/sdk';
import type { SkateEntity, SkateItemKind, SkateTrack, SkateVehicleKind } from '../types/app';

export const FOOTPATH_HALF_WIDTH_M = 5.5;
const METRES_PER_DEG_LAT = 111320;

/**
 * Offsets a `(lng, lat)` coordinate laterally (metres right of `headingDeg`).
 */
export function offsetLateral(
  lng: number,
  lat: number,
  headingDeg: number,
  lateralM: number,
): { lng: number; lat: number } {
  if (Math.abs(lateralM) < 0.001) return { lng, lat };
  const perpRad = ((headingDeg + 90) * Math.PI) / 180;
  const dNorthM = Math.cos(perpRad) * lateralM;
  const dEastM = Math.sin(perpRad) * lateralM;
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  return {
    lat: lat + dNorthM / METRES_PER_DEG_LAT,
    lng: lng + dEastM / (METRES_PER_DEG_LAT * cosLat),
  };
}

/**
 * Builds a continuous skateable footpath/road track from `[lng, lat][]` route points,
 * placing randomized potholes across the road along with coins and obstacles.
 */
export function buildSkateTrack(
  title: string,
  rawPoints: [number, number][],
  rng: () => number = Math.random,
): SkateTrack {
  const points: [number, number][] = [];
  for (const pt of rawPoints) {
    if (points.length === 0) {
      points.push(pt);
      continue;
    }
    const prev = points[points.length - 1];
    const dist = distanceM({ lat: prev[1], lng: prev[0] }, { lat: pt[1], lng: pt[0] });
    if (dist >= 0.5) {
      points.push(pt);
    }
  }

  if (points.length < 2) {
    throw new Error('Route must contain at least two distinct points to skate.');
  }

  const cumDistM: number[] = [0];
  const headingsDeg: number[] = [];

  for (let i = 0; i < points.length - 1; i++) {
    const a = { lat: points[i][1], lng: points[i][0] };
    const b = { lat: points[i + 1][1], lng: points[i + 1][0] };
    const segLen = distanceM(a, b);
    cumDistM.push(cumDistM[i] + segLen);
    headingsDeg.push(bearingDeg(a, b));
  }
  headingsDeg.push(headingsDeg[headingsDeg.length - 1]);

  const totalLengthM = cumDistM[cumDistM.length - 1];
  const trackBase: SkateTrack = {
    title,
    points,
    cumDistM,
    headingsDeg,
    totalLengthM,
    entities: [],
  };

  const entities = populateRoadEntities(trackBase, rng);
  return { ...trackBase, entities };
}

/**
 * Samples `(lng, lat)` and heading at `distanceM` along the track, offset laterally by `lateralM`.
 */
export function sampleTrackAt(
  track: Pick<SkateTrack, 'points' | 'cumDistM' | 'headingsDeg' | 'totalLengthM'>,
  distM: number,
  lateralM: number = 0,
): { lng: number; lat: number; heading: number } {
  const clamped = Math.max(0, Math.min(track.totalLengthM, distM));
  const { points, cumDistM, headingsDeg } = track;

  let idx = 0;
  let lo = 0;
  let hi = cumDistM.length - 2;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cumDistM[mid] <= clamped && clamped <= cumDistM[mid + 1]) {
      idx = mid;
      break;
    }
    if (cumDistM[mid] < clamped) lo = mid + 1;
    else hi = mid - 1;
  }

  const segStart = cumDistM[idx];
  const segEnd = cumDistM[idx + 1];
  const span = Math.max(0.001, segEnd - segStart);
  const t = Math.max(0, Math.min(1, (clamped - segStart) / span));

  const p0 = points[idx];
  const p1 = points[idx + 1];
  const baseLng = p0[0] + (p1[0] - p0[0]) * t;
  const baseLat = p0[1] + (p1[1] - p0[1]) * t;
  const heading = headingsDeg[idx];

  const shifted = offsetLateral(baseLng, baseLat, heading, lateralM);
  return { lng: shifted.lng, lat: shifted.lat, heading };
}

/**
 * Randomly scatters potholes (with random road lateral position, spacing, yaw, and scale)
 * along with coins, cones, bumps, and pedestrians across the road.
 */
function populateRoadEntities(
  track: Pick<SkateTrack, 'points' | 'cumDistM' | 'headingsDeg' | 'totalLengthM'>,
  rng: () => number,
): SkateEntity[] {
  const entities: SkateEntity[] = [];
  const maxRoadLateral = 3.9;
  const obstacleKinds: SkateItemKind[] = ['cone', 'bump'];

  // 1. Randomly spread sparse potholes across the asphalt road surface
  let potDist = 30 + rng() * 20;
  let potIdx = 0;
  while (potDist < track.totalLengthM - 20) {
    const potLat = (rng() * 2 - 1) * maxRoadLateral;
    const potSample = sampleTrackAt(track, potDist, potLat);
    entities.push({
      id: `pothole-${potIdx}`,
      kind: 'pothole',
      distanceM: potDist,
      lateralM: potLat,
      lng: potSample.lng,
      lat: potSample.lat,
      heading: potSample.heading,
      rotationDeg: rng() * 360,
      scale: 0.58 + rng() * 0.55,
      collected: false,
    });
    potIdx++;

    // Sparse random spacing (28m–60m apart) so potholes feel natural and uncluttered
    potDist += 28 + rng() * 32;
  }

  // 2. Spawn oncoming 3D road traffic vehicles along the course
  const carKinds: SkateVehicleKind[] = [
    'vehicle.sedan',
    'vehicle.auto',
    'vehicle.motorcycle',
    'vehicle.sedan',
    'vehicle.truck',
  ];
  let carDist = 90 + rng() * 35;
  let carIdx = 0;
  while (carDist < track.totalLengthM - 35) {
    const carLat = (rng() * 2 - 1) * 2.8;
    const carSample = sampleTrackAt(track, carDist, carLat);
    const vehicleKind = carKinds[Math.floor(rng() * carKinds.length)];
    entities.push({
      id: `car-${carIdx}`,
      kind: 'car',
      distanceM: carDist,
      lateralM: carLat,
      lng: carSample.lng,
      lat: carSample.lat,
      heading: (carSample.heading + 180) % 360,
      vehicleKind,
      speedMps: 7 + rng() * 4.5,
      resolved: false,
    });
    carIdx++;
    carDist += 70 + rng() * 45;
  }

  // 3. Scatter coins & obstacles avoiding direct overlap with potholes
  const lanes = [-3.8, 0, 3.8];
  let stepIdx = 0;
  for (let d = 30; d < track.totalLengthM - 26; d += 22) {
    const lanePick = lanes[Math.floor(rng() * lanes.length)];
    const sample = sampleTrackAt(track, d, lanePick);
    entities.push({
      id: `coin-${stepIdx}`,
      kind: 'coin',
      distanceM: d,
      lateralM: lanePick,
      lng: sample.lng,
      lat: sample.lat,
      heading: sample.heading,
      collected: false,
    });

    if (stepIdx % 2 === 1) {
      const obsDist = d + 9 + rng() * 6;
      if (obsDist < track.totalLengthM - 24) {
        const obsLane = (rng() * 2 - 1) * (maxRoadLateral - 0.6);
        const overlapsPothole = entities.some(
          (e) =>
            e.kind === 'pothole' &&
            Math.abs(e.distanceM - obsDist) < 3.5 &&
            Math.abs(e.lateralM - obsLane) < 2.8,
        );
        if (!overlapsPothole) {
          const kind: SkateItemKind =
            rng() < 0.45 ? 'pedestrian' : obstacleKinds[Math.floor(rng() * obstacleKinds.length)];
          const obsSample = sampleTrackAt(track, obsDist, obsLane);
          entities.push({
            id: `obs-${stepIdx}`,
            kind,
            distanceM: obsDist,
            lateralM: obsLane,
            lng: obsSample.lng,
            lat: obsSample.lat,
            heading: (obsSample.heading + 180) % 360,
            resolved: false,
          });
        }
      }
    }

    stepIdx++;
  }

  return entities;
}

/**
 * Shortest angular difference in degrees (-180..180) for smooth camera turns.
 */
export function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}
