import { useEffect } from 'react';
import { CircleCheck, CircleAlert, Info, X } from 'lucide-react';

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: number;
  text: string;
  tone: ToastTone;
}

export function Toast({ toast, onDismiss }: { toast: ToastMessage; onDismiss: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, toast.tone === 'error' ? 6500 : 3600);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);
  const Icon = toast.tone === 'success' ? CircleCheck : toast.tone === 'error' ? CircleAlert : Info;
  return (
    <div className={`toast toast-${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
      <Icon size={18} aria-hidden="true" />
      <span>{toast.text}</span>
      <button type="button" onClick={onDismiss} aria-label="关闭提示">
        <X size={16} />
      </button>
    </div>
  );
}
