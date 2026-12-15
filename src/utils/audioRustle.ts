import { isFunctionalStorageAllowed } from './consent';

const STORAGE_KEY = 'voluma:sound-muted';

class PageRustlePlayer {
  private ctx: AudioContext | null = null;
  private buffer: AudioBuffer | null = null;
  private loading: Promise<void> | null = null;
  private source: AudioBufferSourceNode | null = null;
  private muted: boolean;

  constructor() {
    this.muted = false;
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stop();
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
    return this.ctx;
  }

  preload(): void {
    const ctx = this.ensureContext();
    if (!ctx || this.buffer || this.loading) return;

    this.loading = fetch(import.meta.env.BASE_URL + 'page-turn.wav')
      .then((response) => {
        if (!response.ok) throw new Error('Could not load the page-turn sound.');
        return response.arrayBuffer();
      })
      .then((data) => ctx.decodeAudioData(data))
      .then((buffer) => { this.buffer = buffer; })
      .catch(() => {})
      .finally(() => { this.loading = null; });
  }

  unlock(): void {
    if (this.muted) return;
    this.preload();
    if (this.ctx && this.ctx.state !== 'running') {
      void this.ctx.resume().catch(() => {});
    }
  }

  playFlip(availableSeconds?: number): void {
    const { ctx, buffer } = this;
    if (this.muted || !ctx || ctx.state !== 'running' || !buffer) return;

    this.stop();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    if (availableSeconds && availableSeconds < buffer.duration) {
      source.playbackRate.value = buffer.duration / availableSeconds;
    }
    source.connect(ctx.destination);
    source.onended = () => {
      source.disconnect();
      if (this.source === source) this.source = null;
    };
    this.source = source;
    source.start();
  }

  stop(): void {
    this.source?.stop();
    this.source = null;
  }
}

export const pageRustleAudio = new PageRustlePlayer();
