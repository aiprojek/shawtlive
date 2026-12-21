import './index.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-400.css';
import '@fontsource/plus-jakarta-sans/latin-500.css';
import '@fontsource/plus-jakarta-sans/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-700.css';
import { Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { PanelErrorBoundary } from './components/PanelErrorBoundary.tsx';
import {
  setPwaNeedRefresh,
  setPwaOfflineReady,
  setPwaRegistration,
  triggerSilentPwaUpdateCheck,
} from './hooks/usePWAInstall.ts';
import { syncRouteSeo } from './utils/seo.ts';
import { hasPendingUpdateModal } from './utils/updateNotice.ts';

const LandingPage = lazy(() => import('./components/LandingPage.tsx'));

function isLandingPath(pathname: string): boolean {
  const clean = pathname.replace(/\/+$/, '');
  return clean === '/landing';
}

function RootRouter() {
  const [onLanding, setOnLanding] = useState(() => {
    if (hasPendingUpdateModal() && isLandingPath(window.location.pathname)) {
      window.history.replaceState({}, '', '/');
      return false;
    }
    return isLandingPath(window.location.pathname);
  });

  useEffect(() => {
    syncRouteSeo(onLanding);
  }, [onLanding]);

  useEffect(() => {
    const sync = () => setOnLanding(isLandingPath(window.location.pathname));
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  const navigate = (to: string) => {
    if (window.location.pathname !== to) {
      window.history.pushState({}, '', to);
    }
    setOnLanding(isLandingPath(to));
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  if (onLanding) {
    return (
      <Suspense
        fallback={
          <div className="flex min-h-dvh items-center justify-center bg-[#0B0C0E] text-xs text-[#8B92A0]">
            Memuat halaman...
          </div>
        }
      >
        <LandingPage onOpenApp={() => navigate('/')} />
      </Suspense>
    );
  }

  return <App />;
}

if ('serviceWorker' in navigator) {
  if (import.meta.env.DEV) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        regs.forEach((reg) => {
          void reg.unregister();
        });
      })
      .catch(() => {});
  } else {
    const updateSW = registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        setPwaRegistration(registration, updateSW);
        if (registration) {
          setInterval(() => {
            void triggerSilentPwaUpdateCheck();
          }, 30 * 60 * 1000);
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              void triggerSilentPwaUpdateCheck();
            }
          });
        }
      },
      onOfflineReady() {
        setPwaOfflineReady(true);
        window.dispatchEvent(new CustomEvent('shawtlive:offline-ready'));
      },
      onNeedRefresh() {
        setPwaNeedRefresh(true, updateSW);
      },
    });
  }
}

createRoot(document.getElementById('root')!).render(
  <PanelErrorBoundary>
    <RootRouter />
  </PanelErrorBoundary>,
);
