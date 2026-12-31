export type AmbienceSoundId =
  | 'soft-rain'
  | 'academia'
  | 'warm-piano'
  | 'library-lofi'
  | 'escape'
  | 'solace';

export interface AmbienceTrack {
  id: AmbienceSoundId;
  label: string;
  src: string;
}

export const AMBIENCE_TRACKS: readonly AmbienceTrack[] = [
  { id: 'soft-rain', label: 'Soft Rain', src: '/audio/soft-rain.mp3' },
  { id: 'academia', label: 'Academia', src: '/audio/academia.mp3' },
  { id: 'warm-piano', label: 'Warm Piano', src: '/audio/warm-piano.mp3' },
  { id: 'library-lofi', label: 'Library Lo-Fi', src: '/audio/library-lofi.mp3' },
  { id: 'escape', label: 'Escape', src: '/audio/escape.mp3' },
  { id: 'solace', label: 'Solace', src: '/audio/solace.mp3' },
] as const;

export interface AmbienceState {
  enabled: boolean;
  soundId: AmbienceSoundId;
  volume: number;
  error: string | null;
}

const PREFS_KEY = 'voluma_ambience_prefs';
const FADE_MS = 280;

function readPrefs(): { soundId: AmbienceSoundId; volume: number } {
  const fallback = { soundId: 'soft-rain' as AmbienceSoundId, volume: 0.45 };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as { soundId?: unknown; volume?: unknown };
    const validSound = AMBIENCE_TRACKS.some((t) => t.id === parsed.soundId)
      ? (parsed.soundId as AmbienceSoundId)
      : fallback.soundId;
    const validVol =
      typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
        ? Math.max(0, Math.min(1, parsed.volume))
        : fallback.volume;
    return { soundId: validSound, volume: validVol };
  } catch {
    return fallback;
  }
}

function writePrefs(soundId: AmbienceSoundId, volume: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify({ soundId, volume }));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

const initial = readPrefs();
let state: AmbienceState = {
  enabled: false,
  soundId: initial.soundId,
  volume: initial.volume,
  error: null,
};

const listeners = new Set<() => void>();
let audioEl: HTMLAudioElement | null = null;
let loadedSrc = '';
let fadeRaf = 0;
let playToken = 0;

function emit(): void {
  listeners.forEach((fn) => fn());
}

function setState(patch: Partial<AmbienceState>): void {
  state = { ...state, ...patch };
  emit();
}

function cancelFade(): void {
  if (fadeRaf && typeof window !== 'undefined') {
    window.cancelAnimationFrame(fadeRaf);
    fadeRaf = 0;
  }
}

function fadeVolume(target: number, durationMs = FADE_MS, onDone?: () => void): void {
  cancelFade();
  if (!audioEl || typeof window === 'undefined' || durationMs <= 0) {
    if (audioEl) audioEl.volume = Math.max(0, Math.min(1, target));
    onDone?.();
    return;
  }
  const el = audioEl;
  const start = el.volume;
  const delta = target - start;
  if (Math.abs(delta) < 0.005) {
    el.volume = Math.max(0, Math.min(1, target));
    onDone?.();
    return;
  }
  const startTime = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - startTime) / durationMs);
    el.volume = Math.max(0, Math.min(1, start + delta * t));
    if (t < 1) {
      fadeRaf = window.requestAnimationFrame(step);
    } else {
      fadeRaf = 0;
      onDone?.();
    }
  };
  fadeRaf = window.requestAnimationFrame(step);
}

function ensureAudio(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  if (!audioEl) {
    audioEl = new Audio();
    audioEl.loop = true;
    audioEl.preload = 'none';
    audioEl.addEventListener('error', () => {
      if (!state.enabled) return;
      playToken++;
      cancelFade();
      setState({
        enabled: false,
        error: 'Unable to play this ambience track.',
      });
    });
  }
  return audioEl;
}

async function startTrack(soundId: AmbienceSoundId): Promise<void> {
  const token = ++playToken;
  const track = AMBIENCE_TRACKS.find((t) => t.id === soundId) ?? AMBIENCE_TRACKS[0]!;
  const el = ensureAudio();
  if (!el) {
    setState({ enabled: false, error: 'Audio playback is unavailable in this browser.' });
    return;
  }

  if (loadedSrc !== track.src) {
    el.src = track.src;
    loadedSrc = track.src;
  }
  el.volume = 0;

  try {
    await el.play();
    if (token !== playToken || !state.enabled) return;
    setState({ error: null });
    fadeVolume(state.volume, FADE_MS);
  } catch {
    if (token !== playToken) return;
    el.pause();
    setState({
      enabled: false,
      error: 'Unable to play ambience right now.',
    });
  }
}

export function getAmbienceState(): AmbienceState {
  return state;
}

export function subscribeAmbience(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setAmbienceEnabled(nextEnabled: boolean): void {
  if (nextEnabled === state.enabled) return;
  if (nextEnabled) {
    setState({ enabled: true, error: null });
    void startTrack(state.soundId);
  } else {
    const token = ++playToken;
    setState({ enabled: false, error: null });
    if (audioEl && !audioEl.paused) {
      fadeVolume(0, FADE_MS, () => {
        if (token === playToken && audioEl) {
          audioEl.pause();
        }
      });
    }
  }
}

export function selectAmbienceSound(soundId: AmbienceSoundId): void {
  if (soundId === state.soundId) return;
  writePrefs(soundId, state.volume);
  setState({ soundId, error: null });

  if (!state.enabled) return;
  const token = ++playToken;
  if (audioEl && !audioEl.paused) {
    fadeVolume(0, 180, () => {
      if (token !== playToken || !state.enabled) return;
      void startTrack(soundId);
    });
  } else {
    void startTrack(soundId);
  }
}

export function setAmbienceVolume(nextVolume: number): void {
  const clamped = Math.max(0, Math.min(1, nextVolume));
  writePrefs(state.soundId, clamped);
  setState({ volume: clamped });
  if (audioEl && state.enabled && !audioEl.paused) {
    cancelFade();
    audioEl.volume = clamped;
  }
}

export function stopAmbience(cleanup = true): void {
  const token = ++playToken;
  const wasPlaying = Boolean(audioEl && !audioEl.paused);
  setState({ enabled: false, error: null });

  const release = () => {
    if (!audioEl) return;
    audioEl.pause();
    if (cleanup) {
      audioEl.removeAttribute('src');
      audioEl.load();
      loadedSrc = '';
    }
  };

  if (wasPlaying) {
    fadeVolume(0, 200, () => {
      if (token === playToken) release();
    });
  } else {
    release();
  }
}
