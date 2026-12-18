import type http from 'node:http';
import { isTrustedProxyAddress } from './ssrf.ts';

export const TELEMETRY_MAX_BYTES = 16 * 1024;
export const TELEMETRY_CATEGORIES = new Set(['Bug', 'Saran Fitur', 'Pesan'] as const);

const NATIVE_ORIGINS = new Set([
  'https://localhost',
  'capacitor://localhost',
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
  'app://-',
  'file://',
]);

export interface TelemetryEnvConfig {
  workerUrl: string;
  workerSecret: string;
  allowedOrigins: string[];
  appUrlHost: string;
}

export interface SanitizedTelemetryPayload {
  action: 'ping' | 'feedback';
  device_id: string;
  device_type: string;
  radio_name: string;
  app_version: string;
  local_date?: string;
  category?: 'Bug' | 'Saran Fitur' | 'Pesan';
  message?: string;
  contact?: string;
}

function cleanSingleLine(raw: unknown, maxLen: number): string {
  return String(raw ?? '')
    .replace(/[\r\n\0]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanMultiline(raw: unknown, maxLen: number): string {
  return String(raw ?? '')
    .replace(/\0+/g, '')
    .trim()
    .slice(0, maxLen);
}

export function normalizeTelemetryWorkerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function resolveTelemetryOrigin(
  req: http.IncomingMessage,
  extraAllowedOrigins: string[],
  appUrlHost: string,
): { allowed: boolean; allowOriginHeader: string | null } {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (!origin) {
    return { allowed: true, allowOriginHeader: null };
  }
  if (origin === 'null') {
    return { allowed: false, allowOriginHeader: null };
  }

  if (NATIVE_ORIGINS.has(origin)) {
    return { allowed: true, allowOriginHeader: origin };
  }

  if (extraAllowedOrigins.some((o) => o === origin)) {
    return { allowed: true, allowOriginHeader: origin };
  }

  let originHost = '';
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { allowed: false, allowOriginHeader: null };
    }
    originHost = parsed.host.toLowerCase();
  } catch {
    return { allowed: false, allowOriginHeader: null };
  }

  const allowedHosts = new Set<string>();
  const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
  if (hostHeader) allowedHosts.add(hostHeader);
  const remoteAddr = req.socket?.remoteAddress || '';
  const fwdHost = typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : '';
  if (fwdHost && isTrustedProxyAddress(remoteAddr)) {
    const parts = fwdHost.split(',').map((p) => p.trim().toLowerCase()).filter(Boolean);
    if (parts.length > 0) allowedHosts.add(parts[parts.length - 1]);
  }
  if (appUrlHost) allowedHosts.add(appUrlHost.toLowerCase());

  if (allowedHosts.has(originHost)) {
    return { allowed: true, allowOriginHeader: origin };
  }

  return { allowed: false, allowOriginHeader: null };
}

export function parseAndValidateTelemetryPayload(
  rawBody: unknown,
): { ok: true; payload: SanitizedTelemetryPayload } | { ok: false; error: string } {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { ok: false, error: 'invalid_json_payload' };
  }

  const src = rawBody as Record<string, unknown>;
  const rawAction = String(src.action ?? '').trim().toLowerCase();
  if (rawAction !== 'ping' && rawAction !== 'feedback') {
    return { ok: false, error: 'invalid_action' };
  }

  const deviceId = cleanSingleLine(src.device_id, 100);
  if (!deviceId || !/^[a-zA-Z0-9._:-]{8,100}$/.test(deviceId)) {
    return { ok: false, error: 'invalid_device_id' };
  }

  const deviceType = cleanSingleLine(src.device_type, 160) || 'Perangkat Tidak Dikenal';
  const radioName = cleanSingleLine(src.radio_name, 120);
  const appVersion = cleanSingleLine(src.app_version, 32);

  if (rawAction === 'ping') {
    const rawDate = cleanSingleLine(src.local_date, 16);
    const localDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : undefined;
    return {
      ok: true,
      payload: {
        action: 'ping',
        device_id: deviceId,
        device_type: deviceType,
        radio_name: radioName,
        app_version: appVersion,
        ...(localDate ? { local_date: localDate } : {}),
      },
    };
  }

  const rawCategory = cleanSingleLine(src.category, 32);
  const category = (
    TELEMETRY_CATEGORIES.has(rawCategory as 'Bug' | 'Saran Fitur' | 'Pesan')
      ? rawCategory
      : 'Pesan'
  ) as 'Bug' | 'Saran Fitur' | 'Pesan';
  const message = cleanMultiline(src.message, 2000);
  if (!message) {
    return { ok: false, error: 'empty_message' };
  }
  const contact = cleanSingleLine(src.contact, 160);

  return {
    ok: true,
    payload: {
      action: 'feedback',
      device_id: deviceId,
      device_type: deviceType,
      radio_name: radioName,
      app_version: appVersion,
      category,
      message,
      contact,
    },
  };
}
