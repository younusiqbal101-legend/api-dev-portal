import { X } from 'lucide-react';
import { useEffect } from 'react';
import './ConsoleDialogs.css';

/** Short confirmation at the bottom of the screen ("Color theme preference saved"), as in the Cloud console. */
export default function Snackbar({ message, onClose }: { message: string | null; onClose: () => void }) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
  }, [message, onClose]);
  return (
    <div className="snackbar-host" role="status" aria-live="polite">
      {message && (
        <div className="snackbar">
          <span>{message}</span>
          <button type="button" onClick={onClose} aria-label="Dismiss"><X aria-hidden /></button>
        </div>
      )}
    </div>
  );
}
