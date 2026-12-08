import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AudioLines, Volume2 } from 'lucide-react';
import {
  AMBIENCE_TRACKS,
  getAmbienceState,
  selectAmbienceSound,
  setAmbienceEnabled,
  setAmbienceVolume,
  subscribeAmbience,
} from '../services/ambienceAudio';

interface AmbienceControlProps {
  /** Popover direction: 'up' for 3D bottom toolbar, 'down' for 2D top header */
  placement?: 'up' | 'down';
  /** Visual surface matching the active reader theme */
  variant?: 'paper' | 'sepia' | 'night' | 'site';
  /** Optional class override for the trigger button */
  triggerClassName?: string;
  /** Whether to show text label next to icon on wider screens */
  showLabel?: boolean;
}

export function AmbienceControl({
  placement = 'up',
  variant = 'site',
  triggerClassName,
  showLabel = false,
}: AmbienceControlProps) {
  const ambience = useSyncExternalStore(subscribeAmbience, getAmbienceState, getAmbienceState);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey, true);
    };
  }, [open]);

  const panelTheme =
    variant === 'night'
      ? 'border-[#332E28] bg-[#1C1A17]/95 text-[#F4EFE6]'
      : variant === 'sepia'
        ? 'border-[#D7C4A8] bg-[#FBF4E4]/95 text-[#3B2B1C]'
        : variant === 'paper'
          ? 'border-[#D0C4BE]/70 bg-[#FAF6F0]/95 text-[#1C1C18]'
          : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]';

  const mutedText =
    variant === 'night'
      ? 'text-[#A69C90]'
      : variant === 'sepia'
        ? 'text-[#735C44]'
        : variant === 'paper'
          ? 'text-[#78716A]'
          : 'text-[var(--muted)]';

  const activeChip =
    variant === 'night'
      ? 'bg-[#F4EFE6] text-[#141210]'
      : 'bg-[#1D1C16] text-[#FEF9F0] dark:bg-[#F4EFE6] dark:text-[#141210]';

  const idleChip =
    variant === 'night'
      ? 'bg-[#28241F] text-[#D8D0C5] hover:bg-[#332E28]'
      : variant === 'sepia'
        ? 'bg-[#EFE3CC] text-[#3B2B1C] hover:bg-[#E5D5B8]'
        : variant === 'paper'
          ? 'bg-[#EFECE4] text-[#4D4540] hover:bg-[#E4DFD4]'
          : 'bg-[var(--surface-muted)] text-[var(--ink)] hover:opacity-85';

  const defaultTriggerClass = `inline-flex items-center gap-1.5 rounded-full px-2.5 py-2 text-xs font-medium transition-colors active:scale-[0.97] ${
    ambience.enabled
      ? 'bg-[#AA361E]/15 text-[#AA361E] dark:bg-[#ff9f88]/20 dark:text-[#ff9f88]'
      : 'text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]'
  }`;

  return (
    <div ref={wrapRef} className={placement === 'up' ? 'sm:relative' : 'relative'}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Background ambience"
        title="Background ambience"
        className={triggerClassName ?? defaultTriggerClass}
      >
        <AudioLines className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
        {showLabel && <span className="hidden sm:inline">Ambience</span>}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Background ambience controls"
          className={`absolute z-50 w-56 max-w-[calc(100vw-1.5rem)] rounded-xl border p-2.5 shadow-2xl backdrop-blur-xl ${
            placement === 'up'
              ? 'right-1/2 bottom-11 translate-x-1/2 sm:right-0 sm:translate-x-0'
              : 'top-full right-0 mt-1.5'
          } ${panelTheme}`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className={`text-[10px] font-bold tracking-[0.14em] uppercase ${mutedText}`}>
              Ambience
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={ambience.enabled}
              aria-label="Toggle background ambience"
              onClick={() => setAmbienceEnabled(!ambience.enabled)}
              className={`inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors ${
                ambience.enabled
                  ? 'bg-[#AA361E]'
                  : variant === 'night'
                    ? 'bg-[#3A352E]'
                    : 'bg-[#D6CFC5] dark:bg-[#3A352E]'
              }`}
            >
              <span
                className={`h-4 w-4 rounded-full bg-white shadow-xs transition-transform duration-150 ${
                  ambience.enabled ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="mt-2 grid grid-cols-2 gap-1" role="group" aria-label="Ambience sound">
            {AMBIENCE_TRACKS.map((track, idx) => {
              const selected = ambience.soundId === track.id;
              const isLastOdd = AMBIENCE_TRACKS.length % 2 === 1 && idx === AMBIENCE_TRACKS.length - 1;
              return (
                <button
                  key={track.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => selectAmbienceSound(track.id)}
                  className={`flex min-h-[28px] w-full cursor-pointer items-center justify-between rounded-lg px-2 py-1 text-[11px] font-medium transition-colors active:scale-[0.98] ${
                    isLastOdd ? 'col-span-2' : ''
                  } ${selected ? activeChip : idleChip}`}
                >
                  <span className="truncate">{track.label}</span>
                  {selected && ambience.enabled && (
                    <span className="ml-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#AA361E]" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-2 border-t border-current/10 pt-2">
            <div className="flex items-center justify-between text-[10px]">
              <span className={`inline-flex items-center gap-1 font-medium ${mutedText}`}>
                <Volume2 className="h-3 w-3" aria-hidden="true" />
                Volume
              </span>
              <span className="font-mono tabular-nums">
                {Math.round(ambience.volume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(ambience.volume * 100)}
              onChange={(e) => setAmbienceVolume(Number(e.target.value) / 100)}
              aria-label="Ambience volume"
              className="mt-1 h-1 w-full cursor-pointer accent-[#AA361E]"
            />
          </div>

          {ambience.error && (
            <p role="status" className="mt-1.5 text-[10px] leading-snug text-[#AA361E] dark:text-[#ff9f88]">
              {ambience.error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
