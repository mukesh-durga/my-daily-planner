// Tiny toast bus (no React) so domain actions can offer Undo.
export interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'error' | 'success';
  actionLabel?: string;
  action?: () => void;
}

let toasts: Toast[] = [];
let seq = 1;
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit() {
  for (const l of listeners) l();
}

export const toastStore = {
  get: () => toasts,
  subscribe: (fn: () => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export function dismissToast(id: number) {
  const t = timers.get(id);
  if (t) clearTimeout(t);
  timers.delete(id);
  toasts = toasts.filter((x) => x.id !== id);
  emit();
}

export function toast(message: string, opts: Partial<Omit<Toast, 'id' | 'message'>> & { ms?: number } = {}): number {
  const id = seq++;
  const { ms, ...rest } = opts;
  toasts = [...toasts.slice(-3), { id, message, tone: 'info', ...rest }];
  emit();
  timers.set(id, setTimeout(() => dismissToast(id), ms ?? (opts.action ? 7000 : 3200)));
  return id;
}

export function toastError(message: string) {
  return toast(message, { tone: 'error', ms: 6000 });
}

export function clearToasts() {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  toasts = [];
  emit();
}
