import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CameraPose } from '@mapplsworld/immersive';
import { normalizeGlbModel, projectGeoToCameraLocal } from '../lib/modelUtils';
import type { LightingMode, SkateCameraMode, SkateVehicleKind } from '../types/app';

export type VisiblePothole = {
  id: string;
  lng: number;
  lat: number;
  altM: number;
  rotationDeg: number;
  scale: number;
  collected: boolean;
};

export type FlyingCarPose = {
  id: string;
  kind: SkateVehicleKind;
  lng: number;
  lat: number;
  altM: number;
  heading: number;
  rotX: number;
  rotY: number;
  rotZ: number;
};

export type SkaterPoseFrame = {
  playerLng: number;
  playerLat: number;
  playerRoadAltM: number;
  jumpHeightM: number;
  lateralVel: number;
  speedMps: number;
  cameraFovDeg: number;
  cameraPitchDeg: number;
  cameraRollDeg: number;
  airborne: boolean;
  shakeIntensity: number;
  camLng: number;
  camLat: number;
  camAltM: number;
  camHeadingDeg: number;
  potholes: VisiblePothole[];
  flyingCars: FlyingCarPose[];
};

type Skater3DOverlayProps = {
  visible: boolean;
  playing: boolean;
  cameraMode: SkateCameraMode;
  lowEndMode: boolean;
  characterUrl: string;
  boardUrl: string;
  potholeUrl: string;
  lighting: LightingMode;
  solarHour: number | null;
  getLiveCamera: () => CameraPose | null;
  poseRef: React.MutableRefObject<SkaterPoseFrame>;
};

export const CHASE_CAM_HEIGHT_M = 2.65;
export const CHASE_CAM_BACK_M = 4.2;
export const CHASE_CAM_PITCH_DEG = -14;
const POTHOLE_POOL_SIZE = 8;
const FLYING_CAR_POOL_SIZE = 8;
const BASE_POTHOLE_WIDTH_M = 2.35;

type PotholeUniforms = {
  uPotCenterXZ: { value: THREE.Vector2 };
  uPotRadius: { value: number };
};

function createFallbackPotholeMesh(): THREE.Group {
  const g = new THREE.Group();
  const outer = new THREE.Mesh(
    new THREE.CircleGeometry(1.05, 24),
    new THREE.MeshBasicMaterial({
      color: 0x334155,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = 0.012;
  const inner = new THREE.Mesh(
    new THREE.CircleGeometry(0.68, 24),
    new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  inner.rotation.x = -Math.PI / 2;
  inner.position.y = 0.018;
  g.add(outer, inner);
  return g;
}

function createDollarBeacon(): THREE.Group {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.45, 0.045, 8, 24),
    new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x15803d,
      emissiveIntensity: 0.65,
      metalness: 0.4,
      roughness: 0.25,
    }),
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.04;

  const gem = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.24, 0),
    new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xca8a04,
      emissiveIntensity: 0.7,
      metalness: 0.6,
      roughness: 0.2,
    }),
  );
  gem.position.y = 0.58;
  g.add(ring, gem);
  return g;
}

function buildStyledCarBody(kind: SkateVehicleKind): THREE.Group {
  const g = new THREE.Group();
  const isAuto = kind === 'vehicle.auto';
  const isTruck = kind === 'vehicle.truck';
  const isMoto = kind === 'vehicle.motorcycle';
  const length = isMoto ? 2.1 : isAuto ? 2.75 : isTruck ? 5.2 : 4.2;
  const width = isMoto ? 0.56 : isAuto ? 1.4 : isTruck ? 2.15 : 1.82;
  const bodyHeight = isMoto ? 0.45 : isAuto ? 0.65 : isTruck ? 0.95 : 0.62;
  const bodyColor = isMoto ? 0xf97316 : isAuto ? 0x16a34a : isTruck ? 0x2563eb : 0xef4444;
  const roofColor = isMoto ? 0x1e293b : isAuto ? 0xfacc15 : isTruck ? 0xf8fafc : 0xdc2626;

  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.18, metalness: 0.7 });
  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.35, metalness: 0.35 });
  const roofMat = new THREE.MeshStandardMaterial({ color: roofColor, roughness: 0.38, metalness: 0.25 });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(width, bodyHeight, length), bodyMat);
  chassis.position.y = 0.32 + bodyHeight * 0.5;
  g.add(chassis);

  if (!isMoto) {
    const cabinW = width * 0.86;
    const cabinH = isTruck ? 1.25 : isAuto ? 0.85 : 0.56;
    const cabinL = isTruck ? length * 0.64 : isAuto ? length * 0.72 : length * 0.52;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(cabinW, cabinH, cabinL), roofMat);
    cabin.position.set(0, 0.32 + bodyHeight + cabinH * 0.5 - 0.02, isTruck ? length * 0.12 : 0.1);
    g.add(cabin);

    const windshield = new THREE.Mesh(
      new THREE.BoxGeometry(cabinW * 0.92, cabinH * 0.68, cabinL * 0.94),
      glassMat,
    );
    windshield.position.copy(cabin.position);
    windshield.position.z -= 0.05;
    g.add(windshield);
  } else {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.95), roofMat);
    seat.position.set(0, 0.32 + bodyHeight + 0.11, 0.15);
    g.add(seat);
  }

  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, isMoto ? 0.18 : 0.22, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelZ = length * 0.31;
  const wheelX = width * 0.5;
  const offsets: [number, number][] = isMoto
    ? [
        [0, -wheelZ],
        [0, wheelZ],
      ]
    : isAuto
      ? [
          [0, -wheelZ],
          [-wheelX, wheelZ],
          [wheelX, wheelZ],
        ]
      : [
          [-wheelX, -wheelZ],
          [wheelX, -wheelZ],
          [-wheelX, wheelZ],
          [wheelX, wheelZ],
        ];
  for (const [wx, wz] of offsets) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(wx, 0.32, wz);
    g.add(w);
  }
  return g;
}

function cloneAsphaltBlendedPothole(source: THREE.Group, uniforms: PotholeUniforms): THREE.Group {
  const cloned = source.clone();
  cloned.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const nextMats = mats.map((orig) => {
      const mat = orig.clone();
      mat.transparent = true;
      mat.depthWrite = false;
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -1;
      mat.polygonOffsetUnits = -1;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uPotCenterXZ = uniforms.uPotCenterXZ;
        shader.uniforms.uPotRadius = uniforms.uPotRadius;
        shader.vertexShader =
          `varying vec3 vPotWorldPos;\n` +
          shader.vertexShader.replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>\nvPotWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
          );
        shader.fragmentShader =
          `uniform vec2 uPotCenterXZ;\nuniform float uPotRadius;\nvarying vec3 vPotWorldPos;\n` +
          shader.fragmentShader.replace(
            '#include <dithering_fragment>',
            `#include <dithering_fragment>
            float potDist = length(vPotWorldPos.xz - uPotCenterXZ) / max(0.25, uPotRadius);
            float potAlpha = 1.0 - smoothstep(0.45, 0.88, potDist);
            if (potAlpha < 0.02) discard;
            gl_FragColor.rgb *= mix(0.62, 0.42, smoothstep(0.32, 0.82, potDist));
            gl_FragColor.a *= potAlpha;`,
          );
      };
      mat.needsUpdate = true;
      return mat;
    });
    mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
  });
  return cloned;
}

export function Skater3DOverlay({
  visible,
  playing,
  cameraMode,
  lowEndMode,
  characterUrl,
  boardUrl,
  potholeUrl,
  lighting,
  solarHour,
  getLiveCamera,
  poseRef,
}: Skater3DOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [modelsReady, setModelsReady] = useState(false);
  const [potholeModelReady, setPotholeModelReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const playingRef = useRef(playing);
  playingRef.current = playing;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const cameraModeRef = useRef(cameraMode);
  cameraModeRef.current = cameraMode;
  const getLiveCamRef = useRef(getLiveCamera);
  getLiveCamRef.current = getLiveCamera;

  const lightStateRef = useRef({ lighting, solarHour });
  lightStateRef.current = { lighting, solarHour };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let disposed = false;
    let rafId = 0;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowEndMode ? 1 : 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    const scene = new THREE.Scene();
    // Place Three.js camera at origin (0, 0, 0) and project world objects relative to live Mappls camera
    const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 220);
    camera.position.set(0, 0, 0);
    camera.rotation.order = 'YXZ';

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x334155, 1.3);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfffbeb, 2.0);
    sun.position.set(6, 12, 8);
    scene.add(sun);
    const rim = new THREE.DirectionalLight(0x93c5fd, 0.8);
    rim.position.set(-5, 4, -6);
    scene.add(rim);

    // Skater rig
    const rig = new THREE.Group();
    const bodyPivot = new THREE.Group();
    const boardPivot = new THREE.Group();
    const characterPivot = new THREE.Group();
    bodyPivot.add(boardPivot);
    bodyPivot.add(characterPivot);
    rig.add(bodyPivot);

    const shadowGeo = new THREE.CircleGeometry(0.62, 24);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x090d16,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const groundShadow = new THREE.Mesh(shadowGeo, shadowMat);
    groundShadow.position.y = 0.02;
    rig.add(groundShadow);
    scene.add(rig);

    // Pothole pool
    type PotholeSlot = {
      root: THREE.Group;
      modelHolder: THREE.Group;
      beacon: THREE.Group;
      uniforms: PotholeUniforms;
    };
    const potholePool: PotholeSlot[] = [];
    for (let i = 0; i < POTHOLE_POOL_SIZE; i++) {
      const root = new THREE.Group();
      root.visible = false;
      const modelHolder = new THREE.Group();
      modelHolder.add(createFallbackPotholeMesh());
      const beacon = createDollarBeacon();
      root.add(modelHolder, beacon);
      scene.add(root);
      potholePool.push({
        root,
        modelHolder,
        beacon,
        uniforms: {
          uPotCenterXZ: { value: new THREE.Vector2(0, 0) },
          uPotRadius: { value: BASE_POTHOLE_WIDTH_M * 0.5 },
        },
      });
    }

    // Flying car pool (takes over mid-air tumbling the instant an oncoming car is hit)
    type FlyingCarSlot = {
      root: THREE.Group;
      tumble: THREE.Group;
      models: Record<SkateVehicleKind, THREE.Group>;
    };
    const flyingCarPool: FlyingCarSlot[] = [];
    for (let i = 0; i < FLYING_CAR_POOL_SIZE; i++) {
      const root = new THREE.Group();
      root.visible = false;
      const tumble = new THREE.Group();
      const models: Record<SkateVehicleKind, THREE.Group> = {
        'vehicle.sedan': buildStyledCarBody('vehicle.sedan'),
        'vehicle.auto': buildStyledCarBody('vehicle.auto'),
        'vehicle.truck': buildStyledCarBody('vehicle.truck'),
        'vehicle.motorcycle': buildStyledCarBody('vehicle.motorcycle'),
      };
      tumble.add(
        models['vehicle.sedan'],
        models['vehicle.auto'],
        models['vehicle.truck'],
        models['vehicle.motorcycle'],
      );
      root.add(tumble);
      scene.add(root);
      flyingCarPool.push({ root, tumble, models });
    }

    let mixer: THREE.AnimationMixer | null = null;
    let kickflipAngle = 0;
    let wasAirborne = false;

    const loader = new GLTFLoader();
    setModelsReady(false);
    setPotholeModelReady(false);
    setLoadError(null);

    Promise.all([loader.loadAsync(boardUrl), loader.loadAsync(characterUrl)])
      .then(([boardGltf, charGltf]) => {
        if (disposed) return;

        const normBoard = normalizeGlbModel(boardGltf.scene, {
          fitAxis: 'length',
          targetMeters: 0.96,
          targetBaseY: 0,
          alignLongestToZ: true,
        });
        boardPivot.add(normBoard.group);

        const deckTopY = normBoard.topY * 0.86;
        const normChar = normalizeGlbModel(charGltf.scene, {
          fitAxis: 'height',
          targetMeters: 1.72,
          targetBaseY: deckTopY,
          yawOffsetRad: Math.PI + 0.42,
        });
        characterPivot.add(normChar.group);

        if (charGltf.animations && charGltf.animations.length > 0) {
          mixer = new THREE.AnimationMixer(charGltf.scene);
          const action = mixer.clipAction(charGltf.animations[0]);
          action.play();
        }

        setModelsReady(true);
      })
      .catch((err) => {
        if (disposed) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load 3D skater GLB models.');
      });

    if (!lowEndMode) {
      loader
        .loadAsync(potholeUrl)
        .then((potGltf) => {
          if (disposed) return;
          const normPot = normalizeGlbModel(potGltf.scene, {
            fitAxis: 'length',
            targetMeters: BASE_POTHOLE_WIDTH_M,
            scaleYFactor: 0.25,
            alignTopToY: 0.015,
          });
          for (const slot of potholePool) {
            slot.modelHolder.clear();
            slot.modelHolder.add(cloneAsphaltBlendedPothole(normPot.group, slot.uniforms));
          }
          setPotholeModelReady(true);
        })
        .catch(() => {
          // Keep fallback disc
        });
    }

    const handleResize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const w = Math.max(1, parent.clientWidth);
      const h = Math.max(1, parent.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    handleResize();
    const ro = new ResizeObserver(handleResize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    let lastTs = performance.now();
    const animate = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      if (visibleRef.current) {
        const p = poseRef.current;
        const isChase = cameraModeRef.current === 'chase';

        // Read the exact live camera pose from Mappls ImmersiveView so potholes & skater never drift
        const liveCam = getLiveCamRef.current();
        const camLng = liveCam?.position.lng ?? p.camLng;
        const camLat = liveCam?.position.lat ?? p.camLat;
        const camAltM = liveCam?.position.altitudeM ?? p.camAltM;
        const camHeading = liveCam?.heading ?? p.camHeadingDeg;
        const camPitch = liveCam?.pitch ?? p.cameraPitchDeg;
        const camRoll = liveCam?.roll ?? p.cameraRollDeg;
        const camFov = liveCam?.fovDeg ?? p.cameraFovDeg;

        camera.rotation.x = (camPitch * Math.PI) / 180;
        camera.rotation.z = -(camRoll * Math.PI) / 180;
        if (Math.abs(camera.fov - camFov) > 0.05) {
          camera.fov = camFov;
          camera.updateProjectionMatrix();
        }

        const ls = lightStateRef.current;
        const isNight =
          ls.lighting === 'night' || (ls.solarHour !== null && (ls.solarHour < 6.5 || ls.solarHour >= 19.5));
        const isSunset =
          ls.lighting === 'sunset' ||
          ls.lighting === 'dawn' ||
          (ls.solarHour !== null && ls.solarHour >= 17 && ls.solarHour < 19.5);
        sun.intensity = isNight ? 0.55 : isSunset ? 1.55 : 2.1;
        sun.color.setHex(isNight ? 0x93c5fd : isSunset ? 0xfdba74 : 0xfffbeb);
        hemi.intensity = isNight ? 0.75 : 1.3;

        // Project skater from their exact geographic coordinates relative to the live camera
        rig.visible = isChase;
        if (isChase) {
          const playerProj = projectGeoToCameraLocal(
            p.playerLng,
            p.playerLat,
            camLng,
            camLat,
            camHeading,
            0,
          );
          const baseGroundRelY = p.playerRoadAltM - camAltM;
          rig.position.set(playerProj.x, baseGroundRelY, playerProj.z);
          bodyPivot.position.y = p.jumpHeightM;

          const speedBob = playingRef.current && !p.airborne ? Math.sin(now * 0.014) * 0.018 : 0;
          characterPivot.position.y = speedBob;
          bodyPivot.rotation.z = -p.lateralVel * 0.048;
          bodyPivot.rotation.y = -p.lateralVel * 0.035;

          if (p.airborne) {
            if (!wasAirborne) kickflipAngle = 0;
            kickflipAngle += dt * 11.5;
            boardPivot.rotation.z = Math.min(Math.PI * 2, kickflipAngle);
            boardPivot.rotation.x = Math.sin(Math.min(Math.PI, kickflipAngle * 0.5)) * 0.25;
          } else {
            boardPivot.rotation.z = 0;
            boardPivot.rotation.x = 0;
          }
          wasAirborne = p.airborne;

          groundShadow.position.y = 0.02;
          const shadowScale = Math.max(0.45, 1 - p.jumpHeightM * 0.35);
          groundShadow.scale.setScalar(shadowScale);
          shadowMat.opacity = Math.max(0.14, 0.42 - p.jumpHeightM * 0.22);

          if (mixer) {
            mixer.update(dt * (playingRef.current ? 0.85 : 0.35));
          }
        }

        // Project each pothole strictly from its fixed road (lng, lat, altM) relative to the live camera
        const potList = p.potholes;
        for (let i = 0; i < POTHOLE_POOL_SIZE; i++) {
          const slot = potholePool[i];
          const pot = potList[i];
          if (!pot) {
            slot.root.visible = false;
            continue;
          }
          const proj = projectGeoToCameraLocal(pot.lng, pot.lat, camLng, camLat, camHeading, 0);
          if (proj.aheadM < -2 || proj.aheadM > 85) {
            slot.root.visible = false;
            continue;
          }
          slot.root.visible = true;
          slot.root.position.set(proj.x, pot.altM - camAltM, proj.z);
          slot.modelHolder.rotation.y = (pot.rotationDeg * Math.PI) / 180;
          slot.modelHolder.scale.setScalar(pot.scale);
          slot.uniforms.uPotCenterXZ.value.set(proj.x, proj.z);
          slot.uniforms.uPotRadius.value = BASE_POTHOLE_WIDTH_M * 0.5 * pot.scale;

          slot.beacon.visible = !pot.collected;
          if (!pot.collected) {
            slot.beacon.rotation.y = now * 0.003;
            slot.beacon.position.y = Math.sin(now * 0.005 + i) * 0.08;
          }
        }

        // Project launched cars soaring and tumbling high in the air
        const flyList = p.flyingCars;
        for (let i = 0; i < FLYING_CAR_POOL_SIZE; i++) {
          const slot = flyingCarPool[i];
          const car = flyList[i];
          if (!car) {
            slot.root.visible = false;
            continue;
          }
          const proj = projectGeoToCameraLocal(car.lng, car.lat, camLng, camLat, camHeading, 0);
          if (proj.aheadM < -6 || proj.aheadM > 190) {
            slot.root.visible = false;
            continue;
          }
          slot.root.visible = true;
          slot.root.position.set(proj.x, car.altM - camAltM, proj.z);
          slot.root.rotation.y = ((camHeading - car.heading) * Math.PI) / 180;
          slot.tumble.rotation.set(car.rotX, car.rotY, car.rotZ);
          slot.models['vehicle.sedan'].visible = car.kind === 'vehicle.sedan';
          slot.models['vehicle.auto'].visible = car.kind === 'vehicle.auto';
          slot.models['vehicle.truck'].visible = car.kind === 'vehicle.truck';
          slot.models['vehicle.motorcycle'].visible = car.kind === 'vehicle.motorcycle';
        }

        renderer.render(scene, camera);
      }

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      shadowGeo.dispose();
      shadowMat.dispose();
      renderer.dispose();
    };
  }, [characterUrl, boardUrl, potholeUrl, lowEndMode, poseRef]);

  if (!visible) return null;

  return (
    <>
      <canvas ref={canvasRef} className="skater-overlay-canvas" aria-hidden="true" />
      {!modelsReady && !loadError && (
        <div className="skater-loading-chip">Loading 3D skater &amp; board…</div>
      )}
      {modelsReady && !potholeModelReady && !lowEndMode && (
        <div className="skater-loading-chip">Blending 3D potholes into road…</div>
      )}
      {loadError && <div className="skater-error-chip">{loadError}</div>}
    </>
  );
}
