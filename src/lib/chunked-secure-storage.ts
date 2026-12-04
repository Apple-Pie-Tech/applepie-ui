// A Supabase-compatible storage adapter that keeps values in SecureStore.
//
// SecureStore restricts keys to alphanumerics, `.`, `-` and `_`, and some iOS
// releases refused values above roughly 2048 bytes. A Supabase session (two
// JWTs plus the user object) is usually larger than that, so each value is
// split into chunks under the byte limit:
//
//   <key>.n  -> number of chunks
//   <key>.0  -> first chunk, <key>.1 -> second chunk, ...
//
// Installs that stored the session in AsyncStorage keep it: the first read
// that finds no secure value moves the legacy value across and deletes it.
//
// Pure TypeScript with injected stores, so it runs under `node --test`.

export type KeyValueStore = {
  getItem: (key: string) => Promise<string | null>;
  removeItem: (key: string) => Promise<void>;
  setItem: (key: string, value: string) => Promise<void>;
};

// Below the historical ~2048-byte iOS limit, with headroom.
const DEFAULT_CHUNK_BYTE_LIMIT = 1800;
const DISALLOWED_KEY_CHARACTERS = /[^A-Za-z0-9._-]/g;

export function sanitizeSecureStoreKey(key: string) {
  return key.replace(DISALLOWED_KEY_CHARACTERS, '_');
}

export function createChunkedSecureStorage({
  chunkByteLimit = DEFAULT_CHUNK_BYTE_LIMIT,
  legacy,
  secure,
}: {
  chunkByteLimit?: number;
  legacy?: KeyValueStore;
  secure: KeyValueStore;
}): KeyValueStore {
  async function readSecure(key: string) {
    const baseKey = sanitizeSecureStoreKey(key);
    const count = parseChunkCount(await secure.getItem(countKey(baseKey)));

    if (count === null) {
      return null;
    }

    const chunks = await Promise.all(range(count).map((index) => secure.getItem(chunkKey(baseKey, index))));

    // A missing chunk means an interrupted write; a partial session is worse
    // than none, because Supabase would fail to parse it.
    if (chunks.some((chunk) => chunk === null)) {
      return null;
    }

    return chunks.join('');
  }

  async function writeSecure(key: string, value: string) {
    const baseKey = sanitizeSecureStoreKey(key);
    const previousCount = parseChunkCount(await secure.getItem(countKey(baseKey))) ?? 0;
    const chunks = splitByUtf8Bytes(value, chunkByteLimit);

    await Promise.all(chunks.map((chunk, index) => secure.setItem(chunkKey(baseKey, index), chunk)));
    await secure.setItem(countKey(baseKey), String(chunks.length));
    await deleteChunks(baseKey, chunks.length, previousCount);
  }

  async function deleteChunks(baseKey: string, from: number, to: number) {
    const stale = range(Math.max(0, to - from)).map((offset) => chunkKey(baseKey, from + offset));
    await Promise.all(stale.map((staleKey) => secure.removeItem(staleKey)));
  }

  async function migrateFromLegacy(key: string) {
    if (!legacy) {
      return null;
    }

    const legacyValue = await legacy.getItem(key);
    if (legacyValue === null) {
      return null;
    }

    try {
      await writeSecure(key, legacyValue);
      await legacy.removeItem(key);
    } catch (error) {
      // Keep the legacy copy so the next start can retry; the user stays
      // signed in either way.
      console.warn('[secure-storage] could not move a value out of AsyncStorage', error);
    }

    return legacyValue;
  }

  return {
    async getItem(key) {
      const value = await readSecure(key);

      return value ?? migrateFromLegacy(key);
    },
    async removeItem(key) {
      const baseKey = sanitizeSecureStoreKey(key);
      const count = parseChunkCount(await secure.getItem(countKey(baseKey))) ?? 0;

      await deleteChunks(baseKey, 0, count);
      await secure.removeItem(countKey(baseKey));
      await legacy?.removeItem(key);
    },
    setItem: writeSecure,
  };
}

function countKey(baseKey: string) {
  return `${baseKey}.n`;
}

function chunkKey(baseKey: string, index: number) {
  return `${baseKey}.${index}`;
}

function parseChunkCount(raw: string | null) {
  if (raw === null || !/^\d+$/.test(raw)) {
    return null;
  }

  return Number(raw);
}

function range(length: number) {
  return Array.from({ length }, (_, index) => index);
}

// Splits on code-point boundaries so a surrogate pair is never cut in half.
function splitByUtf8Bytes(value: string, byteLimit: number) {
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const character of value) {
    const characterBytes = utf8ByteLength(character);

    if (currentBytes + characterBytes > byteLimit && current) {
      chunks.push(current);
      current = '';
      currentBytes = 0;
    }

    current += character;
    currentBytes += characterBytes;
  }

  // An empty string is still one (empty) chunk, so it reads back as '' not null.
  chunks.push(current);

  return chunks;
}

function utf8ByteLength(character: string) {
  const codePoint = character.codePointAt(0) ?? 0;

  if (codePoint <= 0x7f) return 1;
  if (codePoint <= 0x7ff) return 2;
  if (codePoint <= 0xffff) return 3;
  return 4;
}
