import { useCallback, useEffect, useState } from 'react';
import { APP_VERSION } from '../data/appInfo';
import { markPendingUpdateModal } from '../utils/updateNotice';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type PwaUpdateCheckStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'update-ready'
  | 'offline'
  | 'unsupported'
  | 'error';

// Shared module-level state so SW lifecycle events triggered at boot in main.tsx
// are never missed by lazy-loaded tabs like MoreTab.
let offlineReadyState = false;
let needRefreshState = false;
let updateNoticeNonceState = 0;
let applyUpdateFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let swRegistrationState: ServiceWorkerRegistration | null = null;
let updateCheckStatusState: PwaUpdateCheckStatus = 'idle';
let updateCheckMessageState: string | null = null;
let lastCheckedAtState: number | null = null;
let activeCheckPromise: Promise<PwaUpdateCheckStatus> | null = null;
let lastSilentCheckAt = 0;
const SILENT_CHECK_MIN_INTERVAL_MS = 3 * 60 * 1000;
const pwaListeners = new Set<() => void>();

function notifyPwaListeners() {
  pwaListeners.forEach((fn) => fn());
}

export function setPwaOfflineReady(ready: boolean) {
  offlineReadyState = ready;
  notifyPwaListeners();
}

export function setPwaNeedRefresh(
  need: boolean,
  updater?: (reloadPage?: boolean) => Promise<void>,
) {
  needRefreshState = need;
  if (updater) applyUpdateFn = updater;
  if (need) {
    updateNoticeNonceState += 1;
    updateCheckStatusState = 'update-ready';
    updateCheckMessageState = 'Versi baru ShawtLive siap diterapkan.';
  }
  notifyPwaListeners();
}

export function setPwaRegistration(
  registration: ServiceWorkerRegistration | undefined,
  updater?: (reloadPage?: boolean) => Promise<void>,
) {
  if (updater) applyUpdateFn = updater;
  if (!registration) return;
  swRegistrationState = registration;

  // Catch an already-waiting worker that may have installed in a prior session
  if (registration.waiting && navigator.serviceWorker?.controller) {
    setPwaNeedRefresh(true, updater);
  }
  notifyPwaListeners();
}

export async function triggerSilentPwaUpdateCheck(): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.onLine) return;
  if (!('serviceWorker' in navigator)) return;
  const now = Date.now();
  if (now - lastSilentCheckAt < SILENT_CHECK_MIN_INTERVAL_MS) return;
  lastSilentCheckAt = now;

  try {
    const reg =
      swRegistrationState ?? (await navigator.serviceWorker.getRegistration()) ?? null;
    if (!reg) return;
    swRegistrationState = reg;
    if (reg.waiting && navigator.serviceWorker.controller) {
      setPwaNeedRefresh(true);
      return;
    }
    await reg.update();
    if (reg.waiting && navigator.serviceWorker.controller) {
      setPwaNeedRefresh(true);
    }
  } catch {
    // Silent check ignores transient network failures
  }
}

async function waitForInstallingWorker(
  reg: ServiceWorkerRegistration,
  timeoutMs = 15000,
): Promise<'installed' | 'redundant' | 'timeout'> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let trackedWorker: ServiceWorker | null = null;

    const finish = (outcome: 'installed' | 'redundant' | 'timeout') => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reg.removeEventListener('updatefound', onUpdateFound);
      if (trackedWorker) {
        trackedWorker.removeEventListener('statechange', onStateChange);
      }
      resolve(outcome);
    };

    const onStateChange = () => {
      if (!trackedWorker) return;
      if (trackedWorker.state === 'installed') {
        finish('installed');
      } else if (trackedWorker.state === 'redundant') {
        finish('redundant');
      }
    };

    const attachWorker = (worker: ServiceWorker | null) => {
      if (!worker) return;
      if (worker.state === 'installed') {
        finish('installed');
        return;
      }
      if (worker.state === 'redundant') {
        finish('redundant');
        return;
      }
      trackedWorker = worker;
      worker.addEventListener('statechange', onStateChange);
    };

    const onUpdateFound = () => {
      if (reg.installing) {
        attachWorker(reg.installing);
      }
    };

    timer = setTimeout(() => finish('timeout'), timeoutMs);

    if (reg.installing) {
      attachWorker(reg.installing);
    } else {
      reg.addEventListener('updatefound', onUpdateFound);
    }
  });
}

export function checkPwaUpdateManual(): Promise<PwaUpdateCheckStatus> {
  if (activeCheckPromise) return activeCheckPromise;

  activeCheckPromise = (async (): Promise<PwaUpdateCheckStatus> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      updateCheckStatusState = 'offline';
      updateCheckMessageState =
        'Perangkat sedang offline. Sambungkan ke internet untuk memeriksa pembaruan.';
      notifyPwaListeners();
      return 'offline';
    }

    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      updateCheckStatusState = 'unsupported';
      updateCheckMessageState = 'Browser ini tidak mendukung pembaruan otomatis PWA.';
      notifyPwaListeners();
      return 'unsupported';
    }

    updateCheckStatusState = 'checking';
    updateCheckMessageState = 'Memeriksa pembaruan dari server...';
    notifyPwaListeners();

    try {
      const reg =
        swRegistrationState ?? (await navigator.serviceWorker.getRegistration()) ?? null;

      if (!reg) {
        lastCheckedAtState = Date.now();
        if (import.meta.env.DEV) {
          updateCheckStatusState = 'unsupported';
          updateCheckMessageState =
            'Mode pengembangan aktif (tanpa Service Worker). Muat ulang halaman bila perlu.';
          notifyPwaListeners();
          return 'unsupported';
        }
        updateCheckStatusState = 'error';
        updateCheckMessageState =
          'Service Worker PWA belum terdaftar di browser ini. Coba muat ulang halaman.';
        notifyPwaListeners();
        return 'error';
      }

      swRegistrationState = reg;
      lastSilentCheckAt = Date.now();

      // If an update was already waiting in the background, surface it immediately.
      if (reg.waiting && navigator.serviceWorker.controller) {
        lastCheckedAtState = Date.now();
        setPwaNeedRefresh(true);
        return 'update-ready';
      }

      let foundUpdate = Boolean(reg.installing);
      const onUpdateFound = () => {
        foundUpdate = true;
      };
      reg.addEventListener('updatefound', onUpdateFound);

      let waitPromise: Promise<'installed' | 'redundant' | 'timeout'> | null = null;
      if (reg.installing) {
        waitPromise = waitForInstallingWorker(reg);
      }

      try {
        await reg.update();
      } finally {
        reg.removeEventListener('updatefound', onUpdateFound);
      }

      lastCheckedAtState = Date.now();

      if ((reg.waiting && navigator.serviceWorker.controller) || needRefreshState) {
        setPwaNeedRefresh(true);
        return 'update-ready';
      }

      if (reg.installing || foundUpdate) {
        updateCheckMessageState = 'Mengunduh berkas versi baru...';
        notifyPwaListeners();
        const outcome = await (waitPromise ?? waitForInstallingWorker(reg));
        if (
          outcome === 'installed' ||
          (reg.waiting && navigator.serviceWorker.controller) ||
          needRefreshState
        ) {
          setPwaNeedRefresh(true);
          return 'update-ready';
        }
        if (outcome === 'timeout') {
          updateCheckStatusState = 'error';
          updateCheckMessageState =
            'Unduhan pembaruan memakan waktu lama. Coba cek kembali sebentar lagi.';
          notifyPwaListeners();
          return 'error';
        }
        updateCheckStatusState = 'error';
        updateCheckMessageState =
          'Pembaruan sempat gagal dipasang oleh browser. Coba cek lagi sebentar lagi.';
        notifyPwaListeners();
        return 'error';
      }

      updateCheckStatusState = 'up-to-date';
      updateCheckMessageState = 'Aplikasi sudah menggunakan versi terbaru.';
      notifyPwaListeners();
      return 'up-to-date';
    } catch {
      lastCheckedAtState = Date.now();
      updateCheckStatusState = 'error';
      updateCheckMessageState =
        'Gagal memeriksa pembaruan. Pastikan koneksi stabil lalu coba lagi.';
      notifyPwaListeners();
      return 'error';
    } finally {
      activeCheckPromise = null;
    }
  })();

  return activeCheckPromise;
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
    markPendingUpdateModal(APP_VERSION);
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.replaceState({}, '', '/');
    }
    if (applyUpdateFn) {
      await applyUpdateFn(true);
      return;
    }
    const reg =
      swRegistrationState ??
      (typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? ((await navigator.serviceWorker.getRegistration()) ?? null)
        : null);
    if (reg?.waiting) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
          window.location.reload();
        };
        navigator.serviceWorker.addEventListener('controllerchange', finish, { once: true });
        reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
        setTimeout(finish, 1500);
      });
      return;
    }
    window.location.reload();
  }, []);

  const checkForUpdate = useCallback(async () => {
    return checkPwaUpdateManual();
  }, []);

  return {
    offlineReady: offlineReadyState || hasController,
    needRefresh: needRefreshState,
    updateNoticeNonce: updateNoticeNonceState,
    updateCheckStatus: updateCheckStatusState,
    updateCheckMessage: updateCheckMessageState,
    lastCheckedAt: lastCheckedAtState,
    checkForUpdate,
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
