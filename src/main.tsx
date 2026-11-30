import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  if (!import.meta.env.PROD) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
  } else {
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        void updateSW(false);
      },
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        void registration.update().catch(() => {});
      },
      onRegisterError(error) {
        console.error('Service worker registration failed:', error);
      },
    });
  }
}

createRoot(document.getElementById('root')!).render(<App />);
