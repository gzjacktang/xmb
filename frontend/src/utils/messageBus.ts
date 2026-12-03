export type ToastKind = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

export interface ToastBus {
  success: (text: string) => void;
  error: (text: string) => void;
  warning: (text: string) => void;
  info: (text: string) => void;
  loading: (text: string) => void;
}

type Listener = (items: ToastItem[]) => void;

let nextId = 1;
let items: ToastItem[] = [];
const listeners = new Set<Listener>();

function emit(): void {
  const snapshot = [...items];
  for (const fn of listeners) {
    fn(snapshot);
  }
}

export function pushToast(kind: ToastKind, text: string, durationMs = 3400): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const id = nextId++;
  items = [...items.slice(-4), { id, kind, text: trimmed }];
  emit();
  if (durationMs > 0 && typeof setTimeout === 'function') {
    setTimeout(() => {
      dismissToast(id);
    }, durationMs);
  }
}

export function dismissToast(id: number): void {
  const next = items.filter((t) => t.id !== id);
  if (next.length !== items.length) {
    items = next;
    emit();
  }
}

export function subscribeToasts(fn: Listener): () => void {
  listeners.add(fn);
  fn([...items]);
  return () => {
    listeners.delete(fn);
  };
}

const defaultBus: ToastBus = {
  success: (text) => pushToast('success', text),
  error: (text) => pushToast('error', text, 4800),
  warning: (text) => pushToast('warning', text, 4200),
  info: (text) => pushToast('info', text),
  loading: (text) => pushToast('info', text),
};

let current: ToastBus = defaultBus;

export function setMessageInstance(instance: ToastBus): void {
  current = instance;
}

export function getMessage(): ToastBus {
  return current;
}
