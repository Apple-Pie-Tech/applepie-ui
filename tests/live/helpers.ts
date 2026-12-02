import { chromium, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

// Live-suite plumbing: real Supabase sessions for the test users, a fake
// microphone that plays a speech clip, and read-only AWS lookups on dev.

export const REGION = 'us-east-1';
export const VECTOR_BUCKET = 'applepie-dev-vectors-950165721765';
export const AUDIO_BUCKET = 'applepie-dev-audio-950165721765';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; see tests/live/README.md`);
  return value.replace(/\/+$/, '');
}

export const env = {
  supabaseUrl: () => required('SUPABASE_URL'),
  supabaseKey: () => required('SUPABASE_PUBLISHABLE_KEY'),
  ingestUrl: () => required('LIVE_INGEST_URL'),
  provisionUrl: () => required('LIVE_PROVISION_URL'),
  clipsDir: () => required('LIVE_CLIPS_DIR'),
  evidenceDir: () => {
    const dir = required('LIVE_EVIDENCE_DIR');
    mkdirSync(dir, { recursive: true });
    return dir;
  },
};

export type Clip = { id: string; keywords: string[]; text: string };
export type Speaker = { voice: string; clips: Clip[] };
export const CLIPS: Record<'A' | 'B', Speaker> = JSON.parse(
  readFileSync(path.join(__dirname, 'clips.json'), 'utf8'),
);

export function clipSeconds(clip: Clip): number {
  const bytes = readFileSync(path.join(env.clipsDir(), `${clip.id}.wav`)).length - 44;
  return bytes / 32_000;
}

export type Session = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  expires_in: number;
  token_type: string;
  user: { id: string; email: string };
};

function readTestUsers(): Record<string, string> {
  const file = path.join(homedir(), '.config/applepie/test-users.env');
  return Object.fromEntries(
    readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line && !line.startsWith('#') && line.includes('='))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]),
  );
}

export async function signIn(n: 1 | 2 | 3): Promise<Session> {
  const users = readTestUsers();
  const response = await fetch(`${env.supabaseUrl()}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: env.supabaseKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: users[`TEST_USER_${n}_EMAIL`], password: users[`TEST_USER_${n}_PASSWORD`] }),
  });
  if (!response.ok) throw new Error(`sign-in for test user ${n} failed: HTTP ${response.status}`);
  return (await response.json()) as Session;
}

export function storageKey(): string {
  const ref = new URL(env.supabaseUrl()).hostname.split('.')[0];
  return `sb-${ref}-auth-token`;
}

/** The same localStorage entry the app writes after a Google sign-in. */
export async function primeSession(context: BrowserContext, session: Session | null, extra?: Record<string, string>) {
  await context.addInitScript(
    ({ key, value, extraEntries }) => {
      if (window.sessionStorage.getItem('live-primed')) return;
      window.sessionStorage.setItem('live-primed', '1');
      if (value) window.localStorage.setItem(key, value);
      for (const [k, v] of Object.entries(extraEntries)) window.localStorage.setItem(k, v);
    },
    { key: storageKey(), value: session ? JSON.stringify(session) : '', extraEntries: extra ?? {} },
  );
}

/** A browser whose microphone plays one speech clip, looping. */
export async function launchWithMicrophone(clip: Clip): Promise<Browser> {
  return chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${path.join(env.clipsDir(), `${clip.id}.wav`)}`,
    ],
  });
}

export async function api(urlPath: string, session: Session | null, init?: RequestInit) {
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string>) };
  if (session) headers.Authorization = `Bearer ${session.access_token}`;
  return fetch(`${env.provisionUrl()}${urlPath}`, { ...init, headers });
}

export type UniversePoint = { id: string; label: string; audio_url?: string; is_central: boolean; is_synthetic: boolean };
export type Universe = { points: UniversePoint[]; edges: { source_id: string; target_id: string }[] };

export async function universe(session: Session): Promise<Universe> {
  const response = await api('/universe', session);
  expect(response.status, '/universe status').toBe(200);
  return (await response.json()) as Universe;
}

export function topics(u: Universe): Map<string, { chunks: UniversePoint[]; centre?: UniversePoint }> {
  const result = new Map<string, { chunks: UniversePoint[]; centre?: UniversePoint }>();
  for (const point of u.points) {
    const entry = result.get(point.label) ?? { chunks: [] };
    if (point.is_central) entry.centre = point;
    else entry.chunks.push(point);
    result.set(point.label, entry);
  }
  return result;
}

export function aws(args: string[]): unknown {
  const out = execFileSync('aws', [...args, '--region', REGION, '--output', 'json'], { encoding: 'utf8' });
  return out.trim() ? JSON.parse(out) : null;
}

export function indexName(userId: string): string {
  return `user-${createHash('sha256').update(userId).digest('hex').slice(0, 32)}`;
}

export type StoredVector = { key: string; metadata: Record<string, unknown> };

export function storedVectors(userId: string): StoredVector[] {
  const vectors: StoredVector[] = [];
  let token: string | undefined;
  do {
    const page = aws([
      's3vectors', 'list-vectors', '--vector-bucket-name', VECTOR_BUCKET, '--index-name', indexName(userId),
      '--return-metadata', ...(token ? ['--next-token', token] : []),
    ]) as { vectors: StoredVector[]; nextToken?: string };
    vectors.push(...page.vectors);
    token = page.nextToken;
  } while (token);
  return vectors;
}

export async function shot(page: Page, name: string) {
  await page.screenshot({ path: path.join(env.evidenceDir(), `${name}.png`), fullPage: true });
}

export async function waitFor<T>(what: string, probe: () => Promise<T | null>, timeoutMs: number, everyMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
}
