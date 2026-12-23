import { App } from 'antd';
import { useEffect } from 'react';

/** Short confirmation at the bottom of the screen ("Color theme preference saved"): an Ant Design notification. */
export default function Snackbar({ message, onClose }: { message: string | null; onClose: () => void }) {
  const { notification } = App.useApp();
  useEffect(() => {
    if (!message) return;
    notification.open({ key: 'snackbar', message, placement: 'bottomLeft', duration: 4, onClose });
    onClose();
  }, [message, notification, onClose]);
  return null;
}
