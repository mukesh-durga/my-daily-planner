// Small shared building blocks. All visuals come from styles/app.css tokens.
import { Check as CheckIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

interface CardProps {
  icon?: ReactNode;
  title?: ReactNode;
  meta?: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** stagger index for the entrance animation */
  index?: number;
  children?: ReactNode;
  label?: string;
  id?: string;
}

export function Card({ icon, title, meta, className, style, index = 0, children, label, id }: CardProps) {
  return (
    <section id={id} className={cx('card', className)} style={{ ...style, ['--i' as string]: index }} aria-label={label ?? (typeof title === 'string' ? title : undefined)}>
      {(icon || title || meta) && (
        <header className="card-head">
          {icon && <span className="tile" aria-hidden="true">{icon}</span>}
          <h2 className="label">{title}</h2>
          {meta !== undefined && <span className="meta">{meta}</span>}
        </header>
      )}
      {children}
    </section>
  );
}

interface CheckProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  square?: boolean;
  disabled?: boolean;
}

export function Check({ checked, onChange, label, square, disabled }: CheckProps) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} disabled={disabled} className={cx('check', square && 'square')} onClick={(e) => { e.stopPropagation(); onChange(!checked); }}>
      <CheckIcon aria-hidden="true" />
    </button>
  );
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  label: string;
  accent?: boolean;
  plain?: boolean;
  sm?: boolean;
  tip?: boolean | 'below';
}

export function IconButton({ label, accent, plain, sm, tip = true, className, children, ...rest }: IconButtonProps) {
  return (
    <button type="button" aria-label={label} data-tip={tip ? label : undefined} data-tip-pos={tip === 'below' ? 'below' : undefined} className={cx('icon-btn', accent && 'accent', plain && 'plain', sm && 'sm', className)} {...rest}>
      {children}
    </button>
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'ghost' | 'danger';
  sm?: boolean;
  block?: boolean;
}

export function Button({ variant = 'default', sm, block, className, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={cx('btn', variant !== 'default' && variant, sm && 'sm', block && 'block', className)} {...rest} />;
}

/** Text with an animated strike-through when done. */
export function Strike({ done, children, className }: { done: boolean; children: ReactNode; className?: string }) {
  return (
    <span className={cx('strike', done && 'done', className)}>
      <span>{children}</span>
    </span>
  );
}

export function Empty({ icon, title, hint, action }: { icon?: ReactNode; title: ReactNode; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <b>{title}</b>
      {hint && <span>{hint}</span>}
      {action}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)} />;
}

export function Seg<T extends string | number>({ options, value, onChange, label }: { options: Array<{ value: T; label: string }>; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

interface InlineEditProps {
  value: string;
  onCommit: (v: string) => void;
  label: string;
  placeholder?: string;
  className?: string;
  maxLength?: number;
  /** keep empty value instead of reverting */
  allowEmpty?: boolean;
  upper?: boolean;
}

/** Click-to-edit text. Enter or blur saves, Escape reverts. */
export function InlineEdit({ value, onCommit, label, placeholder, className, maxLength = 300, allowEmpty, upper }: InlineEditProps) {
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
    if (v === value) return;
    if (!v && !allowEmpty) {
      setDraft(value);
      return;
    }
    onCommit(v);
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
      value={draft}
      placeholder={placeholder}
      maxLength={maxLength}
      style={upper ? { textTransform: 'uppercase' } : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={commit}
      onKeyDown={onKey}
      spellCheck={false}
    />
  );
}

/** Animate a list row out before running the action that removes it. */
export function leaveThen(el: HTMLElement | null, fn: () => void) {
  if (!el || document.documentElement.classList.contains('reduce-motion')) {
    fn();
    return;
  }
  el.classList.add('leaving');
  setTimeout(fn, 180);
}
