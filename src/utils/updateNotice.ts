export const LAST_SEEN_VERSION_KEY = 'shawtlive_last_seen_version';
export const PENDING_UPDATE_MODAL_KEY = 'shawtlive_pending_update_modal';

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function markPendingUpdateModal(
  previousVersion?: string,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    const payload = JSON.stringify({
      previousVersion: previousVersion ?? null,
      requestedAt: Date.now(),
    });
    storage.setItem(PENDING_UPDATE_MODAL_KEY, payload);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function hasPendingUpdateModal(
  storage: StorageLike | null = getDefaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    return Boolean(storage.getItem(PENDING_UPDATE_MODAL_KEY));
  } catch {
    return false;
  }
}

export function shouldShowWhatsNewModal(
  currentVersion: string,
  storage: StorageLike | null = getDefaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    if (storage.getItem(PENDING_UPDATE_MODAL_KEY)) {
      return true;
    }
    const lastSeen = storage.getItem(LAST_SEEN_VERSION_KEY);
    if (!lastSeen) {
      // Kunjungan pertama pengguna baru: simpan versi saat ini tanpa mengganggu dengan modal update.
      storage.setItem(LAST_SEEN_VERSION_KEY, currentVersion);
      return false;
    }
    return lastSeen !== currentVersion;
  } catch {
    return false;
  }
}

export function acknowledgeWhatsNewModal(
  currentVersion: string,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(PENDING_UPDATE_MODAL_KEY);
    storage.setItem(LAST_SEEN_VERSION_KEY, currentVersion);
  } catch {
    // Ignore storage errors
  }
}
