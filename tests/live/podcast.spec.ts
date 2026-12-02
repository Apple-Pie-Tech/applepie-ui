import { expect, test, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { api, env, primeSession, shot, signIn, topics, universe, type Session } from './helpers';

// S8 (test plan): podcasts. The deployed web build cannot hold a subscription, so
// 8.1 records the gate there, and 8.2–8.4 run the same UI code from a local
// development build (LIVE_BASE_URL=http://localhost:8082) pointed at the dev
// services, with the development-only subscription switch on.

const DEPLOYED = process.env.LIVE_DEPLOYED_URL ?? '';
const LOCAL = process.env.LIVE_BASE_URL ?? '';
const state: { a?: Session; b?: Session; label?: string; podcastId?: string } = {};

/**
 * Dev's services allow only the dev site's origin (CORS_ALLOW_ORIGINS). The local
 * build runs on localhost, so the test forwards its API calls from Node and adds
 * the CORS header; the request reaching the service is unchanged.
 */
async function bridgeCors(page: Page) {
  for (const base of [env.provisionUrl(), env.ingestUrl()]) {
    await page.route(`${base}/**`, async (route) => {
      const origin = route.request().headers().origin ?? '*';
      const cors = {
        'access-control-allow-origin': origin,
        'access-control-allow-credentials': 'true',
        'access-control-allow-headers': 'authorization, content-type, x-api-key',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
      };
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: cors });
        return;
      }
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), ...cors } });
    });
  }
}

async function openGenerateMenu(page: Page, label: string) {
  await expect(page.getByText('Loading your universe…')).toHaveCount(0, { timeout: 60_000 });
  // Topic names are hidden on the map below 18 memories, so open it from search.
  await page.getByLabel('Search memories').click();
  await page.getByPlaceholder('Search places, people, feelings').fill(label);
  await page.getByRole('button', { name: `Open topic ${label} from search` }).click();
  await page.getByText('Generate something').click();
  await expect(page.getByText('Podcast episode', { exact: true }).first()).toBeVisible();
}

test.describe.serial('live podcast', () => {
  test.beforeAll(async () => {
    state.a = await signIn(1);
    state.b = await signIn(2);
    const byTopic = topics(await universe(state.a));
    state.label = [...byTopic].sort((x, y) => y[1].chunks.length - x[1].chunks.length)[0][0];
    console.log(`podcast topic: ${state.label}`);
  });

  test('8.1 deployed web app: podcast needs a subscription', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: DEPLOYED });
    await primeSession(context, state.a!);
    const page = await context.newPage();
    await page.goto('/universe');
    await openGenerateMenu(page, state.label!);
    await page.getByText('Podcast episode', { exact: true }).first().click();
    await expect(
      page.getByText(/Podcast generation requires an active subscription\.|Checking your subscription…/),
    ).toBeVisible({ timeout: 15_000 });
    await shot(page, 'S8.1-deployed-subscription-gate');
  });

  test('8.2–8.3 local build: generate, wait for Ready, restore on reload', async ({ browser }) => {
    test.setTimeout(15 * 60_000);
    const context = await browser.newContext({ baseURL: LOCAL });
    await primeSession(context, state.a!, { 'applepie.test.activeEntitlements': JSON.stringify(['podcast_generation']) });
    const page = await context.newPage();
    await bridgeCors(page);
    await page.goto('/universe');
    await openGenerateMenu(page, state.label!);

    const created = page.waitForResponse(
      (r) => r.url().startsWith(`${env.provisionUrl()}/podcasts`) && r.request().method() === 'POST',
      { timeout: 60_000 },
    );
    await page.getByText('Podcast episode', { exact: true }).first().click();
    const response = await created;
    expect(response.status(), 'POST /podcasts').toBeLessThan(300);
    state.podcastId = String(((await response.json()) as { id: string }).id);
    await shot(page, 'S8.2-submitted');
    await expect(page.getByText('Podcast ready to revisit')).toBeVisible({ timeout: 12 * 60_000 });
    await shot(page, 'S8.2-ready');

    await page.reload();
    await openGenerateMenu(page, state.label!);
    await expect(page.getByText('Podcast ready to revisit')).toBeVisible({ timeout: 30_000 });
    await shot(page, 'S8.3-restored-after-reload');
  });

  test('8.4 podcast files are real audio and a real image', async () => {
    const detail = await api(`/podcasts/${state.podcastId}`, state.a!);
    expect(detail.status).toBe(200);
    const job = (await detail.json()) as { status: string; label: string; audio_url: string; cover_url?: string; script?: unknown };
    expect(job.status).toBe('completed');
    expect(job.label).toBe(state.label);

    const audio = Buffer.from(await (await fetch(job.audio_url)).arrayBuffer());
    expect(audio.subarray(0, 4).toString('ascii'), 'RIFF header').toBe('RIFF');
    const byteRate = audio.readUInt32LE(28);
    const seconds = (audio.length - 44) / byteRate;
    console.log(`8.4 podcast: ${seconds.toFixed(1)} s, ${audio.length} bytes`);
    expect(seconds).toBeGreaterThan(60);
    const wav = path.join(env.evidenceDir(), 'S8.4-podcast.wav');
    writeFileSync(wav, audio);
    writeFileSync(path.join(env.evidenceDir(), 'S8.4-podcast-script.json'), JSON.stringify(job.script ?? null, null, 2));

    expect(job.cover_url, 'cover_url').toBeTruthy();
    const cover = Buffer.from(await (await fetch(job.cover_url!)).arrayBuffer());
    const magic = cover.subarray(0, 4).toString('hex');
    console.log(`8.4 cover: ${cover.length} bytes, magic ${magic}`);
    expect(['89504e47', 'ffd8ffe0', 'ffd8ffe1', 'ffd8ffdb', '52494646'].some((m) => magic.startsWith(m.slice(0, 6)))).toBe(true);
    writeFileSync(path.join(env.evidenceDir(), 'S8.4-cover.bin'), cover);
  });

  test('9.3 user B cannot see A’s podcast', async () => {
    const other = await api(`/podcasts/${state.podcastId}`, state.b!);
    expect(other.status, 'B fetching A’s podcast').toBe(404);
    const list = (await (await api('/podcasts', state.b!)).json()) as { id: string }[];
    expect(list.map((p) => p.id)).not.toContain(state.podcastId);
    const own = (await (await api('/podcasts', state.a!)).json()) as { id: string }[];
    expect(own.map((p) => p.id)).toContain(state.podcastId);
  });
});
