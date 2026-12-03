import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/figtree/400.css';
import '@fontsource/figtree/600.css';
import '@fontsource/figtree/700.css';
import '@fontsource/figtree/800.css';
import './index.css';
import App from './App';
import { registerSW } from 'virtual:pwa-register';
import { useEditor } from './store/editorStore';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Service worker: caches the app shell (offline editing) and visited map tiles.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  registerSW({
    immediate: true,
    onOfflineReady() {
      try {
        if (localStorage.getItem('mv-offline-ready')) return;
        localStorage.setItem('mv-offline-ready', '1');
      } catch {
        /* storage blocked */
      }
      useEditor.getState().toast('Installed for offline use', 'success');
    },
  });
}

// Read-only handle for debugging and automated tests.
(window as unknown as { __metroverse: unknown }).__metroverse = { getState: useEditor.getState };
