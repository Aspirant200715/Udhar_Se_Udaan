import * as SecureStore from 'expo-secure-store';
import type { AuthSessionData } from '@udaan/shared';

// The JWT lives in the device keystore (SecureStore), never in AsyncStorage.
const KEY = 'udaan.session.v1';

export type Session = AuthSessionData;

export async function loadSession(): Promise<Session | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as Session;
    // A session that expires within a minute is treated as gone, so the first API call can't fail on it.
    if (new Date(session.expiresAt).getTime() - Date.now() < 60_000) {
      await clearSession();
      return null;
    }
    return session;
  } catch {
    await clearSession();
    return null;
  }
}

export const saveSession = (s: Session) => SecureStore.setItemAsync(KEY, JSON.stringify(s));

export const clearSession = () => SecureStore.deleteItemAsync(KEY).catch(() => undefined);
