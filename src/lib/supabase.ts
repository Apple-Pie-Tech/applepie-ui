import 'react-native-url-polyfill/auto';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type Session } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { getRequiredExpoPublicEnv } from '@/constants/env';

import { createChunkedSecureStorage } from './chunked-secure-storage';
import { getSupabaseDisplayName, updateSupabaseDisplayNameWithAuth } from './supabase-auth-metadata';

export const supabaseUrl = getRequiredExpoPublicEnv('EXPO_PUBLIC_SUPABASE_URL');
export const supabasePublishableKey = getRequiredExpoPublicEnv('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
const isWeb = Platform.OS === 'web';
const supabaseStorage = isWeb ? createWebStorage() : createNativeSecureStorage();

export const supabase = createClient(supabaseUrl, supabasePublishableKey, {
  auth: {
    autoRefreshToken: true,
    detectSessionInUrl: false,
    // Native sign-in uses PKCE: the code verifier is written to secure storage
    // before the browser tab opens, so the exchange still works when Android
    // kills the app while the tab is open and the deep link cold-starts it.
    // Web keeps the implicit flow it has always used.
    flowType: isWeb ? 'implicit' : 'pkce',
    storage: supabaseStorage,
    persistSession: true,
  },
});

export type SupabaseAuthState = {
  expiresAt: number | null;
  isSignedIn: boolean;
  userId: string | null;
};

export { getSupabaseDisplayName };

export function getSupabaseAuthState(session: Session | null | undefined): SupabaseAuthState {
  return {
    expiresAt: session?.expires_at ?? null,
    isSignedIn: Boolean(session?.user),
    userId: session?.user.id ?? null,
  };
}

export function updateSupabaseDisplayName(displayName: string) {
  return updateSupabaseDisplayNameWithAuth(displayName, supabase.auth);
}

// The session lives in the Android Keystore / iOS Keychain. Sessions that an
// older build left in AsyncStorage are moved across on first read, so
// existing installs stay signed in.
function createNativeSecureStorage() {
  const options: SecureStore.SecureStoreOptions = {
    // Readable while the phone is locked (after the first unlock), so a token
    // refresh during a background upload does not fail.
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
  };

  return createChunkedSecureStorage({
    legacy: AsyncStorage,
    secure: {
      getItem: (key) => SecureStore.getItemAsync(key, options),
      removeItem: (key) => SecureStore.deleteItemAsync(key, options),
      setItem: (key, value) => SecureStore.setItemAsync(key, value, options),
    },
  });
}

function createWebStorage() {
  const memoryStorage = new Map<string, string>();

  return {
    getItem(key: string) {
      if (typeof window === 'undefined') {
        return Promise.resolve(memoryStorage.get(key) ?? null);
      }

      return Promise.resolve(window.localStorage.getItem(key));
    },
    removeItem(key: string) {
      if (typeof window === 'undefined') {
        memoryStorage.delete(key);
        return Promise.resolve();
      }

      window.localStorage.removeItem(key);
      return Promise.resolve();
    },
    setItem(key: string, value: string) {
      if (typeof window === 'undefined') {
        memoryStorage.set(key, value);
        return Promise.resolve();
      }

      window.localStorage.setItem(key, value);
      return Promise.resolve();
    },
  };
}
