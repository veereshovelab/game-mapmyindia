import { useCallback, useEffect, useRef, useState } from 'react';
import type { Figure, ImmersiveView } from '@mapplsworld/immersive';
import type { LatLng } from '@mapplsworld/sdk';
import { DEFAULT_CENTER } from '../lib/mappls';
import { FOOTPATH_HALF_WIDTH_M, sampleTrackAt, shortestAngleDelta } from '../lib/skateTrack';
import { playCarLaunchSfx, playPotholeHitSfx, unlockGameAudio } from '../lib/soundEffects';
import {
  CHASE_CAM_BACK_M,
  CHASE_CAM_HEIGHT_M,
  CHASE_CAM_PITCH_DEG,
  Skater3DOverlay,
  type FlyingCarPose,
  type SkaterPoseFrame,
  type VisiblePothole,
} from './Skater3DOverlay';
import type {
  FormattedApiError,
  GameStatus,
  LightingMode,
  LiveStats3D,
  QualitySetting,
  QualityTier,
  SkateCameraMode,
  SkateHudState,
  SkateTrack,
  SkateVehicleKind,
  WeatherMode,
} from '../types/app';

type CarSimState = {
  id: string;
  vehicleKind: SkateVehicleKind;
  curDistM: number;
  lateralM: number;
  speedMps: number;
  state: 'driving' | 'flying' | 'done';
  airHeightM: number;
  roadAltM: number;
  lng: number;
  lat: number;
  heading: number;
  vy: number;
  vForwardMps: number;
  vSideMps: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  flyElapsedS: number;
  shownInEngine: boolean;
};

export type TouchControlState = {
  left: boolean;
  right: boolean;
  boost: boolean;
  brake: boolean;
  jumpQueued: boolean;
};

type Skate3DCanvasProps = {
  apiKey: string;
  apiBase: string;
  track: SkateTrack | null;
  gameStatus: GameStatus;
  runSeq: number;
  cameraMode: SkateCameraMode;
  characterUrl: string;
  boardUrl: string;
  quality: QualitySetting;
  lowEndMode: boolean;
  lighting: LightingMode;
  solarHour: number | null;
  weather: WeatherMode;
  soundMuted?: boolean;
  touchControlsRef: React.MutableRefObject<TouchControlState>;
  onHudUpdate: (hud: SkateHudState) => void;
  onFinishRun: (finalHud: SkateHudState) => void;
  onStatsUpdate: (stats: LiveStats3D) => void;
  onUnsupported: () => void;
  onLowerQualitySuggestion: () => void;
  onError: (err: FormattedApiError) => void;
};

function collectNearbyPotholes(
  track: SkateTrack,
  progressM: number,
  collectedIds: Set<string>,
  view: ImmersiveView | null,
  fallbackAlt: number,
): VisiblePothole[] {
  const out: VisiblePothole[] = [];
  for (const ent of track.entities) {
    if (ent.kind !== 'pothole') continue;
    if (ent.distanceM < progressM - 8 || ent.distanceM > progressM + 85) continue;
    const potAlt = view
      ? (view.roadHeightAt(ent.lng, ent.lat, { heading: ent.heading }) ?? view.groundDrawnAt(ent.lng, ent.lat))
      : fallbackAlt;
    out.push({
      id: ent.id,
      lng: ent.lng,
      lat: ent.lat,
      altM: potAlt,
      rotationDeg: ent.rotationDeg ?? 0,
      scale: ent.scale ?? 1,
      collected: collectedIds.has(ent.id),
    });
    if (out.length >= 8) break;
  }
  return out;
}

export function Skate3DCanvas({
  apiKey,
  apiBase,
  track,
  gameStatus,
  runSeq,
  cameraMode,
  characterUrl,
  boardUrl,
  quality,
  lowEndMode,
  lighting,
  solarHour,
  weather,
  soundMuted = false,
  touchControlsRef,
  onHudUpdate,
  onFinishRun,
  onStatsUpdate,
  onUnsupported,
  onLowerQualitySuggestion,
  onError,
}: Skate3DCanvasProps) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<ImmersiveView | null>(null);
  const [loadingEngine, setLoadingEngine] = useState(true);
  const [struggling, setStruggling] = useState(false);

  const keysRef = useRef<Set<string>>(new Set());
  const cameraModeRef = useRef(cameraMode);
  cameraModeRef.current = cameraMode;
  const soundMutedRef = useRef(soundMuted);
  soundMutedRef.current = soundMuted;

  const getLiveCamera = useCallback(() => {
    return viewRef.current?.getCamera() ?? null;
  }, []);

  const skaterPoseRef = useRef<SkaterPoseFrame>({
    playerLng: DEFAULT_CENTER.lng,
    playerLat: DEFAULT_CENTER.lat,
    playerRoadAltM: 0,
    jumpHeightM: 0,
    lateralVel: 0,
    speedMps: 0,
    cameraFovDeg: 62,
    cameraPitchDeg: CHASE_CAM_PITCH_DEG,
    cameraRollDeg: 0,
    airborne: false,
    shakeIntensity: 0,
    camLng: DEFAULT_CENTER.lng,
    camLat: DEFAULT_CENTER.lat,
    camAltM: CHASE_CAM_HEIGHT_M,
    camHeadingDeg: 0,
    potholes: [],
    flyingCars: [],
  });

  const callbacksRef = useRef({
    onHudUpdate,
    onFinishRun,
    onStatsUpdate,
    onUnsupported,
    onError,
  });
  callbacksRef.current = {
    onHudUpdate,
    onFinishRun,
    onStatsUpdate,
    onUnsupported,
    onError,
  };

  const simRef = useRef({
    progressM: CHASE_CAM_BACK_M + 2,
    lateralM: 0,
    lateralVel: 0,
    speedMps: 8.5,
    jumpHeightM: 0,
    jumpVel: 0,
    smoothedHeading: 0,
    score: 0,
    dollars: 0,
    combo: 1,
    maxCombo: 1,
    boost: 100,
    elapsedS: 0,
    coinsCollected: 0,
    potholesHit: 0,
    tricksLanded: 0,
    shakeTimer: 0,
    lastEventText: null as string | null,
    eventClearAt: 0,
    collectedIds: new Set<string>(),
    resolvedIds: new Set<string>(),
    cars: [] as CarSimState[],
    figuresDirty: true,
    lastHudPushMs: 0,
  });

  const effectiveQuality: QualitySetting = lowEndMode ? 'low' : quality;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      unlockGameAudio();
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        if (gameStatus === 'playing') {
          e.preventDefault();
        }
      }
      keysRef.current.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };
    const onPointerDown = () => {
      unlockGameAudio();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [gameStatus]);

  useEffect(() => {
    if (!containerRef.current || !apiKey) return;
    let cancelled = false;
    let statsTimer: number | undefined;
    let view: ImmersiveView | null = null;

    setLoadingEngine(true);
    setStruggling(false);

    import('@mapplsworld/immersive')
      .then((mod) => {
        if (cancelled || !containerRef.current) return;

        if (!mod.isSupported()) {
          setLoadingEngine(false);
          callbacksRef.current.onError({
            code: 'webgl2_unsupported',
            message: '3D Skate requires WebGL 2 with float render targets; switched to 2D view.',
          });
          callbacksRef.current.onUnsupported();
          return;
        }

        const startCenter: LatLng = DEFAULT_CENTER;
        view = new mod.ImmersiveView(containerRef.current, {
          apiKey,
          baseUrl: apiBase,
          camera: {
            lookAt: { lng: startCenter.lng, lat: startCenter.lat },
            distanceM: 520,
            heading: 30,
            pitch: -28,
          },
          quality: effectiveQuality,
          lighting,
          weather,
          controls: 'orbit',
          maxPixelRatio: lowEndMode ? 1 : 2,
          memoryCapMB: lowEndMode ? 256 : 512,
          padding: { left: 16, top: 68, right: 16, bottom: 32 },
        });
        view.setLayerVisible('life', false);

        viewRef.current = view;
        setLoadingEngine(false);

        let lastTier: QualityTier = lowEndMode ? 'low' : 'medium';
        let lastReason: 'initial' | 'auto' | 'manual' = 'initial';
        let isStrugglingNow = false;
        let latestStatus = view.getStatus();

        const pushStats = () => {
          if (!view) return;
          const st = view.getStats();
          lastTier = st.quality;
          callbacksRef.current.onStatsUpdate({
            activeTier: lastTier,
            reason: lastReason,
            fps: st.fps,
            memoryMB: st.memoryMB,
            struggling: isStrugglingNow || view.isStruggling,
            sceneStatus: latestStatus.scene,
            sceneDetail: latestStatus.sceneDetail,
          });
        };

        view.on('status', (st) => {
          latestStatus = st;
          pushStats();
        });

        view.on('quality', (ev) => {
          lastTier = ev.quality;
          lastReason = ev.reason;
          if (ev.struggling) {
            isStrugglingNow = true;
            setStruggling(true);
          }
          pushStats();
        });

        view.on('error', (ev) => {
          callbacksRef.current.onError({
            code: ev.layer ? `immersive_${ev.layer}` : 'immersive_error',
            message: ev.message,
          });
        });

        statsTimer = window.setInterval(pushStats, 1200);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadingEngine(false);
        callbacksRef.current.onError({
          code: 'immersive_load_failed',
          message: err instanceof Error ? err.message : 'Failed to load 3D engine.',
        });
      });

    return () => {
      cancelled = true;
      if (statsTimer !== undefined) window.clearInterval(statsTimer);
      if (view) {
        view.destroy();
        viewRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey, apiBase, lowEndMode]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.setQuality(effectiveQuality);
    view.setMaxPixelRatio(lowEndMode ? 1 : 2);
    if (!lowEndMode) setStruggling(false);
  }, [effectiveQuality, lowEndMode]);

  useEffect(() => {
    if (solarHour !== null) viewRef.current?.setSolarHour(solarHour);
    else viewRef.current?.setLighting(lighting);
  }, [lighting, solarHour]);

  useEffect(() => {
    viewRef.current?.setWeather(weather);
  }, [weather]);

  // Reset track & place 3D gates, footpath track line, hazards, and collectibles
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    view.clearLines('skate-');
    view.clearGates();
    view.clearMarkers('hazard-');
    view.setGameVehicle(null);
    view.setFigures(null);

    if (!track) return;

    const totalCoins = track.entities.filter((e) => e.kind === 'coin').length;
    const startProgress = CHASE_CAM_BACK_M + 2;
    const startSample = sampleTrackAt(track, startProgress, 0);
    const camStartSample = sampleTrackAt(track, 2, 0);
    const finishSample = sampleTrackAt(track, Math.max(12, track.totalLengthM - 8), 0);
    const emptySet = new Set<string>();

    simRef.current = {
      progressM: startProgress,
      lateralM: 0,
      lateralVel: 0,
      speedMps: 8.5,
      jumpHeightM: 0,
      jumpVel: 0,
      smoothedHeading: startSample.heading,
      score: 0,
      dollars: 0,
      combo: 1,
      maxCombo: 1,
      boost: 100,
      elapsedS: 0,
      coinsCollected: 0,
      potholesHit: 0,
      tricksLanded: 0,
      shakeTimer: 0,
      lastEventText: null,
      eventClearAt: 0,
      collectedIds: emptySet,
      resolvedIds: new Set(),
      cars: track.entities
        .filter((e) => e.kind === 'car')
        .map((e) => ({
          id: e.id,
          vehicleKind: e.vehicleKind ?? 'vehicle.sedan',
          curDistM: e.distanceM,
          lateralM: e.lateralM,
          speedMps: e.speedMps ?? 8.5,
          state: 'driving' as const,
          airHeightM: 0,
          roadAltM: 0,
          lng: e.lng,
          lat: e.lat,
          heading: e.heading,
          vy: 0,
          vForwardMps: 0,
          vSideMps: 0,
          rotX: 0,
          rotY: 0,
          rotZ: 0,
          spinX: 0,
          spinY: 0,
          spinZ: 0,
          flyElapsedS: 0,
          shownInEngine: false,
        })),
      figuresDirty: true,
      lastHudPushMs: 0,
    };

    const camRoadStartAlt =
      view.roadHeightAt(camStartSample.lng, camStartSample.lat, { heading: startSample.heading }) ??
      view.groundDrawnAt(camStartSample.lng, camStartSample.lat);
    const playerRoadStartAlt =
      view.roadHeightAt(startSample.lng, startSample.lat, { heading: startSample.heading }) ??
      view.groundDrawnAt(startSample.lng, startSample.lat);

    skaterPoseRef.current = {
      playerLng: startSample.lng,
      playerLat: startSample.lat,
      playerRoadAltM: playerRoadStartAlt,
      jumpHeightM: 0,
      lateralVel: 0,
      speedMps: 0,
      cameraFovDeg: 62,
      cameraPitchDeg: CHASE_CAM_PITCH_DEG,
      cameraRollDeg: 0,
      airborne: false,
      shakeIntensity: 0,
      camLng: camStartSample.lng,
      camLat: camStartSample.lat,
      camAltM: camRoadStartAlt + CHASE_CAM_HEIGHT_M,
      camHeadingDeg: startSample.heading,
      potholes: collectNearbyPotholes(track, startProgress, emptySet, view, camRoadStartAlt),
      flyingCars: [],
    };

    view.addLine('skate-path', track.points, {
      color: '#0ea5e9',
      widthPx: 3,
      opacity: 0.28,
      onTop: true,
    });

    view.addGate({
      id: 'gate-start',
      position: { lng: startSample.lng, lat: startSample.lat },
      heading: startSample.heading,
      widthM: 10,
      kind: 'start',
    });

    view.addGate({
      id: 'gate-finish',
      position: { lng: finishSample.lng, lat: finishSample.lat },
      heading: finishSample.heading,
      widthM: 10,
      kind: 'finish',
    });

    for (const ent of track.entities) {
      if (ent.kind === 'cone' || ent.kind === 'bump') {
        view.addMarker({
          id: `hazard-${ent.id}`,
          position: [ent.lng, ent.lat],
          kind: 'hazard',
          icon: ent.kind === 'bump' ? 'bump' : 'warning',
        });
      }
    }

    const initialFigs: Figure[] = [];
    for (const ent of track.entities) {
      if (ent.kind === 'coin') {
        initialFigs.push({
          id: ent.id,
          kind: 'post',
          position: { lng: ent.lng, lat: ent.lat },
          heading: ent.heading,
          tone: 2,
        });
      } else if (ent.kind === 'pedestrian') {
        initialFigs.push({
          id: ent.id,
          kind: 'person',
          position: { lng: ent.lng, lat: ent.lat },
          heading: ent.heading,
        });
      }
    }
    view.setFigures(initialFigs);

    view.setCamera(
      {
        position: {
          lng: camStartSample.lng,
          lat: camStartSample.lat,
          altitudeM: camRoadStartAlt + CHASE_CAM_HEIGHT_M,
          altitudeRef: 'sea',
        },
        heading: startSample.heading,
        pitch: CHASE_CAM_PITCH_DEG,
        roll: 0,
        fovDeg: 62,
      },
      { animate: false },
    );

    callbacksRef.current.onHudUpdate({
      score: 0,
      dollars: 0,
      combo: 1,
      maxCombo: 1,
      speedKmh: 0,
      boost: 100,
      progressM: 0,
      totalLengthM: track.totalLengthM,
      elapsedS: 0,
      coinsCollected: 0,
      totalCoins,
      potholesHit: 0,
      tricksLanded: 0,
      airborne: false,
      lastEventText: null,
    });
  }, [track, runSeq]);

  // Main 60fps Footpath Skate Simulation Loop
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !track) return;

    if (gameStatus !== 'playing') {
      view.setCollision(true);
      if (shellRef.current) shellRef.current.style.transform = '';
      return;
    }

    view.setCollision(false);
    let rafId = 0;
    let lastTs = performance.now();
    const totalCoins = track.entities.filter((e) => e.kind === 'coin').length;

    const rebuildFigures = () => {
      const figs: Figure[] = [];
      for (const ent of track.entities) {
        if (ent.kind === 'coin' && !simRef.current.collectedIds.has(ent.id)) {
          figs.push({
            id: ent.id,
            kind: 'post',
            position: { lng: ent.lng, lat: ent.lat },
            heading: ent.heading,
            tone: 2,
          });
        } else if (ent.kind === 'pedestrian') {
          figs.push({
            id: ent.id,
            kind: 'person',
            position: { lng: ent.lng, lat: ent.lat },
            heading: ent.heading,
          });
        }
      }
      view.setFigures(figs);
    };

    const emitHud = (nowMs: number, force = false) => {
      const s = simRef.current;
      if (!force && nowMs - s.lastHudPushMs < 75) return;
      s.lastHudPushMs = nowMs;
      if (s.lastEventText && nowMs > s.eventClearAt) {
        s.lastEventText = null;
      }
      callbacksRef.current.onHudUpdate({
        score: Math.round(s.score),
        dollars: s.dollars,
        combo: s.combo,
        maxCombo: s.maxCombo,
        speedKmh: Math.round(s.speedMps * 3.6),
        boost: Math.round(s.boost),
        progressM: s.progressM,
        totalLengthM: track.totalLengthM,
        elapsedS: s.elapsedS,
        coinsCollected: s.coinsCollected,
        totalCoins,
        potholesHit: s.potholesHit,
        tricksLanded: s.tricksLanded,
        airborne: s.jumpHeightM > 0.05,
        lastEventText: s.lastEventText,
      });
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const s = simRef.current;
      const keys = keysRef.current;
      const touch = touchControlsRef.current;

      const steerLeft = keys.has('ArrowLeft') || keys.has('KeyA') || touch.left;
      const steerRight = keys.has('ArrowRight') || keys.has('KeyD') || touch.right;
      const pushAccel = keys.has('ArrowUp') || keys.has('KeyW');
      const brake = keys.has('ArrowDown') || keys.has('KeyS') || touch.brake;
      const wantBoost = (keys.has('ShiftLeft') || keys.has('ShiftRight') || touch.boost) && s.boost > 2;
      const wantJump = keys.has('Space') || touch.jumpQueued;
      touch.jumpQueued = false;

      let targetSpeed = 9.5;
      if (brake) targetSpeed = 4.0;
      else if (wantBoost) {
        targetSpeed = 18.0;
        s.boost = Math.max(0, s.boost - 28 * dt);
      } else if (pushAccel) {
        targetSpeed = 13.0;
      }

      if (!wantBoost) {
        s.boost = Math.min(100, s.boost + 4 * dt);
      }

      s.speedMps += (targetSpeed - s.speedMps) * Math.min(1, dt * 4.5);
      const prevProgressM = s.progressM;
      s.progressM += s.speedMps * dt;
      s.elapsedS += dt;
      s.score += s.speedMps * dt * 1.5;

      const steerInput = (steerRight ? 1 : 0) - (steerLeft ? 1 : 0);
      const targetLatVel = steerInput * 6.8;
      s.lateralVel += (targetLatVel - s.lateralVel) * Math.min(1, dt * 10);
      s.lateralM = Math.max(
        -FOOTPATH_HALF_WIDTH_M,
        Math.min(FOOTPATH_HALF_WIDTH_M, s.lateralM + s.lateralVel * dt),
      );
      if (Math.abs(s.lateralM) >= FOOTPATH_HALF_WIDTH_M - 0.01) {
        s.lateralVel *= 0.2;
      }

      if (wantJump && s.jumpHeightM <= 0.001) {
        s.jumpVel = 5.8;
      }
      if (s.jumpHeightM > 0 || s.jumpVel > 0) {
        s.jumpHeightM += s.jumpVel * dt;
        s.jumpVel -= 14.5 * dt;
        if (s.jumpHeightM <= 0) {
          s.jumpHeightM = 0;
          s.jumpVel = 0;
        }
      }

      if (s.shakeTimer > 0) {
        s.shakeTimer = Math.max(0, s.shakeTimer - dt);
      }

      for (const ent of track.entities) {
        const dDist = Math.abs(ent.distanceM - s.progressM);
        if (dDist > 3.2) continue;
        const dLat = Math.abs(ent.lateralM - s.lateralM);

        if (ent.kind === 'coin' && !s.collectedIds.has(ent.id)) {
          if (dDist <= 3.0 && dLat <= 2.3) {
            s.collectedIds.add(ent.id);
            s.coinsCollected += 1;
            s.combo = Math.min(10, s.combo + 1);
            s.maxCombo = Math.max(s.maxCombo, s.combo);
            s.boost = Math.min(100, s.boost + 18);
            const pts = 100 * s.combo;
            s.score += pts;
            s.lastEventText = `Coin +${pts} (${s.combo}x)`;
            s.eventClearAt = now + 1300;
            s.figuresDirty = true;
          }
        } else if (ent.kind === 'pothole' && !s.collectedIds.has(ent.id)) {
          // Hitting a road pothole awards Dollars ($) and shakes the screen!
          const potScale = ent.scale ?? 1;
          if (dDist <= 2.2 * potScale && dLat <= 1.8 * potScale) {
            s.collectedIds.add(ent.id);
            s.potholesHit += 1;
            const earned = 50 * s.combo;
            s.dollars += earned;
            s.score += earned * 2;
            s.boost = Math.min(100, s.boost + 12);
            s.shakeTimer = 0.22;
            s.lastEventText = `Pothole Cash! +$${earned}`;
            s.eventClearAt = now + 1400;
            playPotholeHitSfx(soundMutedRef.current);
          }
        } else if (
          (ent.kind === 'cone' || ent.kind === 'bump' || ent.kind === 'pedestrian') &&
          !s.resolvedIds.has(ent.id)
        ) {
          if (dDist <= 1.9 && dLat <= 1.55) {
            s.resolvedIds.add(ent.id);
            if (s.jumpHeightM >= 0.42) {
              s.tricksLanded += 1;
              s.combo = Math.min(10, s.combo + 1);
              s.maxCombo = Math.max(s.maxCombo, s.combo);
              const pts = 150 * s.combo;
              s.score += pts;
              s.boost = Math.min(100, s.boost + 15);
              s.lastEventText = `Kickflip Ollie! +${pts}`;
              s.eventClearAt = now + 1400;
            } else {
              s.speedMps = Math.max(3.5, s.speedMps * 0.52);
              s.combo = 1;
              s.shakeTimer = 0.2;
              s.lastEventText =
                ent.kind === 'pedestrian'
                  ? 'Bumped pedestrian! Carve clear!'
                  : 'Hit barrier! Press Space to Ollie!';
              s.eventClearAt = now + 1600;
            }
          } else if (ent.distanceM < s.progressM - 1.2 && dLat <= 2.9) {
            s.resolvedIds.add(ent.id);
            const pts = 50 * s.combo;
            s.score += pts;
            s.lastEventText = `Close Carve +${pts}`;
            s.eventClearAt = now + 1000;
          }
        }
      }

      // Move oncoming 3D cars and launch them high into the air if one comes into your path
      const flyingCars: FlyingCarPose[] = [];
      for (const car of s.cars) {
        if (car.state === 'done') continue;

        if (car.state === 'driving') {
          const prevCarDistM = car.curDistM;
          if (car.curDistM - s.progressM <= 145) {
            car.curDistM -= car.speedMps * dt;
            const cs = sampleTrackAt(track, Math.max(0, car.curDistM), car.lateralM);
            car.lng = cs.lng;
            car.lat = cs.lat;
            car.heading = (cs.heading + 180) % 360;
          }

          if (car.curDistM < s.progressM - 16) {
            car.state = 'done';
            if (car.shownInEngine) {
              view.removeGameVehicle(car.id);
              car.shownInEngine = false;
            }
            continue;
          }

          const hitDist = 3.2;
          const hitLat =
            car.vehicleKind === 'vehicle.truck'
              ? 2.55
              : car.vehicleKind === 'vehicle.motorcycle'
                ? 1.95
                : car.vehicleKind === 'vehicle.auto'
                  ? 2.25
                  : 2.35;
          const dCarDist = Math.abs(car.curDistM - s.progressM);
          const dCarLat = Math.abs(car.lateralM - s.lateralM);
          const crossedInFrame = prevCarDistM >= prevProgressM - hitDist && car.curDistM <= s.progressM + hitDist;
          if ((dCarDist <= hitDist || crossedInFrame) && dCarLat <= hitLat) {
            car.state = 'flying';
            if (car.shownInEngine) {
              view.removeGameVehicle(car.id);
              car.shownInEngine = false;
            }
            car.roadAltM =
              view.roadHeightAt(car.lng, car.lat, { heading: car.heading }) ??
              view.groundDrawnAt(car.lng, car.lat);
            car.airHeightM = 0.2;
            car.vy = 16.5 + Math.random() * 4.5;
            car.vForwardMps = Math.max(18, s.speedMps + 9);
            car.vSideMps = (car.lateralM >= s.lateralM ? 1 : -1) * (2.5 + Math.random() * 3.5);
            car.spinX = (Math.random() > 0.5 ? 1 : -1) * (5 + Math.random() * 3);
            car.spinY = (Math.random() - 0.5) * 4.5;
            car.spinZ = (Math.random() > 0.5 ? 1 : -1) * (4 + Math.random() * 3);
            car.flyElapsedS = 0;

            s.shakeTimer = 0.22;
            const pts = 200 * s.combo;
            s.score += pts;
            s.boost = Math.min(100, s.boost + 14);
            s.lastEventText = `Car Launched! +${pts}`;
            s.eventClearAt = now + 1400;
            playCarLaunchSfx(soundMutedRef.current);
          } else if (car.curDistM >= s.progressM - 10 && car.curDistM <= s.progressM + 135) {
            view.setGameVehicle({
              id: car.id,
              kind: car.vehicleKind,
              position: { lng: car.lng, lat: car.lat },
              heading: car.heading,
            });
            car.shownInEngine = true;
          }
        }

        if (car.state === 'flying') {
          car.flyElapsedS += dt;
          car.curDistM += car.vForwardMps * dt;
          car.lateralM += car.vSideMps * dt;
          car.airHeightM += car.vy * dt;
          car.vy -= 11.5 * dt;
          car.rotX += car.spinX * dt;
          car.rotY += car.spinY * dt;
          car.rotZ += car.spinZ * dt;

          const fs = sampleTrackAt(
            track,
            Math.min(track.totalLengthM, Math.max(0, car.curDistM)),
            car.lateralM,
          );
          car.lng = fs.lng;
          car.lat = fs.lat;
          car.heading = (fs.heading + 180) % 360;

          if (car.airHeightM <= 0 && car.vy < 0) {
            if (car.vy < -5 && car.flyElapsedS < 3.0) {
              car.airHeightM = 0;
              car.vy = Math.abs(car.vy) * 0.32;
            } else {
              car.state = 'done';
              continue;
            }
          } else if (car.flyElapsedS > 4.2) {
            car.state = 'done';
            continue;
          }

          flyingCars.push({
            id: car.id,
            kind: car.vehicleKind,
            lng: car.lng,
            lat: car.lat,
            altM: car.roadAltM + car.airHeightM,
            heading: car.heading,
            rotX: car.rotX,
            rotY: car.rotY,
            rotZ: car.rotZ,
          });
        }
      }

      if (s.figuresDirty) {
        s.figuresDirty = false;
        rebuildFigures();
      }

      const playerSample = sampleTrackAt(track, s.progressM, s.lateralM);
      const headingDiff = shortestAngleDelta(s.smoothedHeading, playerSample.heading);
      s.smoothedHeading = (s.smoothedHeading + headingDiff * Math.min(1, dt * 6.5) + 360) % 360;

      const speedRatio = Math.max(0, Math.min(1, (s.speedMps - 6) / 12));
      const shakeAmt = s.shakeTimer > 0 ? Math.min(1, s.shakeTimer / 0.25) : 0;
      const shakeRoll = shakeAmt > 0 ? Math.sin(now * 0.08) * 1.4 * shakeAmt : 0;
      const shakePitch = shakeAmt > 0 ? Math.cos(now * 0.11) * 0.7 * shakeAmt : 0;

      // Apply subtle, snappy viewport shake on pothole or impact
      if (shellRef.current) {
        if (shakeAmt > 0) {
          const sx = Math.sin(now * 0.09) * 3.5 * shakeAmt;
          const sy = Math.cos(now * 0.13) * 2.5 * shakeAmt;
          shellRef.current.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
        } else {
          shellRef.current.style.transform = '';
        }
      }

      if (cameraModeRef.current === 'chase') {
        // Keep the chase camera centered on the road (lateralM = 0) so steering the character
        // does not drag or shift the road/potholes with the skater!
        const camDistBack = Math.max(0, s.progressM - CHASE_CAM_BACK_M);
        const camSample = sampleTrackAt(track, camDistBack, 0);
        const camRoadAlt =
          view.roadHeightAt(camSample.lng, camSample.lat, { heading: s.smoothedHeading }) ??
          view.groundDrawnAt(camSample.lng, camSample.lat);
        const playerRoadAlt =
          view.roadHeightAt(playerSample.lng, playerSample.lat, { heading: s.smoothedHeading }) ??
          view.groundDrawnAt(playerSample.lng, playerSample.lat);
        const fovDeg = 62 + speedRatio * 8;
        const camAltM = camRoadAlt + CHASE_CAM_HEIGHT_M;
        const pitchDeg = CHASE_CAM_PITCH_DEG + shakePitch;
        const nearbyPotholes = collectNearbyPotholes(track, s.progressM, s.collectedIds, view, camRoadAlt);

        skaterPoseRef.current = {
          playerLng: playerSample.lng,
          playerLat: playerSample.lat,
          playerRoadAltM: playerRoadAlt,
          jumpHeightM: s.jumpHeightM,
          lateralVel: s.lateralVel,
          speedMps: s.speedMps,
          cameraFovDeg: fovDeg,
          cameraPitchDeg: pitchDeg,
          cameraRollDeg: shakeRoll,
          airborne: s.jumpHeightM > 0.05,
          shakeIntensity: shakeAmt,
          camLng: camSample.lng,
          camLat: camSample.lat,
          camAltM,
          camHeadingDeg: s.smoothedHeading,
          potholes: nearbyPotholes,
          flyingCars,
        };

        view.setCamera(
          {
            position: {
              lng: camSample.lng,
              lat: camSample.lat,
              altitudeM: camAltM,
              altitudeRef: 'sea',
            },
            heading: s.smoothedHeading,
            pitch: pitchDeg,
            roll: shakeRoll,
            fovDeg,
          },
          { animate: false },
        );
      } else {
        const playerRoadAlt =
          view.roadHeightAt(playerSample.lng, playerSample.lat, { heading: s.smoothedHeading }) ??
          view.groundDrawnAt(playerSample.lng, playerSample.lat);
        const fovDeg = 64 + speedRatio * 14;
        const pitchDeg = -7 + (s.jumpHeightM > 0 ? 5 : 0) + shakePitch;
        const camRoll = s.lateralVel * 1.1 + shakeRoll;
        const camHeading = s.smoothedHeading + s.lateralVel * 0.7;
        const camAltM = playerRoadAlt + 1.48 + s.jumpHeightM;
        const nearbyPotholes = collectNearbyPotholes(track, s.progressM, s.collectedIds, view, playerRoadAlt);

        skaterPoseRef.current = {
          playerLng: playerSample.lng,
          playerLat: playerSample.lat,
          playerRoadAltM: playerRoadAlt,
          jumpHeightM: s.jumpHeightM,
          lateralVel: s.lateralVel,
          speedMps: s.speedMps,
          cameraFovDeg: fovDeg,
          cameraPitchDeg: pitchDeg,
          cameraRollDeg: camRoll,
          airborne: s.jumpHeightM > 0.05,
          shakeIntensity: shakeAmt,
          camLng: playerSample.lng,
          camLat: playerSample.lat,
          camAltM,
          camHeadingDeg: camHeading,
          potholes: nearbyPotholes,
          flyingCars,
        };

        view.setCamera(
          {
            position: {
              lng: playerSample.lng,
              lat: playerSample.lat,
              altitudeM: camAltM,
              altitudeRef: 'sea',
            },
            heading: camHeading,
            pitch: pitchDeg,
            roll: camRoll,
            fovDeg,
          },
          { animate: false },
        );
      }

      if (s.progressM >= track.totalLengthM - 8) {
        if (shellRef.current) shellRef.current.style.transform = '';
        view.setGameVehicle(null);
        s.score += 300;
        const finalHud: SkateHudState = {
          score: Math.round(s.score),
          dollars: s.dollars,
          combo: s.combo,
          maxCombo: s.maxCombo,
          speedKmh: Math.round(s.speedMps * 3.6),
          boost: Math.round(s.boost),
          progressM: track.totalLengthM,
          totalLengthM: track.totalLengthM,
          elapsedS: s.elapsedS,
          coinsCollected: s.coinsCollected,
          totalCoins,
          potholesHit: s.potholesHit,
          tricksLanded: s.tricksLanded,
          airborne: false,
          lastEventText: 'Finish Gate Crossed! +300',
        };
        callbacksRef.current.onHudUpdate(finalHud);
        callbacksRef.current.onFinishRun(finalHud);
        return;
      }

      emitHud(now);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      view.setCollision(true);
      if (shellRef.current) shellRef.current.style.transform = '';
    };
  }, [gameStatus, track, touchControlsRef]);

  const showOverlay =
    Boolean(track) && (gameStatus === 'ready' || gameStatus === 'playing' || gameStatus === 'paused');

  return (
    <div ref={shellRef} className="map-3d-shell">
      <div ref={containerRef} className="map-canvas" aria-label="NammaSkate 3D Bengaluru Footpath View" />

      <Skater3DOverlay
        visible={showOverlay}
        playing={gameStatus === 'playing'}
        cameraMode={cameraMode}
        lowEndMode={lowEndMode}
        characterUrl={characterUrl}
        boardUrl={boardUrl}
        potholeUrl="/models/pothole.glb"
        lighting={lighting}
        solarHour={solarHour}
        getLiveCamera={getLiveCamera}
        poseRef={skaterPoseRef}
      />

      {loadingEngine && <div className="immersive-loading-badge">Loading Bengaluru 3D Skate Engine…</div>}

      {struggling && !lowEndMode && (
        <div className="struggling-banner" role="status">
          <span>3D frame rate is low on this device.</span>
          <button type="button" className="mini-btn" onClick={onLowerQualitySuggestion}>
            Enable Low-End Mode
          </button>
          <button type="button" className="mini-btn" onClick={onUnsupported}>
            2D Overview
          </button>
        </div>
      )}

      <a
        href="https://mappls.world"
        target="_blank"
        rel="noopener noreferrer"
        className="mappls-immersive-credit"
        aria-label="Mappls World Attribution"
      >
        © MAPPLS
      </a>
    </div>
  );
}
