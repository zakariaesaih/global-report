import React, { useEffect, useState } from 'react';
import { Check, AlertTriangle } from 'lucide-react';
import { CopyToastEvent, subscribeCopyToast } from '../clipboard';

export const CopyToast: React.FC = () => {
  const [toast, setToast] = useState<CopyToastEvent | null>(null);

  useEffect(() => {
    let timer: number | undefined;
    const unsub = subscribeCopyToast((ev) => {
      setToast(ev);
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setToast((cur) => (cur?.id === ev.id ? null : cur));
      }, 2200);
    });
    return () => {
      if (timer) window.clearTimeout(timer);
      unsub();
    };
  }, []);

  if (!toast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-[90] max-w-sm pointer-events-none animate-fade-in"
    >
      <div
        className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border shadow-xl backdrop-blur-md text-xs ${
          toast.ok
            ? 'bg-slate-900/95 dark:bg-slate-950/95 border-emerald-500/40 text-white'
            : 'bg-rose-950/95 border-rose-500/50 text-rose-100'
        }`}
      >
        <span
          className={`mt-0.5 w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
            toast.ok ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'
          }`}
        >
          {toast.ok ? <Check className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
        </span>
        <div className="min-w-0">
          <div className="font-bold leading-tight">{toast.label}</div>
          {toast.preview && (
            <div className="text-[11px] font-mono text-slate-300 truncate max-w-[260px] mt-0.5">
              {toast.preview}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
