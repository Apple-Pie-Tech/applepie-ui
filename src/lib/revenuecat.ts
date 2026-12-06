import { Platform } from 'react-native';
import type { CustomerInfo, CustomerInfoUpdateListener } from 'react-native-purchases';

import { getRequiredExpoPublicEnv } from '@/constants/env';

export type RevenueCatBootstrapState = {
  appUserId: string | null;
  configured: boolean;
  platform: 'android' | 'ios' | 'web';
};

export type RevenueCatEntitlementState = {
  activeEntitlements: string[];
  isEntitled: boolean;
};

export type RevenueCatCustomerState = RevenueCatBootstrapState & {
  customerInfo: CustomerInfo | null;
};

let configured = false;
let currentAppUserId: string | null = null;
let purchasesModulePromise: Promise<typeof import('react-native-purchases').default> | null = null;

const PODCASTS_AVAILABLE_TEST_OVERRIDE_KEY = 'applepie.test.podcastsAvailable';

/**
 * The one switch for every podcast entry point: the generate button and menu,
 * the long-press shortcut, the `?menu=generate` deep link, the podcast list
 * fetch and the podcast sign-in copy all read it.
 *
 * Native store builds: false. Subscriptions and the paywall are out of scope for
 * this release, so an installed app has no way to buy `podcast_generation`.
 * RevenueCat is not configured either, so the app needs no RevenueCat key.
 *
 * Web: true. `POST /podcasts` is the real gate: it accepts allow-listed users
 * and RevenueCat-entitled users and answers 403 to everyone else, so the web
 * app shows the entry points and lets the server decide.
 *
 * Dev web only, for the browser suite: `localStorage['applepie.test.podcastsAvailable'] = 'false'`
 * renders the native store behaviour in a browser.
 */
export function podcastsAvailable(): boolean {
  if (Platform.OS !== 'web') {
    return false;
  }

  return !isPodcastsHiddenByWebTestOverride();
}

export async function initializeRevenueCat(appUserId: string | null = null): Promise<RevenueCatBootstrapState> {
  if (Platform.OS === 'web') {
    return {
      appUserId,
      configured: false,
      platform: 'web',
    };
  }

  // Nothing in the app can use an entitlement while podcasts are hidden, so
  // RevenueCat stays unconfigured and its API key is never read: a store build
  // without EXPO_PUBLIC_REVENUECAT_*_API_KEY must not crash.
  if (!podcastsAvailable()) {
    return {
      appUserId,
      configured: false,
      platform: Platform.OS as RevenueCatBootstrapState['platform'],
    };
  }

  const Purchases = await getPurchasesModule();
  const apiKey = getRevenueCatApiKey();

  if (!configured) {
    Purchases.configure({ apiKey, appUserID: appUserId ?? undefined });
    configured = true;
    currentAppUserId = appUserId;
  }

  return {
    appUserId: currentAppUserId,
    configured: true,
    platform: Platform.OS as RevenueCatBootstrapState['platform'],
  };
}

export async function syncRevenueCatCustomerInfo(appUserId: string | null = null): Promise<RevenueCatCustomerState> {
  const bootstrapState = await initializeRevenueCat(appUserId);

  if (!bootstrapState.configured) {
    return {
      ...bootstrapState,
      customerInfo: getWebCustomerInfoOverride(),
    };
  }

  const Purchases = await getPurchasesModule();
  let customerInfo: CustomerInfo;

  if (currentAppUserId !== appUserId) {
    customerInfo = appUserId ? (await Purchases.logIn(appUserId)).customerInfo : await Purchases.logOut();
    currentAppUserId = appUserId;
  } else {
    customerInfo = await Purchases.getCustomerInfo();
  }

  return {
    ...bootstrapState,
    appUserId: currentAppUserId,
    customerInfo,
  };
}

export async function addRevenueCatCustomerInfoUpdateListener(
  listener: CustomerInfoUpdateListener,
): Promise<() => void> {
  if (Platform.OS === 'web' || !podcastsAvailable()) {
    return () => {};
  }

  const Purchases = await getPurchasesModule();
  Purchases.addCustomerInfoUpdateListener(listener);

  return () => {
    Purchases.removeCustomerInfoUpdateListener(listener);
  };
}

export async function restoreRevenueCatPurchases(): Promise<RevenueCatCustomerState> {
  const bootstrapState = await initializeRevenueCat(currentAppUserId);

  if (!bootstrapState.configured) {
    return {
      ...bootstrapState,
      appUserId: currentAppUserId,
      customerInfo: null,
    };
  }

  const Purchases = await getPurchasesModule();
  const customerInfo = await Purchases.restorePurchases();

  return {
    ...bootstrapState,
    appUserId: currentAppUserId,
    customerInfo,
  };
}

export function getRevenueCatEntitlementState(customerInfo: CustomerInfo | null | undefined): RevenueCatEntitlementState {
  const activeEntitlements = customerInfo ? Object.keys(customerInfo.entitlements.active).sort() : [];

  return {
    activeEntitlements,
    isEntitled: activeEntitlements.length > 0,
  };
}

function getRevenueCatApiKey() {
  if (Platform.OS === 'ios') {
    return getRequiredExpoPublicEnv('EXPO_PUBLIC_REVENUECAT_IOS_API_KEY');
  }

  if (Platform.OS === 'android') {
    return getRequiredExpoPublicEnv('EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY');
  }

  throw new Error(`RevenueCat is not supported on platform ${Platform.OS}`);
}

function getWebCustomerInfoOverride(): CustomerInfo | null {
  // __DEV__ keeps this test-only entitlement backdoor out of production web
  // builds (expo export sets __DEV__ = false); Playwright runs against the
  // dev server (expo start --web), where __DEV__ stays true.
  if (!__DEV__ || Platform.OS !== 'web' || typeof window === 'undefined') {
    return null;
  }

  const rawValue = window.localStorage.getItem('applepie.test.activeEntitlements');
  if (!rawValue) {
    return null;
  }

  try {
    const parsed = JSON.parse(rawValue) as unknown;
    const activeEntitlements = Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      : [];

    return {
      entitlements: {
        active: Object.fromEntries(activeEntitlements.map((id) => [id, { identifier: id }])),
      },
    } as CustomerInfo;
  } catch {
    return null;
  }
}

function isPodcastsHiddenByWebTestOverride(): boolean {
  // Same __DEV__ guard as the entitlement override below: production web
  // builds ignore it.
  if (!__DEV__ || typeof window === 'undefined') {
    return false;
  }

  try {
    return window.localStorage.getItem(PODCASTS_AVAILABLE_TEST_OVERRIDE_KEY) === 'false';
  } catch {
    return false;
  }
}

async function getPurchasesModule() {
  if (!purchasesModulePromise) {
    purchasesModulePromise = import('react-native-purchases').then((module) => module.default);
  }

  return purchasesModulePromise;
}
