// Small controls shared by the Year cards.
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { cx } from '../../ui/primitives';

export const MIN_YEAR = 1900;
export const MAX_YEAR = 2200;

interface YearNavProps {
  year: number;
  /** the year shown when the user has not chosen one */
  fallback: number;
  /** null = go back to following the default */
  onChange: (year: number | null) => void;
  /** "planning year" / "history year" */
  what: string;
  testId: string;
}

/** Quiet ‹ › stepper with a "back to default" button that appears only when needed. */
export function YearNav({ year, fallback, onChange, what, testId }: YearNavProps) {
  const go = (y: number) => onChange(y === fallback ? null : y);
  return (
    <span className="year-nav" role="group" aria-label={`Change ${what}`}>
      {year !== fallback && (
        <button type="button" className="year-nav-btn" aria-label={`Back to ${fallback}`} data-tip={`Back to ${fallback}`} data-testid={`${testId}-reset`} onClick={() => onChange(null)}>
          <RotateCcw aria-hidden="true" />
        </button>
      )}
      <button type="button" className="year-nav-btn" aria-label={`Previous ${what}, ${year - 1}`} data-tip={String(year - 1)} data-testid={`${testId}-prev`} disabled={year <= MIN_YEAR} onClick={() => go(year - 1)}>
        <ChevronLeft aria-hidden="true" />
      </button>
      <button type="button" className="year-nav-btn" aria-label={`Next ${what}, ${year + 1}`} data-tip={String(year + 1)} data-testid={`${testId}-next`} disabled={year >= MAX_YEAR} onClick={() => go(year + 1)}>
        <ChevronRight aria-hidden="true" />
      </button>
    </span>
  );
}

interface EditableTextProps {
  value: string;
  onCommit: (v: string) => void;
  label: string;
  placeholder?: string;
  className?: string;
  maxLength?: number;
  testId?: string;
  /** style computed from the text being typed (used to fit the giant word) */
  styleFor?: (draft: string) => CSSProperties | undefined;
}

/**
 * Same behaviour as ui/InlineEdit (Enter or blur saves, Escape reverts, empty allowed),
 * plus a test id and a style that follows the draft while typing.
 */
export function EditableText({ value, onCommit, label, placeholder, className, maxLength = 300, testId, styleFor }: EditableTextProps) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  const cancelled = useRef(false);
  useEffect(() => {
    if (!focused) setDraft(value);
  }, [value, focused]);
  const commit = () => {
    setFocused(false);
    if (cancelled.current) {
      cancelled.current = false;
      setDraft(value);
      return;
    }
    const v = draft.trim();
    setDraft(v);
    if (v !== value) onCommit(v);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur();
    if (e.key === 'Escape') {
      cancelled.current = true;
      e.currentTarget.blur();
      e.stopPropagation();
    }
  };
  return (
    <input
      className={cx('inline-edit', className)}
      aria-label={label}
      data-testid={testId}
      value={draft}
      placeholder={placeholder}
      maxLength={maxLength}
      style={styleFor?.(draft || placeholder || '')}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={commit}
      onKeyDown={onKey}
      spellCheck={false}
      autoComplete="off"
    />
  );
}
