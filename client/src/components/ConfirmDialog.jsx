import { useEffect, useRef } from 'react';
import { AlertTriangle, X } from 'lucide-react';

export default function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Delete',
  busyLabel = 'Processing...',
  busy = false,
  onConfirm,
  onCancel
}) {
  const cancelRef = useRef(null);
  const dialogRef = useRef(null);
  const onCancelRef = useRef(onCancel);
  const busyRef = useRef(busy);
  onCancelRef.current = onCancel;
  busyRef.current = busy;

  useEffect(() => {
    cancelRef.current?.focus();
    function handleKeyDown(event) {
      if (event.key === 'Escape' && !busyRef.current) {
        event.preventDefault();
        onCancelRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll('button:not(:disabled)') ?? []);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div
      className="modal-backdrop deletion-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <section ref={dialogRef} className="deletion-confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="deletion-title" aria-describedby="deletion-message">
        <div className="deletion-confirm-icon"><AlertTriangle size={20} /></div>
        <button type="button" className="icon-button quiet deletion-close" aria-label="Close confirmation" onClick={onCancel} disabled={busy}><X size={19} /></button>
        <h2 id="deletion-title">{title}</h2>
        <p id="deletion-message">{message}</p>
        <div className="deletion-confirm-actions">
          <button ref={cancelRef} type="button" className="deletion-cancel-button" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="deletion-confirm-button" onClick={onConfirm} disabled={busy}>
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
