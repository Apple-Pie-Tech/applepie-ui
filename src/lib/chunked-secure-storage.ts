// A Supabase-compatible storage adapter that keeps values in SecureStore.
//
// SecureStore restricts keys to alphanumerics, `.`, `-` and `_`, and some iOS
// releases refused values above roughly 2048 bytes. A Supabase session (two
// JWTs plus the user object) is usually larger than that, so each value is
// split into chunks under the byte limit:
//
//   <key>.n    -> manifest "<generation>:<count>", e.g. "a:3"
//   <key>.a.0  -> first chunk of generation a, <key>.a.1 -> second, ...
//
// An overwrite writes the new value's chunks under the other generation
// (a <-> b) and only then rewrites the manifest, so the manifest always names
// a complete set of chunks: if the app dies mid-write, the previous value is
// still read back intact. The old generation is deleted after the flip.
//
// Values written before generations existed have a bare count as manifest and
// chunks at <key>.0, <key>.1, ...; they are still read, and replaced on the
// next write.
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
  async function readManifest(baseKey: string) {
    return parseManifest(await secure.getItem(manifestKey(baseKey)));
  }

  async function readSecure(key: string) {
    const baseKey = sanitizeSecureStoreKey(key);
    const manifest = await readManifest(baseKey);

    if (manifest === null) {
      return null;
    }

    const chunks = await Promise.all(
      range(manifest.count).map((index) => secure.getItem(chunkKey(baseKey, manifest.generation, index))),
    );

    // Writes never leave the manifest pointing at missing chunks, so a gap
    // means the store lost entries; a partial session is worse than none,
    // because Supabase would fail to parse it.
    if (chunks.some((chunk) => chunk === null)) {
      return null;
    }

    return chunks.join('');
  }

  async function writeSecure(key: string, value: string) {
    const baseKey = sanitizeSecureStoreKey(key);
    const previous = await readManifest(baseKey);
    const generation = previous?.generation === 'a' ? 'b' : 'a';
    const chunks = splitByUtf8Bytes(value, chunkByteLimit);

    await Promise.all(chunks.map((chunk, index) => secure.setItem(chunkKey(baseKey, generation, index), chunk)));
    await secure.setItem(manifestKey(baseKey), `${generation}:${chunks.length}`);

    if (previous) {
      await deleteChunks(baseKey, previous);
    }
  }

  async function deleteChunks(baseKey: string, { count, generation }: Manifest) {
    await Promise.all(range(count).map((index) => secure.removeItem(chunkKey(baseKey, generation, index))));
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
      const manifest = await readManifest(baseKey);

      // Manifest first: once it is gone the value reads as absent, whatever
      // happens to the chunk deletes.
      await secure.removeItem(manifestKey(baseKey));
      if (manifest) {
        await deleteChunks(baseKey, manifest);
      }
      await legacy?.removeItem(key);
    },
    setItem: writeSecure,
  };
}

// null generation: the original layout, chunks directly under <key>.<index>.
type Generation = 'a' | 'b' | null;
type Manifest = { count: number; generation: Generation };

function manifestKey(baseKey: string) {
  return `${baseKey}.n`;
}

function chunkKey(baseKey: string, generation: Generation, index: number) {
  return generation === null ? `${baseKey}.${index}` : `${baseKey}.${generation}.${index}`;
}

function parseManifest(raw: string | null): Manifest | null {
  const match = raw === null ? null : /^(?:([ab]):)?(\d+)$/.exec(raw);

  if (match === null) {
    return null;
  }

  return { count: Number(match[2]), generation: (match[1] as 'a' | 'b' | undefined) ?? null };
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
