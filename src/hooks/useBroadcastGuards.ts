import { useEffect, useRef, useState } from 'react';

interface TabMessage {
  type: 'hello' | 'state' | 'bye';
  tabId: string;
  live: boolean;
}

const CHANNEL_NAME = 'shawtlive_tabs';
const HEARTBEAT_MS = 5_000;
const STALE_MS = 15_000;

export function useBroadcastGuards({
  isLive,
  isBusy,
  isRecording,
  title,
  stationName,
  onKeepaliveResume,
}: {
  isLive: boolean;
  isBusy: boolean;
  isRecording: boolean;
  title: string;
  stationName: string;
  onKeepaliveResume?: () => void;
}): { otherTabOpen: boolean; otherTabLive: boolean } {
  const [otherTabOpen, setOtherTabOpen] = useState(false);
  const [otherTabLive, setOtherTabLive] = useState(false);
  const liveOrBusy = isLive || isBusy;
  const liveOrBusyRef = useRef(liveOrBusy);
  liveOrBusyRef.current = liveOrBusy;
  const onKeepaliveResumeRef = useRef(onKeepaliveResume);
  onKeepaliveResumeRef.current = onKeepaliveResume;
  const channelRef = useRef<BroadcastChannel | null>(null);
  const tabIdRef = useRef<string>('');
  if (!tabIdRef.current) {
    tabIdRef.current =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  // Warn before accidentally closing/reloading while live or recording
  useEffect(() => {
    if (!liveOrBusy && !isRecording) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [liveOrBusy, isRecording]);

  // Lock-screen / notification metadata & action handlers via MediaSession API
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const setHandler = (action: MediaSessionAction, fn: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, fn);
      } catch {
        // ignore unsupported media session action
      }
    };

    if (!isLive && !isRecording) {
      ms.playbackState = 'none';
      try {
        ms.metadata = null;
      } catch {
        // ignore unsupported browser behavior
      }
      setHandler('play', null);
      setHandler('pause', null);
      setHandler('stop', null);
      return;
    }

    ms.playbackState = 'playing';
    if (typeof MediaMetadata !== 'undefined') {
      try {
        ms.metadata = new MediaMetadata({
          title: title.trim() || (isLive ? 'Siaran Langsung' : 'Merekam Audio'),
          artist: stationName.trim() || 'ShawtLive',
          album: isLive ? 'On Air · ShawtLive' : 'Rekaman · ShawtLive',
          artwork: [
            { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
            { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          ],
        });
      } catch {
        // ignore
      }
    }

    const keepPlaying = () => {
      ms.playbackState = 'playing';
      onKeepaliveResumeRef.current?.();
    };
    setHandler('play', keepPlaying);
    setHandler('pause', keepPlaying);
    setHandler('stop', null);

    return () => {
      setHandler('play', null);
      setHandler('pause', null);
      setHandler('stop', null);
    };
  }, [isLive, isRecording, title, stationName]);

  // Duplicate-tab detection via BroadcastChannel
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    let ch: BroadcastChannel;
    try {
      ch = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      return;
    }
    channelRef.current = ch;
    const tabId = tabIdRef.current;
    const peers = new Map<string, { live: boolean; lastSeen: number }>();

    const recompute = () => {
      const now = Date.now();
      let anyLive = false;
      for (const [id, info] of peers) {
        if (now - info.lastSeen > STALE_MS) {
          peers.delete(id);
        } else if (info.live) {
          anyLive = true;
        }
      }
      setOtherTabOpen(peers.size > 0);
      setOtherTabLive(anyLive);
    };

    const post = (type: TabMessage['type']) => {
      try {
        ch.postMessage({ type, tabId, live: liveOrBusyRef.current } satisfies TabMessage);
      } catch {
        // ignore closed channel
      }
    };

    ch.onmessage = (ev: MessageEvent) => {
      const msg = ev.data as Partial<TabMessage> | null;
      if (!msg || typeof msg.tabId !== 'string' || msg.tabId === tabId) return;
      if (msg.type === 'bye') {
        peers.delete(msg.tabId);
        recompute();
        return;
      }
      if (msg.type === 'hello' || msg.type === 'state') {
        peers.set(msg.tabId, { live: Boolean(msg.live), lastSeen: Date.now() });
        recompute();
        if (msg.type === 'hello') post('state');
      }
    };

    post('hello');
    const timer = window.setInterval(() => {
      post('state');
      recompute();
    }, HEARTBEAT_MS);
    const onPageHide = () => post('bye');
    window.addEventListener('pagehide', onPageHide);

    return () => {
      clearInterval(timer);
      window.removeEventListener('pagehide', onPageHide);
      post('bye');
      try {
        ch.close();
      } catch {
        // ignore
      }
      channelRef.current = null;
    };
  }, []);

  // Immediately push live-state changes to sibling tabs
  useEffect(() => {
    try {
      channelRef.current?.postMessage({
        type: 'state',
        tabId: tabIdRef.current,
        live: liveOrBusy,
      } satisfies TabMessage);
    } catch {
      // ignore
    }
  }, [liveOrBusy]);

  return { otherTabOpen, otherTabLive };
}
