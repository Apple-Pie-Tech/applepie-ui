import { expect, Page, Route, test } from '@playwright/test';

import { primeSignedInSession } from './helpers/auth';

/**
 * The four map states from ADR-0002: a signed-out visitor sees the bundled
 * sample map under a "Sample data" banner, a signed-in user sees only their own
 * map (empty is a valid map, not an error), a failed load is an explicit error
 * and never the sample, and signing out discards the user's map.
 */

// Labels that do not exist in the bundled sample, so seeing one proves the
// user's map is on screen, and not seeing one proves it is gone.
const USER_UNIVERSE = {
  edges: [{ source_id: 'point-kyoto-1', target_id: 'point-tide-1' }],
  points: [
    { id: 'point-kyoto-1', is_central: true, is_synthetic: false, label: 'Kyoto' },
    { id: 'point-kyoto-2', is_central: false, is_synthetic: false, label: 'Kyoto' },
    { id: 'point-tide-1', is_central: true, is_synthetic: false, label: 'Tide pools' },
  ],
} as const;

const EMPTY_UNIVERSE = { edges: [], points: [] } as const;

// A topic that only the bundled sample map has.
const SAMPLE_ONLY_TOPIC = 'Ms. Pereira';
const SIGNED_IN_AUTHORIZATION = 'Bearer access-token';
const SESSION_STORAGE_KEY = 'sb-example-auth-token';

type ProvisionRequest = {
  authorization: string | null;
  path: string;
};

type UniverseReply = { body: object; status: number };

test.describe('map states', () => {
  test('signed out shows the sample map with a banner and never calls the API', async ({ page }) => {
    const requests = await mockProvisionApi(page, { body: USER_UNIVERSE, status: 200 });

    await page.goto('/universe');

    await expect(page.getByText('Sample data', { exact: true })).toBeVisible();
    await expectTopicSearchable(page, SAMPLE_ONLY_TOPIC);
    await page.waitForLoadState('networkidle');
    expect(requests).toEqual([]);
  });

  test('signed in shows the user map, sends the bearer token, and has no sample banner', async ({ page }) => {
    const requests = await mockProvisionApi(page, { body: USER_UNIVERSE, status: 200 });

    await primeSignedInSession(page, '/universe');

    await expectTopicSearchable(page, 'Kyoto');
    await expect(page.getByText('Sample data', { exact: true })).toHaveCount(0);
    await expectTopicNotSearchable(page, SAMPLE_ONLY_TOPIC);

    const universeRequests = requests.filter((request) => request.path === '/universe');
    const podcastRequests = requests.filter((request) => request.path === '/podcasts');
    expect(universeRequests.length).toBeGreaterThan(0);
    expect(podcastRequests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request.authorization, `${request.path} must carry the bearer token`).toBe(SIGNED_IN_AUTHORIZATION);
    }
  });

  test('an empty map shows how many memories and topics are stored', async ({ page }) => {
    await mockProvisionApi(page, { body: { ...EMPTY_UNIVERSE, memory_count: 1, topic_count: 0 }, status: 200 });

    await primeSignedInSession(page, '/universe');

    await expect(page.getByText('1 memory stored and 0 topics found')).toBeVisible();
    await expect(page.getByText('No memories yet. Record one to start your map.')).toHaveCount(0);
  });

  test('a signed-in user with no data sees an empty map, not an error or the sample', async ({ page }) => {
    // A server from before memory_count/topic_count: the old text.
    await mockProvisionApi(page, { body: EMPTY_UNIVERSE, status: 200 });

    await primeSignedInSession(page, '/universe');

    await expect(page.getByText('No memories yet. Record one to start your map.')).toBeVisible();
    await expect(page.getByText('Sample data', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/Couldn’t load your universe/)).toHaveCount(0);
    await expectTopicNotSearchable(page, SAMPLE_ONLY_TOPIC);
  });

  test('a failed load shows an explicit error and never the sample map', async ({ page }) => {
    await mockProvisionApi(page, { body: { detail: 'Mocked outage' }, status: 500 });

    await primeSignedInSession(page, '/universe');

    await expect(page.getByText('Couldn’t load your universe. Mocked outage.')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByText('Sample data', { exact: true })).toHaveCount(0);
    await expectTopicNotSearchable(page, 'Mom');
  });

  test('a 401 while signed in drops the rejected session and asks the user to sign in again', async ({ page }) => {
    await mockProvisionApi(page, { body: { detail: 'unauthorized' }, status: 401 });
    await page.route('**/auth/v1/logout**', (route) => route.fulfill({ status: 204 }));

    await primeSignedInSession(page, '/universe');

    await expect(page).toHaveURL(/\/auth\?/);
    await expect(page.getByText('Sign in to see your universe')).toBeVisible();
    await expect
      .poll(() => page.evaluate((key) => window.localStorage.getItem(key), SESSION_STORAGE_KEY))
      .toBeNull();
  });

  test('a 401 with an empty body still asks the user to sign in again', async ({ page }) => {
    await mockProvisionApi(page, { body: {}, status: 200 });
    // Registered after the mock, so it wins: a gateway or proxy 401 often has
    // no JSON body at all.
    await page.route('**/universe', (route) =>
      route.request().resourceType() === 'document'
        ? route.continue()
        : route.fulfill({ body: '', status: 401 }),
    );
    await page.route('**/auth/v1/logout**', (route) => route.fulfill({ status: 204 }));

    await primeSignedInSession(page, '/universe');

    await expect(page).toHaveURL(/\/auth\?/);
    await expect(page.getByText('Sign in to see your universe')).toBeVisible();
  });

  test('returning to the map reloads it, keeping the old map on screen until the new one arrives', async ({ page }) => {
    const reply: UniverseReply = { body: USER_UNIVERSE, status: 200 };
    const requests = await mockProvisionApi(page, reply);

    await primeSignedInSession(page, '/universe');
    await expectTopicSearchable(page, 'Kyoto');
    const loadsBefore = requests.filter((request) => request.path === '/universe').length;

    // A memory recorded meanwhile gave the user a new topic.
    reply.body = {
      edges: [],
      points: [...USER_UNIVERSE.points, { id: 'point-garden-1', is_central: true, is_synthetic: false, label: 'Garden' }],
    };
    await page.getByRole('tab', { name: 'Account' }).click();
    await page.getByRole('tab', { name: 'Universe' }).click();

    await expectTopicSearchable(page, 'Garden');
    expect(requests.filter((request) => request.path === '/universe').length).toBe(loadsBefore + 1);
  });

  test('a failed reload on return keeps the map that is already on screen', async ({ page }) => {
    const reply: UniverseReply = { body: USER_UNIVERSE, status: 200 };
    await mockProvisionApi(page, reply);

    await primeSignedInSession(page, '/universe');
    await expectTopicSearchable(page, 'Kyoto');

    reply.status = 500;
    reply.body = { detail: 'Mocked outage' };
    await page.getByRole('tab', { name: 'Account' }).click();
    await page.getByRole('tab', { name: 'Universe' }).click();

    await page.waitForLoadState('networkidle');
    await expect(page.getByText(/Couldn’t load your universe/)).toHaveCount(0);
    await expectTopicSearchable(page, 'Kyoto');
  });

  test('signing out discards the user map and shows the sample map again', async ({ page }) => {
    const requests = await mockProvisionApi(page, { body: USER_UNIVERSE, status: 200 });
    await page.route('**/auth/v1/logout**', (route) => route.fulfill({ status: 204 }));

    await primeSignedInSession(page, '/universe');
    await expectTopicSearchable(page, 'Kyoto');

    await page.getByRole('tab', { name: 'Account' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByText('Signed out. Use Google to return any time.')).toBeVisible();
    const requestsAtSignOut = requests.length;

    await page.getByRole('tab', { name: 'Universe' }).click();

    await expect(page.getByText('Sample data', { exact: true })).toBeVisible();
    await expectTopicNotSearchable(page, 'Kyoto');
    await expectTopicSearchable(page, SAMPLE_ONLY_TOPIC);
    await page.waitForLoadState('networkidle');
    expect(requests.length).toBe(requestsAtSignOut);
  });
});

async function expectTopicSearchable(page: Page, label: string) {
  await openSearch(page, label);
  await expect(page.getByRole('button', { name: `Open topic ${label} from search` })).toBeVisible({ timeout: 10_000 });
  await page.getByLabel('Close search').click();
}

async function expectTopicNotSearchable(page: Page, label: string) {
  await openSearch(page, label);
  await expect(page.getByText('No matching topics yet')).toBeVisible();
  await page.getByLabel('Close search').click();
}

async function openSearch(page: Page, query: string) {
  await page.getByLabel('Search memories').click();
  await page.getByPlaceholder('Search places, people, feelings').fill(query);
}

/**
 * Answers the provision API and records each call with its Authorization
 * header. The UI route `/universe` shares a path with the API endpoint, so
 * document requests are let through to load the app.
 */
async function mockProvisionApi(page: Page, universe: UniverseReply) {
  const requests: ProvisionRequest[] = [];

  const record = (respond: (route: Route) => Promise<void>) => async (route: Route) => {
    const request = route.request();
    if (request.resourceType() === 'document') {
      await route.continue();
      return;
    }

    const headers = await request.allHeaders();
    requests.push({ authorization: headers.authorization ?? null, path: new URL(request.url()).pathname });
    await respond(route);
  };

  // Read per request, so a test can change the reply mid-test.
  await page.route('**/universe', record((route) => fulfillJson(route, universe.status, universe.body)));
  await page.route('**/podcasts', record((route) => fulfillJson(route, 200, [])));
  await page.route('**/podcasts/*', record((route) => fulfillJson(route, 404, { detail: 'Not found' })));

  return requests;
}

async function fulfillJson(route: Route, status: number, body: object) {
  await route.fulfill({ body: JSON.stringify(body), contentType: 'application/json', status });
}
