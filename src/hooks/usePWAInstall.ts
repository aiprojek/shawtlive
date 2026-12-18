import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

// Shared module-level state so SW lifecycle events triggered at boot in main.tsx
// are never missed by lazy-loaded tabs like MoreTab.
let offlineReadyState = false;
let needRefreshState = false;
let applyUpdateFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
const pwaListeners = new Set<() => void>();

function notifyPwaListeners() {
  pwaListeners.forEach((fn) => fn());
}

export function setPwaOfflineReady(ready: boolean) {
  offlineReadyState = ready;
  notifyPwaListeners();
}

export function setPwaNeedRefresh(need: boolean, updater?: (reloadPage?: boolean) => Promise<void>) {
  needRefreshState = need;
  if (updater) applyUpdateFn = updater;
  notifyPwaListeners();
}

export function usePwaStatus() {
  const [, setTick] = useState(0);

  useEffect(() => {
    const onChange = () => setTick((n) => n + 1);
    pwaListeners.add(onChange);
    return () => {
      pwaListeners.delete(onChange);
    };
  }, []);

  const hasController =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    Boolean(navigator.serviceWorker.controller);

  const applyUpdate = useCallback(async () => {
    if (applyUpdateFn) {
      await applyUpdateFn(true);
    } else {
      window.location.reload();
    }
  }, []);

  return {
    offlineReady: offlineReadyState || hasController,
    needRefresh: needRefreshState,
    applyUpdate,
  };
}

let deferredPromptState: BeforeInstallPromptEvent | null = null;
let isInstalledState = false;
let isIOSState = false;
let installListenersInitialized = false;
const installListeners = new Set<() => void>();

function notifyInstallListeners() {
  installListeners.forEach((fn) => fn());
}

function initInstallListeners() {
  if (installListenersInitialized || typeof window === 'undefined') return;
  installListenersInitialized = true;

  const mq = window.matchMedia?.('(display-mode: standalone)');
  const checkInstalled = () => {
    const next =
      Boolean(mq?.matches) ||
      Boolean(window.matchMedia?.('(display-mode: window-controls-overlay)').matches) ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    if (next !== isInstalledState) {
      isInstalledState = next;
      notifyInstallListeners();
    }
  };
  isInstalledState =
    Boolean(mq?.matches) ||
    Boolean(window.matchMedia?.('(display-mode: window-controls-overlay)').matches) ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;

  const ua = window.navigator.userAgent.toLowerCase();
  isIOSState =
    /iphone|ipad|ipod/.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPromptState = e as BeforeInstallPromptEvent;
    notifyInstallListeners();
  });

  window.addEventListener('appinstalled', () => {
    isInstalledState = true;
    deferredPromptState = null;
    notifyInstallListeners();
  });

  mq?.addEventListener?.('change', checkInstalled);
}

if (typeof window !== 'undefined') {
  initInstallListeners();
}

export function usePWAInstall() {
  const [, setTick] = useState(0);

  useEffect(() => {
    initInstallListeners();
    const onChange = () => setTick((n) => n + 1);
    installListeners.add(onChange);
    return () => {
      installListeners.delete(onChange);
    };
  }, []);

  const install = useCallback(async () => {
    const promptEvent = deferredPromptState;
    if (!promptEvent) return false;
    deferredPromptState = null;
    notifyInstallListeners();
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        isInstalledState = true;
        notifyInstallListeners();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, []);

  return {
    isInstallable: Boolean(deferredPromptState),
    isInstalled: isInstalledState,
    isIOS: isIOSState,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
