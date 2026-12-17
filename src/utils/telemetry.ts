import { APP_VERSION } from '../data/appInfo';
import { getMetaString, setMetaString } from './localDb';

export type TelemetryCategory = 'Bug' | 'Saran Fitur' | 'Pesan';

export type TelemetryResult =
  | { ok: true; action: 'ping' | 'feedback' }
  | { ok: false; reason: string; status?: number };

export interface FeedbackSubmission {
  category: TelemetryCategory;
  subject?: string;
  message: string;
  contact?: string;
  radioName?: string;
}

const DEVICE_ID_STORAGE_KEY = 'shawtlive_device_id';
const DEVICE_ID_META_KEY = 'device_id';
const ENDPOINT_OVERRIDE_KEY = 'shawtlive_cf_endpoint';
const DEFAULT_STREAM_INFO_NAME = 'Radio ShawtLive';
const DEFAULT_SERVER_NAME = 'Server Radio';
const REQUEST_TIMEOUT_MS = 10_000;

interface CapacitorLike {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    App?: {
      addListener?: (
        eventName: 'appStateChange',
        cb: (state: { isActive: boolean }) => void,
      ) => Promise<{ remove: () => Promise<void> }> | { remove: () => void };
    };
  };
}

interface NavigatorUADataLike {
  platform?: string;
  getHighEntropyValues?: (
    hints: string[],
  ) => Promise<{ model?: string; platform?: string; platformVersion?: string }>;
}

function getCapacitor(): CapacitorLike | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { Capacitor?: CapacitorLike }).Capacitor;
}

export function getActiveRadioName(streamInfoName?: string, serverName?: string): string {
  const info = String(streamInfoName ?? '')
    .replace(/[\r\n\0]+/g, ' ')
    .trim();
  if (info && info !== DEFAULT_STREAM_INFO_NAME) {
    return info.slice(0, 120);
  }
  const srv = String(serverName ?? '')
    .replace(/[\r\n\0]+/g, ' ')
    .trim();
  if (srv && srv !== DEFAULT_SERVER_NAME) {
    return srv.slice(0, 120);
  }
  return '';
}

export function getLocalDateString(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isNativeRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = getCapacitor();
  if (cap?.isNativePlatform?.()) return true;
  if ('__TAURI_INTERNALS__' in window || '__TAURI__' in window) return true;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (ua.includes('Electron')) return true;
  const proto = window.location?.protocol || '';
  return proto === 'file:' || proto === 'capacitor:' || proto === 'tauri:' || proto === 'app:';
}

function sanitizeEndpointUrl(raw: string | undefined | null): string | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function getTelemetryEndpoint(): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      const override = sanitizeEndpointUrl(localStorage.getItem(ENDPOINT_OVERRIDE_KEY));
      if (override) return override;
    }
  } catch {
    // Ignore restricted localStorage access
  }

  const envEndpoint = sanitizeEndpointUrl(
    import.meta.env?.VITE_TELEMETRY_ENDPOINT as string | undefined,
  );
  if (envEndpoint) return envEndpoint;

  const envWorker = sanitizeEndpointUrl(
    import.meta.env?.VITE_TELEMETRY_WORKER_URL as string | undefined,
  );
  if (envWorker) return envWorker;

  return isNativeRuntime() ? null : '/api/register';
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `sl-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function isValidDeviceId(val: string | null): val is string {
  return Boolean(val && /^[a-zA-Z0-9._:-]{8,100}$/.test(val));
}

let cachedDeviceId: string | null = null;
let inflightDeviceId: Promise<string> | null = null;

export function getOrCreateDeviceId(): Promise<string> {
  if (cachedDeviceId) return Promise.resolve(cachedDeviceId);
  if (inflightDeviceId) return inflightDeviceId;

  inflightDeviceId = (async () => {
    const fromDb = await getMetaString(DEVICE_ID_META_KEY);
    if (isValidDeviceId(fromDb)) {
      cachedDeviceId = fromDb;
      return fromDb;
    }

    let fromLocal: string | null = null;
    try {
      if (typeof localStorage !== 'undefined') {
        fromLocal = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      }
    } catch {
      fromLocal = null;
    }

    const id = isValidDeviceId(fromLocal) ? fromLocal : generateUuid();
    cachedDeviceId = id;
    const savedDb = await setMetaString(DEVICE_ID_META_KEY, id);
    if (!savedDb) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
        }
      } catch {
        // Ignore restricted storage
      }
    } else if (fromLocal) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(DEVICE_ID_STORAGE_KEY);
        }
      } catch {
        // Ignore
      }
    }
    return id;
  })().finally(() => {
    inflightDeviceId = null;
  });

  return inflightDeviceId;
}

function detectRuntimeLabel(): string {
  if (typeof window === 'undefined') return 'Browser';
  const cap = getCapacitor();
  if (cap?.isNativePlatform?.()) {
    const plat = cap.getPlatform?.();
    if (plat === 'android') return 'Android App (APK)';
    if (plat === 'ios') return 'iOS App';
    return 'Native App';
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (ua.includes('Electron')) return 'Desktop (Electron)';
  if ('__TAURI_INTERNALS__' in window || '__TAURI__' in window) return 'Desktop (Tauri)';
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    Boolean((navigator as unknown as { standalone?: boolean })?.standalone);
  return standalone ? 'PWA' : 'Browser';
}

let cachedDeviceType: string | null = null;

export async function detectDeviceType(): Promise<string> {
  if (cachedDeviceType) return cachedDeviceType;
  const runtime = detectRuntimeLabel();

  if (typeof navigator === 'undefined') {
    cachedDeviceType = `Perangkat Tidak Dikenal · ${runtime}`;
    return cachedDeviceType;
  }

  let label = '';
  const uaData = (navigator as unknown as { userAgentData?: NavigatorUADataLike }).userAgentData;
  if (uaData?.getHighEntropyValues) {
    try {
      const hints = await uaData.getHighEntropyValues(['model', 'platform', 'platformVersion']);
      const model = (hints.model || '').trim();
      const platform = (hints.platform || uaData.platform || '').trim();
      const majorVer = (hints.platformVersion || '').split('.')[0]?.trim() || '';
      if (model && platform) {
        label =
          majorVer && majorVer !== '0'
            ? `${model} (${platform} ${majorVer})`
            : `${model} (${platform})`;
      } else if (platform) {
        label = platform;
      }
    } catch {
      // Fall back to userAgent string
    }
  }

  if (!label) {
    const ua = navigator.userAgent || '';
    const androidMatch = ua.match(/Android\s+([0-9.]+)/i);
    if (androidMatch) {
      const modelMatch = ua.match(/Android\s+[0-9.]+;\s*([^;)]+)/i);
      const model = modelMatch?.[1]?.replace(/\s*Build\/.*$/i, '').trim();
      const major = androidMatch[1].split('.')[0];
      label = model && model.toUpperCase() !== 'K' ? `${model} (Android ${major})` : `Android ${major}`;
    } else if (/iPhone/i.test(ua)) {
      label = 'iPhone (iOS)';
    } else if (/iPad/i.test(ua)) {
      label = 'iPad (iPadOS)';
    } else if (/Windows/i.test(ua)) {
      label = 'Windows';
    } else if (/Macintosh|Mac OS X/i.test(ua)) {
      label = 'macOS';
    } else if (/CrOS/i.test(ua)) {
      label = 'ChromeOS';
    } else if (/Linux/i.test(ua)) {
      label = 'Linux';
    } else {
      label = 'Perangkat Tidak Dikenal';
    }
  }

  cachedDeviceType = `${label} · ${runtime}`.slice(0, 160);
  return cachedDeviceType;
}

async function postTelemetry(
  action: 'ping' | 'feedback',
  payload: Record<string, unknown>,
): Promise<TelemetryResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, reason: 'offline' };
  }

  const endpoint = getTelemetryEndpoint();
  if (!endpoint) {
    return { ok: false, reason: 'telemetry_endpoint_not_configured' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return { ok: false, reason: 'invalid_non_json_response', status: res.status };
    }

    if (res.ok && json?.status === 'success') {
      return { ok: true, action };
    }

    const serverMsg = typeof json?.message === 'string' && json.message.trim() ? json.message.trim() : '';
    return {
      ok: false,
      reason: serverMsg || `http_${res.status}`,
      status: res.status,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, reason: 'timeout' };
    }
    return { ok: false, reason: 'network_error' };
  } finally {
    clearTimeout(timer);
  }
}

let hasPingedThisSession = false;
let lastPingedLocalDate = '';
let inflightPing: Promise<TelemetryResult> | null = null;

export function needsSessionPing(): boolean {
  return !hasPingedThisSession || lastPingedLocalDate !== getLocalDateString();
}

export function sendAppOpenPing(radioName = ''): Promise<TelemetryResult> {
  const today = getLocalDateString();
  if (hasPingedThisSession && lastPingedLocalDate === today) {
    return Promise.resolve({ ok: true, action: 'ping' });
  }
  if (inflightPing) return inflightPing;

  inflightPing = (async () => {
    const [deviceId, deviceType] = await Promise.all([
      getOrCreateDeviceId(),
      detectDeviceType(),
    ]);
    const cleanRadio = String(radioName || '')
      .replace(/[\r\n\0]+/g, ' ')
      .trim()
      .slice(0, 120);

    const result = await postTelemetry('ping', {
      action: 'ping',
      device_id: deviceId,
      device_type: deviceType,
      radio_name: cleanRadio,
      app_version: APP_VERSION,
      local_date: today,
    });

    if (result.ok) {
      hasPingedThisSession = true;
      lastPingedLocalDate = today;
    }
    return result;
  })().finally(() => {
    inflightPing = null;
  });

  return inflightPing;
}

export async function submitFeedback(input: FeedbackSubmission): Promise<TelemetryResult> {
  const rawMessage = input.message.replace(/\0+/g, '').trim().slice(0, 1500);
  if (!rawMessage) {
    return { ok: false, reason: 'empty_message' };
  }
  const cleanSubject = String(input.subject ?? '')
    .replace(/[\r\n\0]+/g, ' ')
    .trim()
    .slice(0, 120);
  const formattedMessage = cleanSubject ? `[${cleanSubject}] ${rawMessage}` : rawMessage;
  const cleanContact = String(input.contact ?? '')
    .replace(/[\r\n\0]+/g, ' ')
    .trim()
    .slice(0, 160);
  const cleanRadio = String(input.radioName ?? '')
    .replace(/[\r\n\0]+/g, ' ')
    .trim()
    .slice(0, 120);

  const [deviceId, deviceType] = await Promise.all([
    getOrCreateDeviceId(),
    detectDeviceType(),
  ]);

  return postTelemetry('feedback', {
    action: 'feedback',
    device_id: deviceId,
    device_type: deviceType,
    radio_name: cleanRadio,
    category: input.category,
    message: formattedMessage,
    contact: cleanContact,
    app_version: APP_VERSION,
  });
}

export function subscribeNativeResume(onResume: () => void): () => void {
  const plugin = getCapacitor()?.Plugins?.App;
  if (!plugin?.addListener) return () => {};
  let removed = false;
  let handle: { remove: () => void | Promise<void> } | null = null;
  try {
    const maybePromise = plugin.addListener('appStateChange', (state) => {
      if (state?.isActive) onResume();
    });
    if (maybePromise && typeof (maybePromise as Promise<unknown>).then === 'function') {
      void (maybePromise as Promise<{ remove: () => Promise<void> }>).then((h) => {
        if (removed) void h.remove();
        else handle = h;
      });
    } else if (maybePromise) {
      handle = maybePromise as { remove: () => void };
    }
  } catch {
    return () => {};
  }
  return () => {
    removed = true;
    if (handle) void handle.remove();
  };
}
