import { useEffect, useRef } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useEditor } from '../../store/editorStore';

export function Toasts() {
  const toasts = useEditor((s) => s.toasts);
  const dismiss = useEditor((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed left-1/2 z-[60] flex w-[min(92vw,420px)] -translate-x-1/2 flex-col gap-2" style={{ top: 'calc(var(--safe-top) + 72px)' }} aria-live="polite">
      {toasts.map((t) => {
        const Icon = t.tone === 'success' ? CheckCircle2 : t.tone === 'warning' ? AlertTriangle : t.tone === 'error' ? XCircle : Info;
        const color = t.tone === 'success' ? '#00a05a' : t.tone === 'warning' ? '#d98e00' : t.tone === 'error' ? '#e6261f' : '#0a5cff';
        return (
          <div key={t.id} className="panel pointer-events-auto flex items-center gap-3 px-4 py-3 text-[15px]" role="status">
            <Icon size={20} color={color} className="shrink-0" />
            <span className="flex-1">{t.text}</span>
            <button className="icon-btn -mr-2 min-h-[36px] min-w-[36px]" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              <X size={16} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function Modal({ children, onClose, labelledBy, wide }: { children: React.ReactNode; onClose?: () => void; labelledBy?: string; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/35 sm:items-center" onPointerDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className={`max-h-[92dvh] w-full overflow-hidden rounded-t-3xl bg-white shadow-float sm:rounded-3xl ${wide ? 'sm:max-w-[560px]' : 'sm:max-w-[420px]'}`}
        style={{ paddingBottom: 'var(--safe-bottom)' }}
      >
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog() {
  const c = useEditor((s) => s.confirm);
  const resolve = useEditor((s) => s.resolveConfirm);
  if (!c) return null;
  return (
    <Modal onClose={() => resolve(false)} labelledBy="confirm-title">
      <div className="p-6">
        <h2 id="confirm-title" className="text-[20px] font-extrabold leading-tight">{c.title}</h2>
        {c.body && <p className="mt-2 text-[15px] text-[#5b616b]">{c.body}</p>}
        <div className="mt-6 flex gap-3">
          <button className="btn-soft flex-1" onClick={() => resolve(false)}>Cancel</button>
          <button data-autofocus className={`${c.danger ? 'btn-danger' : 'btn-primary'} flex-1`} onClick={() => resolve(true)}>
            {c.confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
