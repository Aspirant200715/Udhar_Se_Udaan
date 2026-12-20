import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';
import { HI, KN } from './strings';

// UI language. English is the default; Hindi and Kannada are full translations keyed by the English text,
// so a missing entry falls back to English instead of showing a key.
export type Lang = 'en' | 'hi' | 'kn';
export const LANGS: Array<{ code: Lang; label: string; speech: 'en-IN' | 'hi-IN' | 'kn-IN' }> = [
  { code: 'en', label: 'English', speech: 'en-IN' },
  { code: 'hi', label: 'हिन्दी', speech: 'hi-IN' },
  { code: 'kn', label: 'ಕನ್ನಡ', speech: 'kn-IN' },
];
const DICTS: Record<Exclude<Lang, 'en'>, Record<string, string>> = { hi: HI, kn: KN };
const KEY = 'udaan.language.v1';

export type Params = Record<string, string | number>;
export function translate(lang: Lang, text: string, params?: Params): string {
  const template = lang === 'en' ? text : DICTS[lang][text] ?? text;
  return params ? template.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? '')) : template;
}

type I18n = { lang: Lang; setLang: (lang: Lang) => void; t: (text: string, params?: Params) => string; speech: 'en-IN' | 'hi-IN' | 'kn-IN' };
const english: I18n = { lang: 'en', setLang: () => undefined, t: (text, params) => translate('en', text, params), speech: 'en-IN' };
const Ctx = createContext<I18n>(english);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>('en');
  // Screens seed their voice language from this, so render nothing until the saved choice is known.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void SecureStore.getItemAsync(KEY).then((saved) => {
      if (saved === 'hi' || saved === 'kn' || saved === 'en') setLangState(saved);
    }).catch(() => undefined).finally(() => setReady(true));
  }, []);
  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    void SecureStore.setItemAsync(KEY, next).catch(() => undefined);
  }, []);
  const value = useMemo<I18n>(() => ({
    lang, setLang, t: (text, params) => translate(lang, text, params), speech: LANGS.find((l) => l.code === lang)!.speech,
  }), [lang, setLang]);
  return ready ? <Ctx.Provider value={value}>{children}</Ctx.Provider> : null;
}

/** Without a provider (tests) everything is English. */
export const useI18n = () => useContext(Ctx);
