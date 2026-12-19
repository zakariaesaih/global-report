export interface CopyToastEvent {
  id: number;
  ok: boolean;
  label: string;
  preview: string;
}

type ToastListener = (ev: CopyToastEvent) => void;

const listeners = new Set<ToastListener>();
let nextId = 1;

export function subscribeCopyToast(fn: ToastListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function emitCopyToast(ok: boolean, label: string, text: string) {
  const flat = text.replace(/\s+/g, ' ').trim();
  const preview = flat.length > 72 ? `${flat.slice(0, 72)}…` : flat;
  const ev: CopyToastEvent = {
    id: nextId++,
    ok,
    label,
    preview,
  };
  listeners.forEach((fn) => fn(ev));
}

function fallbackExecCopy(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const prevFocus = document.activeElement as HTMLElement | null;
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;

  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '0';
  ta.style.left = '-9999px';
  ta.style.width = '2em';
  ta.style.height = '2em';
  ta.style.padding = '0';
  ta.style.border = 'none';
  ta.style.outline = 'none';
  ta.style.boxShadow = 'none';
  ta.style.background = 'transparent';
  ta.style.opacity = '0';
  ta.style.fontSize = '16px';

  document.body.appendChild(ta);

  let copied = false;
  try {
    ta.focus({ preventScroll: true });
    ta.select();
    ta.setSelectionRange(0, text.length);
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(ta);
    if (prevFocus && typeof prevFocus.focus === 'function') {
      try {
        prevFocus.focus({ preventScroll: true });
      } catch {
        // ignore focus restore failure
      }
    }
    window.scrollTo(scrollX, scrollY);
  }
  return copied;
}

/**
 * Reliable cross-origin / HTTP clipboard copy.
 * Uses navigator.clipboard.writeText on HTTPS/localhost and transparently falls back
 * to textarea + document.execCommand('copy') on plain HTTP origins.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (text === undefined || text === null) return false;
  const payload = String(text);

  if (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(payload);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  return fallbackExecCopy(payload);
}

/**
 * Copies text to clipboard and fires the global CopyToast banner.
 */
export async function copyWithFeedback(text: string, label = 'Copied to clipboard'): Promise<boolean> {
  const payload = String(text ?? '');
  if (!payload) {
    emitCopyToast(false, 'Nothing to copy', '');
    return false;
  }
  const ok = await copyToClipboard(payload);
  emitCopyToast(ok, ok ? label : 'Copy blocked by browser', payload);
  return ok;
}
