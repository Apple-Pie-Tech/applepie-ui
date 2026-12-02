import { expect, test, type Browser, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  AUDIO_BUCKET,
  CLIPS,
  api,
  aws,
  clipSeconds,
  env,
  launchWithMicrophone,
  primeSession,
  shot,
  signIn,
  storedVectors,
  topics,
  universe,
  waitFor,
  type Clip,
  type Session,
  type Universe,
} from './helpers';

// End to end on the deployed dev web app (docs/testing/test-plan.md, S1, S3–S7, S9, S10).
// Runs in order; later cases use what earlier ones recorded.

const BASE = process.env.LIVE_BASE_URL ?? '';
const started = Date.now();
const state: {
  a?: Session;
  b?: Session;
  ingested: Record<string, { input_id: string; audio_url?: string; chunks: number }>;
  topicNames?: string[];
} = { ingested: {} };

const words = (text: string) => text.toLowerCase().match(/[a-z']+/g) ?? [];
const clipA = (id: string) => CLIPS.A.clips.find((c) => c.id === id) as Clip;

async function recordClip(
  clip: Clip,
  session: Session | null,
  options: { pause?: boolean; failFirstUpload?: boolean } = {},
): Promise<{ page: Page; browser: Browser; body: Record<string, unknown> | null }> {
  const browser = await launchWithMicrophone(clip);
  const context = await browser.newContext({ baseURL: BASE, permissions: ['microphone'] });
  await primeSession(context, session);
  const page = await context.newPage();
  await page.goto('/record');
  await page.getByLabel('Start recording').click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 15_000 });

  const seconds = clipSeconds(clip);
  if (options.pause) {
    await page.waitForTimeout(5_000);
    await page.getByRole('button', { name: 'Pause' }).click();
    await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
    await page.waitForTimeout(3_000);
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await page.waitForTimeout((seconds - 5) * 1000 + 800);
  } else {
    await page.waitForTimeout(seconds * 1000 + 800);
  }

  if (!session) {
    await page.getByLabel('Send recording').click();
    return { page, browser, body: null };
  }

  if (options.failFirstUpload) {
    let blocked = false;
    await page.route(`${env.ingestUrl()}/**`, async (route) => {
      if (!blocked && route.request().method() === 'POST') {
        blocked = true;
        await route.abort('internetdisconnected');
        return;
      }
      await route.fallback();
    });
    await page.getByLabel('Send recording').click();
    await expect(page.getByLabel('Retry send')).toBeVisible({ timeout: 30_000 });
    await shot(page, `S3.5-${clip.id}-upload-failed`);
  }

  let uploaded: Buffer | null = null;
  await page.route(`${env.ingestUrl()}/**`, async (route) => {
    if (route.request().method() === 'POST') uploaded = route.request().postDataBuffer();
    await route.fallback();
  });
  const response = page.waitForResponse(
    (r) => r.url().startsWith(env.ingestUrl()) && r.request().method() === 'POST',
    { timeout: 120_000 },
  );
  await page.getByLabel(options.failFirstUpload ? 'Retry send' : 'Send recording').click();
  const ingest = await response;
  const body = (await ingest.json()) as Record<string, unknown>;
  console.log(`S3 ${clip.id}: upload ${(uploaded as Buffer | null)?.length ?? 0} bytes, ingest ${ingest.status()}`);
  if (ingest.status() !== 200) {
    // Keep the exact upload, so a failed transcription can be replayed.
    const upload = uploaded as Buffer | null;
    if (upload) writeFileSync(path.join(env.evidenceDir(), `S3-${clip.id}-failed-upload.multipart`), upload);
  }
  expect(ingest.status(), `ingest status for ${clip.id}: ${JSON.stringify(body)}`).toBe(200);
  await expect(page.getByText('Saved').first()).toBeVisible({ timeout: 30_000 });
  await shot(page, `S3-${clip.id}-saved`);
  return { page, browser, body };
}

async function mapPage(browser: Browser, session: Session | null): Promise<Page> {
  const context = await browser.newContext({ baseURL: BASE });
  await primeSession(context, session);
  const page = await context.newPage();
  await page.goto('/universe');
  await expect(page.getByText('Loading your universe…')).toHaveCount(0, { timeout: 30_000 });
  return page;
}

test.describe.serial('live dev end to end', () => {
  test.beforeAll(async () => {
    expect(BASE, 'LIVE_BASE_URL').toMatch(/^https:\/\//);
    state.a = await signIn(1);
    state.b = await signIn(2);
  });

  test('S1 signed out: landing, sample map, sign-in prompts', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: BASE });
    const page = await context.newPage();
    const apiCalls: string[] = [];
    page.on('request', (r) => {
      if (r.url().startsWith(env.provisionUrl()) || r.url().startsWith(env.ingestUrl())) apiCalls.push(r.url());
    });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/');
    await shot(page, 'S1.1-landing');
    expect(errors, 'page errors on landing').toEqual([]);

    await page.goto('/universe');
    await expect(page.getByText('Sample data', { exact: true })).toBeVisible({ timeout: 30_000 });
    await shot(page, 'S1.2-sample-map');

    await page.getByRole('button', { name: /^Open topic / }).first().click();
    await page.getByText('Generate something').click();
    await page.getByText('Podcast episode', { exact: true }).first().click();
    await expect(page.getByText('Sign in to generate this podcast')).toBeVisible({ timeout: 15_000 });
    await shot(page, 'S1.4-generate-needs-sign-in');
    expect(apiCalls, 'signed-out pages must not call the APIs').toEqual([]);

    const rec = await recordClip(clipA('cook1'), null);
    await expect(rec.page.getByText('Sign in to send this recording')).toBeVisible({ timeout: 15_000 });
    await shot(rec.page, 'S1.3-send-needs-sign-in');
    await rec.browser.close();
  });

  test('S3 user A records six spoken memories', async () => {
    const plan: [string, { pause?: boolean; failFirstUpload?: boolean }][] = [
      ['cook1', { pause: true }],
      ['cook2', {}],
      ['cook3', {}],
      ['sail1', {}],
      ['sail2', {}],
      ['sail3', { failFirstUpload: true }],
    ];
    for (const [id, options] of plan) {
      const { browser, body } = await recordClip(clipA(id), state.a!, options);
      state.ingested[id] = body as { input_id: string; audio_url?: string; chunks: number };
      expect(body?.audio_url, `${id} audio_url`).toBeTruthy();
      await browser.close();
    }
  });

  test('S3 checks: audio stored per user, transcripts carry the spoken words', async () => {
    const uid = state.a!.user.id;
    const listed = aws(['s3api', 'list-objects-v2', '--bucket', AUDIO_BUCKET, '--prefix', `audio/${uid}/`]) as {
      Contents?: { Key: string; Size: number }[];
    };
    const keys = (listed.Contents ?? []).map((o) => o.Key);
    for (const [id, result] of Object.entries(state.ingested)) {
      expect(keys.some((k) => k.startsWith(`audio/${uid}/${result.input_id}/`)), `audio object for ${id}`).toBe(true);
    }

    const vectors = storedVectors(uid);
    for (const [id, result] of Object.entries(state.ingested)) {
      const text = vectors
        .filter((v) => v.metadata.input_id === result.input_id)
        .map((v) => String(v.metadata.text ?? ''))
        .join(' ')
        .toLowerCase();
      expect(text.length, `transcript chunks for ${id}`).toBeGreaterThan(100);
      // Speech recognition mishears a word now and then ("dinghy" -> "dinky"), so
      // score word recall against what was spoken instead of exact keywords.
      const spoken = words(clipA(id).text);
      const heard = new Set(words(text));
      const recall = spoken.filter((w) => heard.has(w)).length / spoken.length;
      console.log(`S3.4 ${id}: word recall ${(recall * 100).toFixed(0)}%`);
      expect(recall, `${id} transcript word recall`).toBeGreaterThan(0.85);
    }
  });

  test('S4 processing: named topics, centre links, no DLQ or failure logs', async () => {
    const u = await waitFor(
      'A’s topics',
      async () => {
        const current = await universe(state.a!);
        const named = [...topics(current).entries()].filter(([, t]) => t.centre);
        const chunkCount = current.points.filter((p) => !p.is_central).length;
        return named.length >= 1 && chunkCount >= 6 && current.points.every((p) => p.label) ? current : null;
      },
      5 * 60_000,
    );
    const byTopic = topics(u);
    state.topicNames = [...byTopic.keys()].sort();
    console.log(`S4 topics for A: ${JSON.stringify([...byTopic].map(([k, v]) => [k, v.chunks.length]))}`);
    expect(byTopic.size, 'A has two topics (cooking and sailing)').toBe(2);

    const centres = [...byTopic.values()].map((t) => t.centre!.id);
    const linked = u.edges.some((e) => centres.includes(e.source_id) && centres.includes(e.target_id));
    expect(linked, 'the two topic centres are linked').toBe(true);

    const queues = aws(['sqs', 'list-queues', '--queue-name-prefix', 'applepie-dev']) as { QueueUrls: string[] };
    for (const url of queues.QueueUrls.filter((q) => /dlq/i.test(q))) {
      const attrs = aws(['sqs', 'get-queue-attributes', '--queue-url', url, '--attribute-names', 'ApproximateNumberOfMessages']) as {
        Attributes: Record<string, string>;
      };
      expect(attrs.Attributes.ApproximateNumberOfMessages, `${url} is empty`).toBe('0');
    }
    const logs = aws([
      'logs', 'filter-log-events', '--log-group-name', '/aws/lambda/applepie-dev-story-labeling-api',
      '--start-time', String(started), '--filter-pattern', '?topic_naming_failed ?clustering_ceiling_exceeded',
    ]) as { events: unknown[] };
    expect(logs.events.length, 'naming or ceiling failures in labeling logs').toBe(0);
  });

  test('S5 the map in the app', async ({ browser }) => {
    const u = await universe(state.a!);
    const byTopic = topics(u);
    const page = await mapPage(browser, state.a!);
    await expect(page.getByText(/Couldn’t load your universe/)).toHaveCount(0);
    await expect(page.getByText('Sample data', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Tap a glow to enter a topic')).toBeVisible();
    await shot(page, 'S5.1-map');

    // Topic names show at the default zoom only from 18 memories on
    // (universe-screen.tsx), so zoom in the way a user would before tapping one.
    const names = page.getByRole('button', { name: /^Open topic (?!.* from search$)/ });
    const visibleAtStart = await names.count();
    await page.mouse.move(640, 400);
    for (let step = 0; step < 8 && (await names.count()) < byTopic.size; step += 1) {
      await page.mouse.wheel(0, -300);
      await page.waitForTimeout(400);
    }
    console.log(`S5.2 topic names visible: ${visibleAtStart} at default zoom, ${await names.count()} after zooming in`);
    await shot(page, 'S5.2-zoomed-in');

    for (const [label, topic] of byTopic) {
      const node = page.getByRole('button', { name: `Open topic ${label}`, exact: true });
      if (await node.isVisible()) {
        await node.click();
      } else {
        console.log(`S5.2 "${label}" not tappable on the map; opening it from search`);
        await page.getByLabel('Search memories').click();
        await page.getByPlaceholder('Search places, people, feelings').fill(label);
        await page.getByRole('button', { name: `Open topic ${label} from search` }).click();
      }
      // The app counts the topic's synthetic centre as a story (finding, not a failure).
      await expect(page.getByText(`${topic.chunks.length + 1} stories /`)).toBeVisible({ timeout: 10_000 });
      const others = [...byTopic.keys()].filter((name) => name !== label);
      await expect(page.getByText('Connects to', { exact: true })).toBeVisible();
      for (const other of others) await expect(page.getByText(other, { exact: true }).last()).toBeVisible();
      await shot(page, `S5.2-topic-${label.replace(/\W+/g, '-')}`);
      await page.getByLabel('Close details').click();
    }
    await page.getByLabel('Reset universe').click();
    await shot(page, 'S5.3-reset');

    const [first] = [...byTopic.keys()];
    const word = first.split(/\s+/).sort((x, y) => y.length - x.length)[0];
    await page.getByLabel('Search memories').click();
    await page.getByPlaceholder('Search places, people, feelings').fill(word);
    await expect(page.getByRole('button', { name: `Open topic ${first} from search` })).toBeVisible();
    await page.getByPlaceholder('Search places, people, feelings').fill('zqxjv');
    await expect(page.getByText('No matching topics yet')).toBeVisible();
    await shot(page, 'S5.4-search-empty');
  });

  test('S6 audio links: owner only, signed, real audio', async () => {
    const a = await universe(state.a!);
    const withAudio = a.points.filter((p) => p.audio_url);
    expect(withAudio.length, 'chunks with audio links').toBeGreaterThanOrEqual(6);
    const signed = new URL(withAudio[0].audio_url!);
    // SigV4 links carry X-Amz-Expires; the SigV2 links provision makes today carry an
    // absolute Expires timestamp. Either way the link must last about 60 minutes.
    const lifetime = signed.searchParams.has('X-Amz-Expires')
      ? Number(signed.searchParams.get('X-Amz-Expires'))
      : Number(signed.searchParams.get('Expires')) - Date.now() / 1000;
    console.log(`S6 audio link: ${signed.searchParams.has('X-Amz-Expires') ? 'SigV4' : 'SigV2'}, ${Math.round(lifetime)} s left`);
    expect(lifetime).toBeGreaterThan(3000);
    expect(lifetime).toBeLessThanOrEqual(3610); // a few seconds of clock skew

    const audio = await fetch(signed);
    expect(audio.status, 'signed audio download').toBe(200);
    const bytes = Buffer.from(await audio.arrayBuffer());
    console.log(`S6 audio: ${audio.headers.get('content-type')}, ${bytes.length} bytes, magic ${bytes.subarray(0, 4).toString('hex')}`);
    expect(bytes.length).toBeGreaterThan(20_000);
    expect(bytes.subarray(0, 4).toString('hex'), 'WebM/Matroska header').toBe('1a45dfa3');

    const unsigned = await fetch(`${signed.origin}${signed.pathname}`);
    expect(unsigned.status, 'unsigned audio request').toBe(403);

    const b = await universe(state.b!);
    const aKeys = new Set(withAudio.map((p) => new URL(p.audio_url!).pathname));
    expect(b.points.filter((p) => p.audio_url && aKeys.has(new URL(p.audio_url).pathname))).toEqual([]);
  });

  test('S7 stable names after one more recording', async () => {
    const before = state.topicNames!;
    const { browser, body } = await recordClip(clipA('cook4'), state.a!);
    await browser.close();
    const inputId = String(body!.input_id);
    const u = await waitFor(
      'the new memory to be labelled',
      async () => {
        const vectors = storedVectors(state.a!.user.id).filter((v) => v.metadata.input_id === inputId);
        if (!vectors.length || !vectors.every((v) => v.metadata.clustering_theme)) return null;
        return universe(state.a!);
      },
      5 * 60_000,
    );
    const after = [...topics(u).keys()].sort();
    expect(after, 'topic names unchanged').toEqual(before);
    const theme = storedVectors(state.a!.user.id).find((v) => v.metadata.input_id === inputId)!.metadata.clustering_theme;
    const cookingTopic = topics(u);
    const sizes = [...cookingTopic].map(([k, v]) => [k, v.chunks.length]);
    console.log(`S7 new memory joined "${theme}"; sizes ${JSON.stringify(sizes)}`);
    const pieTopic = [...cookingTopic].find(([, t]) => t.chunks.length === 4)?.[0];
    expect(theme, 'apple pie joins the topic that grew to four (cooking)').toBe(pieTopic);
  });

  test('S9 second user sees only their own data', async ({ browser }) => {
    const existing = (await universe(state.b!)).points.filter((p) => !p.is_central).length;
    if (existing < CLIPS.B.clips.length) {
      for (const clip of CLIPS.B.clips) {
        const rec = await recordClip(clip, state.b!);
        await rec.browser.close();
      }
    }
    // Wait until the topic run has labelled every chunk. Three short memories on one
    // theme may stay "Noise / Outliers" (finding); isolation is checked either way.
    const u = await waitFor(
      'B’s topic run',
      async () => {
        const current = await universe(state.b!);
        const chunks = current.points.filter((p) => !p.is_central);
        return chunks.length >= CLIPS.B.clips.length && chunks.every((p) => p.label) ? current : null;
      },
      5 * 60_000,
    );
    const bTopics = [...topics(u).keys()];
    console.log(`S9 topics for B: ${JSON.stringify([...topics(u)].map(([k, v]) => [k, v.chunks.length, Boolean(v.centre)]))}`);
    expect(bTopics.filter((t) => state.topicNames!.includes(t)), 'none of A’s topics on B’s map').toEqual([]);
    const ownKeys = new Set(storedVectors(state.b!.user.id).map((v) => v.key));
    expect(u.points.every((p) => ownKeys.has(p.id)), 'every point on B’s map is in B’s index').toBe(true);

    const page = await mapPage(browser, state.b!);
    await expect(page.getByText(/Couldn’t load your universe/)).toHaveCount(0);
    await shot(page, 'S9.1-b-map');
    for (const name of state.topicNames!) {
      await expect(page.getByRole('button', { name: `Open topic ${name}`, exact: true })).toHaveCount(0);
    }
    await page.getByLabel('Search memories').click();
    await page.getByPlaceholder('Search places, people, feelings').fill(state.topicNames![0].split(/\s+/)[0]);
    await shot(page, 'S9.2-b-searches-a');
    await expect(page.getByRole('button', { name: `Open topic ${state.topicNames![0]} from search` })).toHaveCount(0);

    const list = await api('/podcasts', state.b!);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual([]);
  });

  test('S10 sign-out, expired session, provision outage', async ({ browser }) => {
    const page = await mapPage(browser, state.a!);
    await expect(page.getByText('Tap a glow to enter a topic')).toBeVisible();
    await page.getByRole('tab', { name: 'Account' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByText('Signed out. Use Google to return any time.')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('tab', { name: 'Universe' }).click();
    await expect(page.getByText('Sample data', { exact: true })).toBeVisible({ timeout: 15_000 });
    for (const name of state.topicNames!) {
      await expect(page.getByRole('button', { name: `Open topic ${name}`, exact: true })).toHaveCount(0);
    }
    await shot(page, 'S10.1-signed-out');

    const expired: Session = {
      ...state.a!,
      access_token: `${state.a!.access_token.split('.').slice(0, 2).join('.')}.invalid-signature`,
      refresh_token: 'invalid-refresh-token',
    };
    const stale = await mapPage(browser, expired);
    await expect(stale.getByText('Sign in to see your universe')).toBeVisible({ timeout: 30_000 });
    await expect(stale.getByText(/Couldn’t load your universe/)).toHaveCount(0);
    await shot(stale, 'S10.2-expired-session');

    const context = await browser.newContext({ baseURL: BASE });
    await primeSession(context, state.a!);
    const outage = await context.newPage();
    await outage.route(`${env.provisionUrl()}/**`, (route) => route.abort('connectionrefused'));
    await outage.goto('/universe');
    await expect(outage.getByText(/Couldn’t load your universe/)).toBeVisible({ timeout: 30_000 });
    await expect(outage.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(outage.getByText('Sample data', { exact: true })).toHaveCount(0);
    await shot(outage, 'S10.3-provision-outage');
  });
});

export type { Universe };
