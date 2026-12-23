export const POTHOLE_SFX_URL = '/sfx/pothole-hit.mp3';
export const CAR_HIT_SFX_URL = '/sfx/car-hit.mp3';

type SfxSlot = {
  url: string;
  buffer: AudioBuffer | null;
  loadPromise: Promise<void> | null;
};

const potholeSlot: SfxSlot = { url: POTHOLE_SFX_URL, buffer: null, loadPromise: null };
const carHitSlot: SfxSlot = { url: CAR_HIT_SFX_URL, buffer: null, loadPromise: null };

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) {
      audioCtx = new Ctor();
    }
  }
  return audioCtx;
}

function preloadSfxSlot(slot: SfxSlot): void {
  const ctx = getAudioContext();
  if (!ctx || slot.buffer || slot.loadPromise) return;
  slot.loadPromise = fetch(slot.url)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    })
    .then((buf) => ctx.decodeAudioData(buf))
    .then((decoded) => {
      slot.buffer = decoded;
    })
    .catch(() => {
      slot.loadPromise = null;
    });
}

function playSfxSlot(slot: SfxSlot, muted = false, volume = 0.92): void {
  if (muted || typeof window === 'undefined') return;

  const ctx = getAudioContext();
  if (ctx) {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    if (slot.buffer) {
      const source = ctx.createBufferSource();
      source.buffer = slot.buffer;
      const gain = ctx.createGain();
      gain.gain.value = volume;
      source.connect(gain);
      gain.connect(ctx.destination);
      source.start(0);
      return;
    }
    preloadSfxSlot(slot);
  }

  if (typeof Audio !== 'undefined') {
    const clip = new Audio(slot.url);
    clip.volume = volume;
    void clip.play().catch(() => {});
  }
}

/**
 * Unlocks Web Audio on the first user gesture and preloads both SFX buffers
 * so pothole and vehicle hits play immediately with zero decode lag.
 */
export function unlockGameAudio(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  preloadSfxSlot(potholeSlot);
  preloadSfxSlot(carHitSlot);
}

/**
 * Plays the pothole impact SFX once when hitting a pothole in the road.
 */
export function playPotholeHitSfx(muted = false): void {
  playSfxSlot(potholeSlot, muted, 0.9);
}

/**
 * Plays the uploaded vehicle impact SFX whenever hitting a car, auto, truck, or motorcycle.
 */
export function playCarLaunchSfx(muted = false): void {
  playSfxSlot(carHitSlot, muted, 0.95);
}
