import * as THREE from 'three';

export type NormalizedModelResult = {
  group: THREE.Group;
  size: THREE.Vector3;
  topY: number;
};

/**
 * Centers a loaded glTF scene horizontally at (0, 0), aligns its lowest vertex to `targetBaseY`,
 * and scales it uniformly to match `targetSize` along either `'height'` (Y) or `'length'` (max horizontal).
 */
export function normalizeGlbModel(
  root: THREE.Object3D,
  options: {
    fitAxis: 'height' | 'length';
    targetMeters: number;
    targetBaseY?: number;
    alignTopToY?: number;
    scaleYFactor?: number;
    yawOffsetRad?: number;
    alignLongestToZ?: boolean;
  },
): NormalizedModelResult {
  const wrapper = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(root);

  root.updateMatrixWorld(true);
  const initialBox = new THREE.Box3().setFromObject(root);
  const initialSize = new THREE.Vector3();
  initialBox.getSize(initialSize);

  if (options.alignLongestToZ && initialSize.x > initialSize.z) {
    inner.rotation.y += Math.PI / 2;
  }
  if (options.yawOffsetRad) {
    inner.rotation.y += options.yawOffsetRad;
  }

  wrapper.add(inner);
  wrapper.updateMatrixWorld(true);

  const rotatedBox = new THREE.Box3().setFromObject(inner);
  const rotatedSize = new THREE.Vector3();
  rotatedBox.getSize(rotatedSize);

  const measured =
    options.fitAxis === 'height'
      ? Math.max(0.001, rotatedSize.y)
      : Math.max(0.001, rotatedSize.x, rotatedSize.z);
  const scale = options.targetMeters / measured;
  inner.scale.set(scale, scale * (options.scaleYFactor ?? 1), scale);

  wrapper.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(inner);
  const center = new THREE.Vector3();
  scaledBox.getCenter(center);

  inner.position.x -= center.x;
  inner.position.z -= center.z;
  if (options.alignTopToY !== undefined) {
    inner.position.y += options.alignTopToY - scaledBox.max.y;
  } else {
    const baseTarget = options.targetBaseY ?? 0;
    inner.position.y += baseTarget - scaledBox.min.y;
  }

  wrapper.updateMatrixWorld(true);
  const finalBox = new THREE.Box3().setFromObject(wrapper);
  const finalSize = new THREE.Vector3();
  finalBox.getSize(finalSize);

  return {
    group: wrapper,
    size: finalSize,
    topY: finalBox.max.y,
  };
}

/**
 * Projects a geographic `(targetLng, targetLat)` into the Three.js overlay's local `(x, z)` space
 * relative to the Mappls camera `(camLng, camLat, camHeadingDeg)` positioned `camBackM` behind the origin.
 */
export function projectGeoToCameraLocal(
  targetLng: number,
  targetLat: number,
  camLng: number,
  camLat: number,
  camHeadingDeg: number,
  camBackM: number,
): { x: number; z: number; aheadM: number } {
  const dNorthM = (targetLat - camLat) * 111320;
  const cosLat = Math.max(0.15, Math.cos((camLat * Math.PI) / 180));
  const dEastM = (targetLng - camLng) * 111320 * cosLat;
  const hRad = (camHeadingDeg * Math.PI) / 180;
  const fwdE = Math.sin(hRad);
  const fwdN = Math.cos(hRad);
  const rightE = Math.cos(hRad);
  const rightN = -Math.sin(hRad);
  const aheadM = dEastM * fwdE + dNorthM * fwdN;
  const rightM = dEastM * rightE + dNorthM * rightN;
  return {
    x: rightM,
    z: camBackM - aheadM,
    aheadM,
  };
}
