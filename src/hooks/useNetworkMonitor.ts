import { useEffect, useRef, useState } from 'react';

interface NetworkInformationLike extends EventTarget {
  type?: string;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
}

export type NetworkKind = 'wifi' | 'cellular' | 'ethernet' | 'offline' | 'unknown';

export interface NetworkTransition {
  fromKind: NetworkKind;
  toKind: NetworkKind;
  fromLabel: string;
  toLabel: string;
  effectiveType: string | null;
  downlinkMbps: number | null;
  ts: number;
}

export interface NetworkStatus {
  online: boolean;
  kind: NetworkKind;
  label: string;
  effectiveType: string | null;
  downlinkMbps: number | null;
}

function getConnection(): NetworkInformationLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike;
    mozConnection?: NetworkInformationLike;
    webkitConnection?: NetworkInformationLike;
  };
  return nav.connection ?? nav.mozConnection ?? nav.webkitConnection ?? null;
}

function normalizeKind(online: boolean, rawType?: string): NetworkKind {
  if (!online) return 'offline';
  const t = (rawType || '').toLowerCase();
  if (t === 'wifi') return 'wifi';
  if (t === 'cellular' || t === 'wimax') return 'cellular';
  if (t === 'ethernet') return 'ethernet';
  return 'unknown';
}

export function networkKindLabel(kind: NetworkKind, effectiveType?: string | null): string {
  switch (kind) {
    case 'wifi':
      return 'Wi-Fi';
    case 'cellular':
      return effectiveType ? `Seluler (${effectiveType.toUpperCase()})` : 'Seluler';
    case 'ethernet':
      return 'Ethernet';
    case 'offline':
      return 'Offline';
    default:
      return effectiveType ? `Online (${effectiveType.toUpperCase()})` : 'Online';
  }
}

function readNetworkStatus(): NetworkStatus {
  const online = typeof navigator === 'undefined' ? true : navigator.onLine;
  const conn = getConnection();
  const kind = normalizeKind(online, conn?.type);
  const effectiveType = typeof conn?.effectiveType === 'string' ? conn.effectiveType : null;
  const downlinkMbps =
    typeof conn?.downlink === 'number' && Number.isFinite(conn.downlink) ? conn.downlink : null;
  return {
    online,
    kind,
    label: networkKindLabel(kind, effectiveType),
    effectiveType,
    downlinkMbps,
  };
}

export function useNetworkMonitor(opts?: {
  onTransition?: (transition: NetworkTransition) => void;
}): NetworkStatus {
  const [status, setStatus] = useState<NetworkStatus>(() => readNetworkStatus());
  const prevRef = useRef<NetworkStatus>(status);
  const onTransitionRef = useRef(opts?.onTransition);
  onTransitionRef.current = opts?.onTransition;

  useEffect(() => {
    const handleChange = () => {
      const next = readNetworkStatus();
      const prev = prevRef.current;
      prevRef.current = next;
      setStatus(next);

      const kindChanged = prev.kind !== next.kind;
      const onlineChanged = prev.online !== next.online;
      const effectiveChanged =
        prev.online &&
        next.online &&
        prev.effectiveType !== next.effectiveType &&
        next.kind !== 'unknown';

      if (kindChanged || onlineChanged || effectiveChanged) {
        onTransitionRef.current?.({
          fromKind: prev.kind,
          toKind: next.kind,
          fromLabel: prev.label,
          toLabel: next.label,
          effectiveType: next.effectiveType,
          downlinkMbps: next.downlinkMbps,
          ts: Date.now(),
        });
      }
    };

    const conn = getConnection();
    window.addEventListener('online', handleChange);
    window.addEventListener('offline', handleChange);
    conn?.addEventListener?.('change', handleChange);

    return () => {
      window.removeEventListener('online', handleChange);
      window.removeEventListener('offline', handleChange);
      conn?.removeEventListener?.('change', handleChange);
    };
  }, []);

  return status;
}
