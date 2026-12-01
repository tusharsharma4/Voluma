import { isFunctionalStorageAllowed } from './consent';

const STORAGE_KEY = 'voluma:sound-muted';

class PageRustleSynthesizer {
  private ctx: AudioContext | null = null;
  private muted: boolean;

  constructor() {
    let savedMuted = false;
    try {
      savedMuted = window.localStorage.getItem(STORAGE_KEY) === 'true';
    } catch {
      savedMuted = false;
    }
    this.muted = savedMuted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!isFunctionalStorageAllowed()) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, String(muted));
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playFlip(direction: 'forward' | 'backward' = 'forward'): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const duration = 0.28;
    const sampleCount = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const channel = buffer.getChannelData(0);

    // Pink-ish noise shaping for warm tactile paper rustle
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < sampleCount; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      const t = i / sampleCount;
      // Two micro-peaks: finger lift + page settle
      const envelope =
        Math.sin(Math.min(1, t * 4.5) * Math.PI * 0.5) *
        Math.pow(1 - t, 1.35) *
        (0.75 + 0.35 * Math.sin(t * Math.PI * 2.2));
      channel[i] = (b0 + b1 + b2 + white * 0.16) * 0.52 * envelope;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const startFreq = direction === 'forward' ? 1450 : 1200;
    const endFreq = direction === 'forward' ? 2600 : 2100;
    filter.frequency.setValueAtTime(startFreq, now);
    filter.frequency.exponentialRampToValueAtTime(endFreq, now + duration * 0.55);
    filter.frequency.exponentialRampToValueAtTime(950, now + duration);
    filter.Q.value = 1.25;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    source.start(now);
    source.stop(now + duration);
  }
}

export const pageRustleAudio = new PageRustleSynthesizer();
