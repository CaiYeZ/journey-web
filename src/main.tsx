import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloadingForUpdate = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloadingForUpdate) return;
    reloadingForUpdate = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('./service-worker.js', { scope: './' })
      .then((registration) => registration.update().catch(() => undefined))
      .catch((error) => console.error('Service Worker 注册失败', error));
  });
}

createRoot(document.getElementById('root')!).render(<App />);
