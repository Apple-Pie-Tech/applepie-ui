import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createChunkedSecureStorage, sanitizeSecureStoreKey, type KeyValueStore } from './chunked-secure-storage.ts';

const SESSION_KEY = 'sb-example-auth-token';
const SECURE_KEY_PATTERN = /^[A-Za-z0-9._-]+$/;

function createMemoryStore(initial: Record<string, string> = {}) {
  const entries = new Map(Object.entries(initial));
  const store: KeyValueStore = {
    getItem: async (key) => entries.get(key) ?? null,
    setItem: async (key, value) => {
      entries.set(key, value);
    },
    removeItem: async (key) => {
      entries.delete(key);
    },
  };

  return { entries, store };
}

function setup({ legacy = {}, chunkByteLimit = 16 }: { legacy?: Record<string, string>; chunkByteLimit?: number } = {}) {
  const secure = createMemoryStore();
  const legacyStore = createMemoryStore(legacy);
  const storage = createChunkedSecureStorage({
    chunkByteLimit,
    legacy: legacyStore.store,
    secure: secure.store,
  });

  return { legacy: legacyStore.entries, secure: secure.entries, storage };
}

describe('createChunkedSecureStorage', () => {
  it('returns null when nothing is stored anywhere', async () => {
    const { storage } = setup();

    assert.equal(await storage.getItem(SESSION_KEY), null);
  });

  it('round-trips a value that spans several chunks', async () => {
    const { secure, storage } = setup();
    const value = JSON.stringify({ access_token: 'a'.repeat(50), refresh_token: 'r'.repeat(20) });

    await storage.setItem(SESSION_KEY, value);

    assert.ok(secure.size > 2, 'expected the value to be split into several chunks');
    assert.equal(await storage.getItem(SESSION_KEY), value);
  });

  it('keeps every chunk within the byte limit, multi-byte characters included', async () => {
    const { secure, storage } = setup({ chunkByteLimit: 8 });
    const value = 'Zoë 🍎 Müller 🍏 ünïcödé'.repeat(3);

    await storage.setItem(SESSION_KEY, value);

    for (const stored of secure.values()) {
      assert.ok(Buffer.byteLength(stored, 'utf8') <= 8, `chunk "${stored}" exceeds the byte limit`);
    }
    assert.equal(await storage.getItem(SESSION_KEY), value);
  });

  it('round-trips an empty string', async () => {
    const { storage } = setup();

    await storage.setItem(SESSION_KEY, '');

    assert.equal(await storage.getItem(SESSION_KEY), '');
  });

  it('removes stale chunks when an overwrite needs fewer of them', async () => {
    const { secure, storage } = setup();

    await storage.setItem(SESSION_KEY, 'x'.repeat(100));
    const chunkCountBefore = secure.size;
    await storage.setItem(SESSION_KEY, 'short');

    assert.equal(await storage.getItem(SESSION_KEY), 'short');
    assert.ok(secure.size < chunkCountBefore);
    assert.equal(secure.size, 2, 'expected one chunk plus the chunk-count entry');
  });

  it('removes every chunk and the count on removeItem', async () => {
    const { secure, storage } = setup();

    await storage.setItem(SESSION_KEY, 'y'.repeat(100));
    await storage.removeItem(SESSION_KEY);

    assert.equal(secure.size, 0);
    assert.equal(await storage.getItem(SESSION_KEY), null);
  });

  it('returns null rather than a truncated value when a chunk is missing', async () => {
    const { secure, storage } = setup();

    await storage.setItem(SESSION_KEY, 'z'.repeat(100));
    const [firstChunkKey] = [...secure.keys()].filter((key) => key.endsWith('.0'));
    secure.delete(firstChunkKey);

    assert.equal(await storage.getItem(SESSION_KEY), null);
  });

  it('keeps the previous value when an overwrite dies part-way through', async () => {
    const secure = createMemoryStore();
    const oldValue = 'o'.repeat(100);
    await createChunkedSecureStorage({ chunkByteLimit: 16, secure: secure.store }).setItem(SESSION_KEY, oldValue);

    // The app is killed after two of the new value's writes have landed.
    let writesLeft = 2;
    const dyingSecure: KeyValueStore = {
      ...secure.store,
      setItem: async (key, value) => {
        if (writesLeft === 0) {
          throw new Error('process killed');
        }
        writesLeft -= 1;
        await secure.store.setItem(key, value);
      },
    };
    await assert.rejects(
      createChunkedSecureStorage({ chunkByteLimit: 16, secure: dyingSecure }).setItem(SESSION_KEY, 'n'.repeat(100)),
    );

    const restarted = createChunkedSecureStorage({ chunkByteLimit: 16, secure: secure.store });
    assert.equal(await restarted.getItem(SESSION_KEY), oldValue);

    await restarted.setItem(SESSION_KEY, 'after restart');
    assert.equal(await restarted.getItem(SESSION_KEY), 'after restart');
  });

  it('reads and replaces a value written in the original count-only layout', async () => {
    const { secure, storage } = setup();
    secure.set(`${SESSION_KEY}.n`, '2');
    secure.set(`${SESSION_KEY}.0`, 'first-');
    secure.set(`${SESSION_KEY}.1`, 'second');

    assert.equal(await storage.getItem(SESSION_KEY), 'first-second');

    await storage.setItem(SESSION_KEY, 'new');
    assert.equal(await storage.getItem(SESSION_KEY), 'new');
    assert.equal(secure.has(`${SESSION_KEY}.0`), false);
    assert.equal(secure.has(`${SESSION_KEY}.1`), false);
    assert.equal(secure.size, 2, 'expected one chunk plus the manifest entry');
  });

  it('keeps separate keys apart', async () => {
    const { storage } = setup();

    await storage.setItem(SESSION_KEY, 'session');
    await storage.setItem(`${SESSION_KEY}-code-verifier`, 'verifier');

    assert.equal(await storage.getItem(SESSION_KEY), 'session');
    assert.equal(await storage.getItem(`${SESSION_KEY}-code-verifier`), 'verifier');
  });

  describe('migration from the legacy store', () => {
    it('moves a legacy value into secure storage once and deletes it from the legacy store', async () => {
      const value = JSON.stringify({ access_token: 'legacy'.repeat(10) });
      const { legacy, secure, storage } = setup({ legacy: { [SESSION_KEY]: value } });

      assert.equal(await storage.getItem(SESSION_KEY), value);
      assert.equal(legacy.has(SESSION_KEY), false);
      assert.ok(secure.size > 0);

      legacy.set(SESSION_KEY, 'must not be read again');
      assert.equal(await storage.getItem(SESSION_KEY), value);
    });

    it('prefers the secure value and leaves the legacy store alone when both exist', async () => {
      const { legacy, storage } = setup({ legacy: { [SESSION_KEY]: 'old' } });
      legacy.delete(SESSION_KEY);
      await storage.setItem(SESSION_KEY, 'new');
      legacy.set(SESSION_KEY, 'old');

      assert.equal(await storage.getItem(SESSION_KEY), 'new');
      assert.equal(legacy.get(SESSION_KEY), 'old');
    });

    it('keeps the legacy value, and still returns it, when the secure write fails', async () => {
      const legacyStore = createMemoryStore({ [SESSION_KEY]: 'legacy-session' });
      const failingSecure: KeyValueStore = {
        getItem: async () => null,
        removeItem: async () => {},
        setItem: async () => {
          throw new Error('keystore unavailable');
        },
      };
      const storage = createChunkedSecureStorage({ legacy: legacyStore.store, secure: failingSecure });

      assert.equal(await storage.getItem(SESSION_KEY), 'legacy-session');
      assert.equal(legacyStore.entries.get(SESSION_KEY), 'legacy-session');
    });

    it('also clears the legacy value on removeItem, so sign-out cannot resurrect it', async () => {
      const { legacy, storage } = setup({ legacy: { [SESSION_KEY]: 'stale' } });

      await storage.removeItem(SESSION_KEY);

      assert.equal(legacy.has(SESSION_KEY), false);
      assert.equal(await storage.getItem(SESSION_KEY), null);
    });
  });

  it('writes only keys that SecureStore accepts', async () => {
    const { secure, storage } = setup();

    await storage.setItem('sb:weird key/with@chars', 'v'.repeat(40));

    for (const key of secure.keys()) {
      assert.match(key, SECURE_KEY_PATTERN);
    }
    assert.equal(await storage.getItem('sb:weird key/with@chars'), 'v'.repeat(40));
  });
});

describe('sanitizeSecureStoreKey', () => {
  it('leaves an allowed key unchanged', () => {
    assert.equal(sanitizeSecureStoreKey('sb-abc_def.ghi-auth-token'), 'sb-abc_def.ghi-auth-token');
  });

  it('replaces every disallowed character with an underscore', () => {
    assert.equal(sanitizeSecureStoreKey('a b/c:d@é'), 'a_b_c_d__');
  });
});
