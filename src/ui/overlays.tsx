// Modal, confirm/prompt dialogs, dropdown & context menus, popovers, toasts.
import { X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent as RMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useToasts } from '../data/hooks';
import { dismissToast } from '../data/toast';
import { Button, IconButton, cx } from './primitives';

// ───────────── Modal ─────────────

interface ModalProps {
  title: ReactNode;
  onClose: () => void;
  size?: 'md' | 'wide' | 'xl';
  children: ReactNode;
  footer?: ReactNode;
  /** called on Enter inside single-line inputs */
  onSubmit?: () => void;
  label?: string;
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({ title, onClose, size = 'md', children, footer, onSubmit, label }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);
  const close = useCallback(() => {
    setClosing(true);
    setTimeout(onClose, 140);
  }, [onClose]);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const first = el?.querySelector<HTMLElement>('[data-autofocus]') ?? el?.querySelector<HTMLElement>('input, textarea, select') ?? el?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    return () => prev?.focus?.();
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    } else if (e.key === 'Enter' && onSubmit && (e.target as HTMLElement).tagName === 'INPUT' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      onSubmit();
    } else if (e.key === 'Tab' && ref.current) {
      const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  return createPortal(
    <div className={cx('overlay', closing && 'closing')} onMouseDown={(e) => e.target === e.currentTarget && close()} onKeyDown={onKeyDown}>
      <div ref={ref} className={cx('modal', size !== 'md' && size)} role="dialog" aria-modal="true" aria-label={label ?? (typeof title === 'string' ? title : 'Dialog')}>
        <div className="modal-head">
          <h2>{title}</h2>
          <IconButton label="Close" plain tip={false} onClick={close}><X /></IconButton>
        </div>
        <div className="modal-body scroll-y">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ───────────── imperative dialogs ─────────────

interface DialogChoice {
  label: string;
  value: string;
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
}

interface DialogSpec {
  id: number;
  kind: 'confirm' | 'prompt' | 'choose';
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  label?: string;
  initial?: string;
  placeholder?: string;
  inputType?: string;
  choices?: DialogChoice[];
  resolve: (v: any) => void;
}

let dialogs: DialogSpec[] = [];
let dialogSeq = 1;
const dialogListeners = new Set<() => void>();
const emitDialogs = () => dialogListeners.forEach((l) => l());

function pushDialog<T>(spec: Omit<DialogSpec, 'id' | 'resolve'>): Promise<T> {
  return new Promise<T>((resolve) => {
    dialogs = [...dialogs, { ...spec, id: dialogSeq++, resolve }];
    emitDialogs();
  });
}

export function confirmDialog(opts: { title: string; message?: ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean }): Promise<boolean> {
  return pushDialog<boolean>({ kind: 'confirm', ...opts });
}

export function promptDialog(opts: { title: string; message?: ReactNode; label?: string; initial?: string; placeholder?: string; inputType?: string; confirmLabel?: string }): Promise<string | null> {
  return pushDialog<string | null>({ kind: 'prompt', ...opts });
}

/** Pick one of several actions. Resolves to the value, or null if dismissed. */
export function chooseDialog(opts: { title: string; message?: ReactNode; choices: DialogChoice[] }): Promise<string | null> {
  return pushDialog<string | null>({ kind: 'choose', ...opts });
}

function DialogView({ spec }: { spec: DialogSpec }) {
  const [value, setValue] = useState(spec.initial ?? '');
  const finish = (v: unknown) => {
    dialogs = dialogs.filter((d) => d.id !== spec.id);
    emitDialogs();
    spec.resolve(v);
  };
  const cancelValue = spec.kind === 'confirm' ? false : null;
  const ok = () => finish(spec.kind === 'confirm' ? true : value);
  return (
    <Modal
      title={spec.title}
      onClose={() => finish(cancelValue)}
      onSubmit={spec.kind === 'prompt' ? ok : undefined}
      footer={
        spec.kind === 'choose' ? (
          <>
            <Button variant="ghost" onClick={() => finish(null)}>Cancel</Button>
            <span className="spacer" />
            {spec.choices!.map((c) => (
              <Button key={c.value} variant={c.variant ?? 'default'} onClick={() => finish(c.value)}>{c.label}</Button>
            ))}
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => finish(cancelValue)}>{spec.cancelLabel ?? 'Cancel'}</Button>
            <Button variant={spec.danger ? 'danger' : 'primary'} onClick={ok} data-autofocus={spec.kind === 'confirm' ? '' : undefined}>{spec.confirmLabel ?? 'OK'}</Button>
          </>
        )
      }
    >
      {spec.message && <div className="hint" style={{ fontSize: '1rem' }}>{spec.message}</div>}
      {spec.kind === 'prompt' && (
        <label className="field">
          {spec.label && <span>{spec.label}</span>}
          <input className="input" type={spec.inputType ?? 'text'} value={value} placeholder={spec.placeholder} onChange={(e) => setValue(e.target.value)} data-autofocus="" />
        </label>
      )}
    </Modal>
  );
}

export function DialogHost() {
  const list = useSyncExternalStore((fn) => { dialogListeners.add(fn); return () => dialogListeners.delete(fn); }, () => dialogs, () => dialogs);
  return <>{list.map((d) => <DialogView key={d.id} spec={d} />)}</>;
}

// ───────────── floating position helper ─────────────

function useFloating(anchor: { x: number; y: number; w: number; h: number } | null, deps: unknown[] = []) {
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden', left: 0, top: 0 });
  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const m = 8;
    let left = anchor.x;
    let top = anchor.y + anchor.h + 6;
    if (left + r.width > innerWidth - m) left = Math.max(m, anchor.x + anchor.w - r.width);
    if (left + r.width > innerWidth - m) left = innerWidth - r.width - m;
    if (top + r.height > innerHeight - m) top = Math.max(m, anchor.y - r.height - 6);
    setStyle({ left, top, visibility: 'visible' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor?.x, anchor?.y, anchor?.w, anchor?.h, ...deps]);
  return { ref, style };
}

function useDismiss(ref: React.RefObject<HTMLElement | null>, onClose: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const onDown = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const onScroll = (e: Event) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return;
      onClose();
    };
    const t = setTimeout(() => {
      document.addEventListener('pointerdown', onDown, true);
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', onClose);
      window.addEventListener('scroll', onScroll, true);
    }, 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [ref, onClose, active]);
}

// ───────────── Menu ─────────────

export type MenuItem =
  | { label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean }
  | { sep: true }
  | { heading: string };

interface MenuState {
  anchor: { x: number; y: number; w: number; h: number };
  items: MenuItem[];
  returnFocus: HTMLElement | null;
}

let menuState: MenuState | null = null;
const menuListeners = new Set<() => void>();
const emitMenu = () => menuListeners.forEach((l) => l());

/** Open a menu under an element (dropdown) or at the pointer (context menu). */
export function openMenu(e: RMouseEvent | MouseEvent | { currentTarget: Element }, items: MenuItem[], atPointer = false) {
  if ('preventDefault' in e) e.preventDefault();
  if ('stopPropagation' in e) e.stopPropagation();
  const el = e.currentTarget as HTMLElement;
  let anchor: MenuState['anchor'];
  if (atPointer && 'clientX' in e) anchor = { x: e.clientX, y: e.clientY, w: 0, h: 0 };
  else {
    const r = el.getBoundingClientRect();
    anchor = { x: r.left, y: r.top, w: r.width, h: r.height };
  }
  menuState = { anchor, items: items.filter(Boolean), returnFocus: el instanceof HTMLElement ? el : null };
  emitMenu();
}

function closeMenu() {
  const f = menuState?.returnFocus;
  menuState = null;
  emitMenu();
  f?.focus?.();
}

export function MenuHost() {
  const state = useSyncExternalStore((fn) => { menuListeners.add(fn); return () => menuListeners.delete(fn); }, () => menuState, () => menuState);
  const { ref, style } = useFloating(state?.anchor ?? null, [state]);
  useDismiss(ref, closeMenu, !!state);
  useEffect(() => {
    if (state && style.visibility === 'visible') ref.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus();
  }, [state, ref, style.visibility]);
  if (!state) return null;
  const onKey = (e: React.KeyboardEvent) => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    if (e.key === 'Tab') { e.preventDefault(); closeMenu(); }
  };
  return createPortal(
    <div ref={ref} className="menu" role="menu" style={style} onKeyDown={onKey}>
      {state.items.map((it, i) =>
        'sep' in it ? <div key={i} className="menu-sep" /> : 'heading' in it ? <div key={i} className="menu-label">{it.heading}</div> : (
          <button key={i} type="button" role="menuitem" className={cx('menu-item', it.danger && 'danger')} disabled={it.disabled} onClick={() => { closeMenu(); it.onSelect(); }}>
            {it.icon}
            <span>{it.label}</span>
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}

// ───────────── Popover ─────────────

export function Popover({ anchorEl, onClose, children, className }: { anchorEl: HTMLElement | null; onClose: () => void; children: ReactNode; className?: string }) {
  const rect = anchorEl?.getBoundingClientRect();
  const anchor = rect ? { x: rect.left, y: rect.top, w: rect.width, h: rect.height } : null;
  const { ref, style } = useFloating(anchor);
  const close = useCallback(() => {
    onClose();
    anchorEl?.focus?.();
  }, [onClose, anchorEl]);
  useDismiss(ref, close, !!anchorEl);
  if (!anchorEl) return null;
  return createPortal(<div ref={ref} className={cx('popover', className)} style={style} role="dialog">{children}</div>, document.body);
}

// ───────────── Toasts ─────────────

export function Toasts() {
  const toasts = useToasts();
  return createPortal(
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cx('toast', t.tone)}>
          <span>{t.message}</span>
          {t.action && (
            <button type="button" onClick={() => { t.action!(); dismissToast(t.id); }}>{t.actionLabel ?? 'Undo'}</button>
          )}
          <button type="button" className="x" aria-label="Dismiss" onClick={() => dismissToast(t.id)}><X size={14} /></button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
