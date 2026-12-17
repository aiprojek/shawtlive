export interface EncryptedConfigEnvelope {
  format: 'shawtlive-encrypted-config';
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  innerFormat: 'json' | 'buttrc';
  salt: string;
  iv: string;
  ciphertext: string;
}

export const CONFIG_CRYPTO_ITERATIONS = 310_000;
export const CONFIG_CRYPTO_MIN_ITERATIONS = 100_000;
export const CONFIG_CRYPTO_MAX_ITERATIONS = 2_000_000;
export const CONFIG_CRYPTO_MIN_PASSPHRASE = 6;
const SALT_BYTES = 16;
const IV_BYTES = 12;

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Browser ini tidak mendukung enkripsi Web Crypto.');
  }
  return subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x2000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    for (let j = 0; j < slice.length; j += 1) {
      bin += String.fromCharCode(slice[j]);
    }
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usage: KeyUsage[],
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const baseKey = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usage,
  );
}

export function isEncryptedConfigText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{')) return false;
  try {
    const parsed = JSON.parse(trimmed) as { format?: unknown };
    return parsed?.format === 'shawtlive-encrypted-config';
  } catch {
    return false;
  }
}

export async function encryptConfigText(
  plaintext: string,
  passphrase: string,
  innerFormat: 'json' | 'buttrc',
): Promise<string> {
  if (passphrase.length < CONFIG_CRYPTO_MIN_PASSPHRASE) {
    throw new Error(`Frasa sandi minimal ${CONFIG_CRYPTO_MIN_PASSPHRASE} karakter.`);
  }
  const subtle = getSubtle();
  const salt = new Uint8Array(new ArrayBuffer(SALT_BYTES));
  const iv = new Uint8Array(new ArrayBuffer(IV_BYTES));
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveAesKey(passphrase, salt, CONFIG_CRYPTO_ITERATIONS, ['encrypt']);
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuf = await subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

  const envelope: EncryptedConfigEnvelope = {
    format: 'shawtlive-encrypted-config',
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: CONFIG_CRYPTO_ITERATIONS,
    cipher: 'AES-256-GCM',
    innerFormat,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
  };
  return JSON.stringify(envelope, null, 2);
}

export async function decryptConfigText(
  envelopeText: string,
  passphrase: string,
): Promise<{ plaintext: string; innerFormat: 'json' | 'buttrc' }> {
  if (!passphrase) {
    throw new Error('Masukkan frasa sandi untuk membuka cadangan terenkripsi.');
  }

  let raw: unknown;
  try {
    raw = JSON.parse(envelopeText.trim());
  } catch {
    throw new Error('Format file cadangan terenkripsi tidak valid.');
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Format file cadangan terenkripsi tidak valid.');
  }
  const env = raw as Record<string, unknown>;
  if (
    env.format !== 'shawtlive-encrypted-config' ||
    env.version !== 1 ||
    env.kdf !== 'PBKDF2-SHA256' ||
    env.cipher !== 'AES-256-GCM'
  ) {
    throw new Error('Versi atau format enkripsi cadangan tidak didukung.');
  }

  const iterations = Number(env.iterations);
  if (
    !Number.isInteger(iterations) ||
    iterations < CONFIG_CRYPTO_MIN_ITERATIONS ||
    iterations > CONFIG_CRYPTO_MAX_ITERATIONS
  ) {
    throw new Error('Parameter enkripsi file tidak valid atau di luar batas aman.');
  }

  if (
    typeof env.salt !== 'string' ||
    typeof env.iv !== 'string' ||
    typeof env.ciphertext !== 'string'
  ) {
    throw new Error('Data enkripsi pada file cadangan tidak lengkap.');
  }

  let salt: Uint8Array<ArrayBuffer>;
  let iv: Uint8Array<ArrayBuffer>;
  let ciphertext: Uint8Array<ArrayBuffer>;
  try {
    salt = base64ToBytes(env.salt);
    iv = base64ToBytes(env.iv);
    ciphertext = base64ToBytes(env.ciphertext);
  } catch {
    throw new Error('Data cadangan terenkripsi rusak.');
  }

  if (salt.byteLength !== SALT_BYTES || iv.byteLength !== IV_BYTES || ciphertext.byteLength < 16) {
    throw new Error('Header cadangan terenkripsi tidak valid.');
  }

  const subtle = getSubtle();
  const key = await deriveAesKey(passphrase, salt, iterations, ['decrypt']);

  try {
    const plainBuf = await subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    const plaintext = new TextDecoder('utf-8', { fatal: true }).decode(plainBuf);
    const innerFormat = env.innerFormat === 'buttrc' ? 'buttrc' : 'json';
    return { plaintext, innerFormat };
  } catch {
    throw new Error('Frasa sandi salah atau file cadangan rusak.');
  }
}
