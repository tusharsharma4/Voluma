import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

interface SortDropdownProps<T extends string> {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** Stacked full-width form field layout (used in modals/forms). */
  stacked?: boolean;
}

export function SortDropdown<T extends string>({ label, options, value, onChange, stacked = false }: SortDropdownProps<T>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  return (
    <div
      ref={wrapper}
      className={stacked ? `voluma-catalog-sort voluma-field-select${open ? ' is-open' : ''}` : 'voluma-catalog-sort'}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (!open || event.key !== 'Escape') return;
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <span id={`${id}-label`} className="voluma-sort-label">{label}</span>
      <div className="voluma-sort-dropdown">
        <button
          ref={trigger}
          type="button"
          className="voluma-sort-trigger"
          aria-labelledby={`${id}-label ${id}-value`}
          aria-expanded={open}
          aria-controls={`${id}-options`}
          onClick={() => setOpen((previous) => !previous)}
        >
          <span id={`${id}-value`}>{current?.label}</span>
          <ChevronDown size={14} className={open ? 'rotated' : ''} aria-hidden="true" />
        </button>
        <ul
          id={`${id}-options`}
          aria-labelledby={`${id}-label`}
          aria-hidden={!open}
          className={`voluma-sort-menu ${open ? 'open' : ''}`}
        >
          {options.map((option) => {
            const selected = option.value === value;
            return (
              <li key={option.value}>
                <button
                  type="button"
                  tabIndex={open ? 0 : -1}
                  aria-pressed={selected}
                  className={`voluma-sort-option ${selected ? 'selected' : ''}`}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                    trigger.current?.focus();
                  }}
                >
                  <span>{option.label}</span>
                  {selected && <Check size={13} aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
