import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LAST_SEEN_VERSION_KEY,
  PENDING_UPDATE_MODAL_KEY,
  acknowledgeWhatsNewModal,
  hasPendingUpdateModal,
  markPendingUpdateModal,
  shouldShowWhatsNewModal,
  type StorageLike,
} from '../src/utils/updateNotice.ts';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

describe('updateNotice helpers', () => {
  it('stores current version silently for brand-new users without showing modal', () => {
    const storage = createMemoryStorage();
    assert.equal(shouldShowWhatsNewModal('1.1.0', storage), false);
    assert.equal(storage.getItem(LAST_SEEN_VERSION_KEY), '1.1.0');
    assert.equal(hasPendingUpdateModal(storage), false);
  });

  it('shows modal when returning user is on a newer app version', () => {
    const storage = createMemoryStorage({ [LAST_SEEN_VERSION_KEY]: '1.0.0' });
    assert.equal(shouldShowWhatsNewModal('1.1.0', storage), true);
  });

  it('shows modal after explicit post-update reload even if version matches', () => {
    const storage = createMemoryStorage({ [LAST_SEEN_VERSION_KEY]: '1.1.0' });
    markPendingUpdateModal('1.1.0', storage);
    assert.equal(hasPendingUpdateModal(storage), true);
    assert.equal(shouldShowWhatsNewModal('1.1.0', storage), true);
  });

  it('clears pending flag and persists seen version on acknowledgement', () => {
    const storage = createMemoryStorage({ [LAST_SEEN_VERSION_KEY]: '1.0.0' });
    markPendingUpdateModal('1.0.0', storage);
    acknowledgeWhatsNewModal('1.1.0', storage);

    assert.equal(storage.getItem(PENDING_UPDATE_MODAL_KEY), null);
    assert.equal(hasPendingUpdateModal(storage), false);
    assert.equal(storage.getItem(LAST_SEEN_VERSION_KEY), '1.1.0');
    assert.equal(shouldShowWhatsNewModal('1.1.0', storage), false);
  });
});
