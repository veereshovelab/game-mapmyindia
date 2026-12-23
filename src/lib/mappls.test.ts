import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { MapplsError, encodePolyline, type Suggestion } from '@mapplsworld/sdk';
import {
  SKATE_COURSES,
  decodeRouteCoordinates,
  extractPlaceSuggestions,
  formatMapplsError,
  formatRaceTime,
  getConsoleOriginPattern,
  validatePublishableKey,
} from './mappls';
import { normalizeGlbModel, projectGeoToCameraLocal } from './modelUtils';
import { CAR_HIT_SFX_URL, POTHOLE_SFX_URL, playCarLaunchSfx, playPotholeHitSfx, unlockGameAudio } from './soundEffects';
import { buildSkateTrack, offsetLateral, sampleTrackAt, shortestAngleDelta } from './skateTrack';

describe('validatePublishableKey', () => {
  it('rejects empty keys', () => {
    expect(validatePublishableKey('   ').valid).toBe(false);
  });

  it('rejects secret keys starting with msk_', () => {
    const res = validatePublishableKey('msk_live_secret_123');
    expect(res.valid).toBe(false);
    if (!res.valid) {
      expect(res.reason).toContain('msk_');
      expect(res.reason).toContain('mpk_');
    }
  });

  it('accepts publishable keys starting with mpk_', () => {
    expect(validatePublishableKey('  mpk_test_abc123  ')).toEqual({
      valid: true,
      key: 'mpk_test_abc123',
    });
  });
});

describe('mappls helpers', () => {
  it('keeps only place and pin suggestions', () => {
    const placeA = {
      id: 'MP1',
      pin: 'ABC123',
      digipin: '39J-438-TJC7',
      kind: 'poi' as const,
      name: 'Church Street',
      location: { lat: 12.9756, lng: 77.6046 },
      address: { formatted: 'Bengaluru' },
    };
    const suggestions: Suggestion[] = [
      { type: 'category', category: 'food.cafe', label: 'Cafes' },
      { type: 'place', place: placeA, highlight: [[0, 6]] },
      { type: 'query', text: 'church street' },
    ];
    expect(extractPlaceSuggestions(suggestions)).toEqual([placeA]);
  });

  it('extracts code and message from MapplsError', () => {
    const err = new MapplsError('forbidden', 'This key is not allowed for this origin.', {
      status: 403,
      requestId: 'req_123',
    });
    expect(formatMapplsError(err)).toEqual({
      code: 'forbidden',
      message: 'This key is not allowed for this origin.',
      status: 403,
      requestId: 'req_123',
    });
  });

  it('formats race time and console origins', () => {
    expect(formatRaceTime(64.2)).toBe('1:04.2');
    expect(formatRaceTime(5.1)).toBe('0:05.1');
    expect(getConsoleOriginPattern('http://localhost:5173/game')).toBe('http://localhost:5173');
  });

  it('decodes precision-6 polylines for skate tracks', () => {
    const encoded = encodePolyline(
      [
        { lat: 12.9759, lng: 77.6012 },
        { lat: 12.9746, lng: 77.6078 },
      ],
      6,
    );
    const coords = decodeRouteCoordinates(encoded);
    expect(coords).toHaveLength(2);
    expect(coords[0][0]).toBeCloseTo(77.6012, 4);
    expect(coords[1][1]).toBeCloseTo(12.9746, 4);
  });

  it('includes 4 curated Bengaluru footpath skate courses', () => {
    expect(SKATE_COURSES).toHaveLength(4);
    for (const c of SKATE_COURSES) {
      expect(c.origin.location.lat).toBeGreaterThan(12);
      expect(c.destination.location.lng).toBeGreaterThan(77);
    }
  });
});

describe('skateTrack physics & geometry', () => {
  it('builds a track with random road potholes, yaw, scale, and coins', () => {
    const pts: [number, number][] = [
      [77.6012, 12.9759],
      [77.6045, 12.9752],
      [77.6078, 12.9746],
    ];
    const trackA = buildSkateTrack('Church Street Run A', pts);
    const trackB = buildSkateTrack('Church Street Run B', pts);

    expect(trackA.totalLengthM).toBeGreaterThan(600);
    expect(trackA.entities.some((e) => e.kind === 'coin')).toBe(true);

    const potholesA = trackA.entities.filter((e) => e.kind === 'pothole');
    const potholesB = trackB.entities.filter((e) => e.kind === 'pothole');
    const carsA = trackA.entities.filter((e) => e.kind === 'car');
    expect(potholesA.length).toBeGreaterThan(10);
    expect(potholesA.length).toBeLessThan(30);
    expect(carsA.length).toBeGreaterThan(3);
    for (const car of carsA) {
      expect(['vehicle.sedan', 'vehicle.auto', 'vehicle.truck', 'vehicle.motorcycle']).toContain(
        car.vehicleKind,
      );
      expect(car.speedMps).toBeGreaterThanOrEqual(7);
    }
    for (const pot of potholesA) {
      expect(pot.rotationDeg).toBeGreaterThanOrEqual(0);
      expect(pot.rotationDeg).toBeLessThanOrEqual(360);
      expect(pot.scale).toBeGreaterThanOrEqual(0.55);
      expect(pot.scale).toBeLessThanOrEqual(1.15);
      expect(Math.abs(pot.lateralM)).toBeLessThanOrEqual(3.95);
    }

    // Two runs should produce distinct random pothole coordinates
    const coordsA = potholesA.slice(0, 5).map((p) => p.distanceM.toFixed(3)).join(',');
    const coordsB = potholesB.slice(0, 5).map((p) => p.distanceM.toFixed(3)).join(',');
    expect(coordsA).not.toEqual(coordsB);
  });

  it('samples track position and applies lateral footpath offset', () => {
    const track = buildSkateTrack('Line', [
      [77.6, 12.97],
      [77.6, 12.975],
    ]);
    const center = sampleTrackAt(track, 100, 0);
    const rightSide = sampleTrackAt(track, 100, 4);
    expect(center.heading).toBeCloseTo(0, 1);
    expect(rightSide.lng).toBeGreaterThan(center.lng);
    expect(Math.abs(rightSide.lat - center.lat)).toBeLessThan(0.00001);
  });

  it('offsets laterally perpendicular to heading and wraps angle deltas', () => {
    const shifted = offsetLateral(77.6, 12.97, 90, 10);
    expect(shifted.lat).toBeLessThan(12.97);
    expect(shortestAngleDelta(350, 10)).toBeCloseTo(20, 5);
    expect(shortestAngleDelta(10, 350)).toBeCloseTo(-20, 5);
  });

  it('normalizes Three.js GLB meshes to exact height/length and base Y', () => {
    const board = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 1));
    const normBoard = normalizeGlbModel(board, {
      fitAxis: 'length',
      targetMeters: 1.0,
      targetBaseY: 0,
      alignLongestToZ: true,
    });
    expect(normBoard.size.z).toBeCloseTo(1.0, 2);
    expect(normBoard.topY).toBeGreaterThan(0);

    const char = new THREE.Mesh(new THREE.BoxGeometry(2, 10, 2));
    const normChar = normalizeGlbModel(char, {
      fitAxis: 'height',
      targetMeters: 1.72,
      targetBaseY: normBoard.topY,
    });
    expect(normChar.size.y).toBeCloseTo(1.72, 2);
    expect(normChar.topY).toBeCloseTo(normBoard.topY + 1.72, 2);
  });

  it('flattens pothole slab and aligns its top rim flush with the road surface', () => {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(2, 0.5, 2));
    const normPot = normalizeGlbModel(slab, {
      fitAxis: 'length',
      targetMeters: 2.35,
      scaleYFactor: 0.25,
      alignTopToY: 0.015,
    });
    expect(normPot.topY).toBeCloseTo(0.015, 3);
    expect(normPot.size.y).toBeLessThan(0.2);
  });

  it('projects pothole geo coordinates accurately into 3rd-person camera space', () => {
    // Camera at (77.6, 12.97) facing North (0 deg), 4.2m behind skater
    // Target ~20m north should be aheadM ~ 20, x ~ 0, z = 4.2 - 20 = -15.8
    const targetLat = 12.97 + 20 / 111320;
    const proj = projectGeoToCameraLocal(77.6, targetLat, 77.6, 12.97, 0, 4.2);
    expect(proj.x).toBeCloseTo(0, 2);
    expect(proj.aheadM).toBeCloseTo(20, 1);
    expect(proj.z).toBeCloseTo(4.2 - 20, 1);
  });

  it('provides pothole & car-hit SFX paths and safe playback helpers outside browser DOM', () => {
    expect(POTHOLE_SFX_URL).toBe('/sfx/pothole-hit.mp3');
    expect(CAR_HIT_SFX_URL).toBe('/sfx/car-hit.mp3');
    expect(() => unlockGameAudio()).not.toThrow();
    expect(() => playPotholeHitSfx(false)).not.toThrow();
    expect(() => playPotholeHitSfx(true)).not.toThrow();
    expect(() => playCarLaunchSfx(false)).not.toThrow();
    expect(() => playCarLaunchSfx(true)).not.toThrow();
  });
});
