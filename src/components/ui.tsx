import { useEffect, useState, type ReactNode } from 'react';
import { X, Loader2 } from 'lucide-react';
import type { Goal } from '../lib/types';

export function Sheet({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);
  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h2 className="sheet-title">
          <span>{title}</span>
          <button aria-label="关闭" onClick={onClose}>
            <X size={20} />
          </button>
        </h2>
        {children}
      </div>
    </div>
  );
}

/** 执行异步操作时显示加载状态，并展示错误 */
export function AsyncButton({ onClick, children, className = 'btn', busyText, disabled }: { onClick: () => Promise<unknown>; children: ReactNode; className?: string; busyText?: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button
        className={className}
        disabled={busy || disabled}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          try {
            await onClick();
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy && <Loader2 size={15} className="spin" />}
        {busy && busyText ? busyText : children}
      </button>
      {err && <div className="error">{err}</div>}
    </>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className="toggle" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} />;
}

export function Bar({ value, marker }: { value: number; marker?: number }) {
  return (
    <div className="bar" role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${Math.min(100, value * 100)}%` }} />
      {marker !== undefined && <b style={{ left: `calc(${Math.min(100, marker * 100)}% - 1px)` }} title={`按计划应完成 ${Math.round(marker * 100)}%`} />}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children}
    </div>
  );
}

let toastTimer: number | undefined;
export function useToast() {
  const [msg, setMsg] = useState<string | null>(null);
  const show = (m: string) => {
    setMsg(m);
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => setMsg(null), 2600);
  };
  const node = msg ? <div className="toast" role="status">{msg}</div> : null;
  return { show, node };
}

export function progressOf(g: Goal, at: string) {
  const tasks = g.tasks.filter((t) => !t.rescheduled);
  const total = tasks.length;
  const done = tasks.filter((t) => t.status === 'done').length;
  const due = tasks.filter((t) => t.due <= at).length;
  return { total, done, rate: total ? done / total : 0, expected: total ? due / total : 0 };
}

export const MOOD_COLOR = ['', '#fa5151', '#d97c00', '#8e8e93', '#2a6ff0', '#07c160'];
export const MOOD_TEXT = ['', '很低落', '有点低落', '平静', '不错', '很好'];
export const CAUSE_TEXT: Record<string, string> = { too_hard: '任务太难', no_time: '时间不足', goal_changed: '目标可能变了', other: '原因不单一' };
