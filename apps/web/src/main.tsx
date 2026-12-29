import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import './fonts';
import { platform } from './lib/platform';
import './index.css';

// App instalable (PWA): el service worker guarda la app para abrirla sin conexión. En las apps
// de Android, iOS y escritorio los archivos ya vienen dentro de la app, así que no hace falta.
if (import.meta.env.PROD && platform() === 'web' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' });
  });
}

const root = document.getElementById('root');
if (!root) throw new Error('No se encontró el elemento #root');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
