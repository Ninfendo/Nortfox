// SPDX-License-Identifier: AGPL-3.0-only

// The screens' texts, from packages/i18n, in the session's language (plan
// 2.1; D6, D8, D45 and D46). Before the sign-in, on the login page and after
// a logout they are Swedish (D8); once the person has signed in, they are
// in the person's language, which "Språk" in the user menu changes. Every
// screen reads them with useTexts(). The Swedish catalogue is in the first
// file. The English one is a file of its own, loaded only for a person whose
// language is English, or for a refusal that the server may have written in
// English. For a person it loads through loadChunk, so a file that fails
// after an upgrade reloads the page once (D46), but not while a page holds
// what a reload would lose, nor once no English texts are wanted any more,
// as after that person's logout (chunk-reload.tsx). No page shows two
// languages: until the catalogue of a person who has just signed in has
// come, no text shows, as while the session is read, but on a page that
// stays when the session changes and shows already, which keeps the language
// that it has until then (router.tsx); a change of the language keeps the
// texts shown until the new ones have come. A page may load a catalogue
// beside its own, for a refusal that the server wrote in that language: the
// texts show again once it has come, so the refusal is then found in it
// (server-text.ts). When that file fails, the page stays, with the refusal
// as the server wrote it. <html lang> follows the texts, and the direction
// stays ltr (D6). Another tab takes a change of the language at its next
// read of the session (D41). A read of the session that fails is no logout:
// its look keeps the language of the person whom the page showed last, and
// is Swedish when it has shown none.

import { sv, translator, type Catalogue, type Language, type Translator } from "@nortfox/i18n";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { loadChunk, loadQuietly } from "./chunk-reload.tsx";
import { useSession } from "./session.tsx";

/** The Swedish texts, the screens' before the sign-in (D8). */
export const SWEDISH: Translator = translator("sv", sv);

/** Where the English catalogue comes from: a code-split file (D45). A test replaces `load`, as it does `reloading`. */
export const englishFile: { load: () => Promise<{ readonly en: Catalogue }> } = {
  load: () => import("@nortfox/i18n/en"),
};

/** The English texts and their catalogue, once their file has loaded. */
let english: { readonly texts: Translator; readonly catalogue: Catalogue } | undefined;

/** What hears that the English file has loaded, whoever loaded it: each TextsProvider. */
const hearers = new Set<() => void>();

/** Hears that the English file has loaded, until the function it gives back is called. */
function onEnglish(hearer: () => void): () => void {
  hearers.add(hearer);
  return () => {
    hearers.delete(hearer);
  };
}

/** The texts of a language that the page has loaded already: Swedish always. */
function loadedTexts(language: Language): Translator | undefined {
  return language === "sv" ? SWEDISH : english?.texts;
}

/** The catalogue of a language that the page has loaded already: Swedish always (server-text.ts). */
export function catalogueOf(language: Language): Catalogue | undefined {
  return language === "sv" ? sv : english?.catalogue;
}

/** Keeps the English texts, whose file has come, and tells each TextsProvider. */
function keepEnglish(en: Catalogue): Translator {
  english ??= { texts: translator("en", en), catalogue: en };
  for (const hearer of hearers) {
    hearer();
  }
  return english.texts;
}

/**
 * The texts of a language: Swedish at once, and English once its file has
 * loaded. A file that fails reloads the page, or shows the server-failed
 * look (chunk-reload.tsx), and the promise waits on; so it does when
 * `wanted` aborts, since nobody waits for the texts any more.
 */
export async function textsOf(language: Language, wanted?: AbortSignal): Promise<Translator> {
  const loaded = loadedTexts(language);
  if (loaded !== undefined) {
    return loaded;
  }
  const { en } = await loadChunk(() => englishFile.load(), wanted);
  return keepEnglish(en);
}

/**
 * Loads the texts of a language that the server may have written a refusal
 * in, beside the page's own, so the refusal shows in the page's language
 * (server-text.ts). The page can do without them: a file that fails leaves
 * it as it is (loadQuietly).
 */
export async function loadForRefusal(language: Language): Promise<void> {
  if (loadedTexts(language) === undefined) {
    const file = await loadQuietly(() => englishFile.load());
    if (file !== undefined) {
      keepEnglish(file.en);
    }
  }
}

/** The texts that the screens show, and whether they are the session's: false while a new person's catalogue loads. */
interface ShownTexts {
  readonly texts: Translator;
  readonly ready: boolean;
}

const TextsContext = createContext<ShownTexts>({ texts: SWEDISH, ready: true });

/** The screens' texts: the session's language, or Swedish outside a TextsProvider. */
export function useTexts(): Translator {
  return useContext(TextsContext).texts;
}

/** Whether the texts are the session's: the routes show no text until they are, but of a page that stays and shows already (router.tsx). */
export function useTextsReady(): boolean {
  return useContext(TextsContext).ready;
}

/** The texts that the page showed last, and whose they were: the person's id, or "" before the sign-in. */
interface Shown {
  readonly person: string;
  readonly texts: Translator;
}

export function TextsProvider({ children }: { readonly children: ReactNode }) {
  const { state } = useSession();
  const [shown, setShown] = useState<Shown>({ person: "", texts: SWEDISH });
  const session = state.status === "signed-in" ? state.session : undefined;
  // The session could not be read: the page keeps the last person's language.
  const unknown = state.status === "failed";
  const person = unknown ? shown.person : (session?.user.id ?? "");
  const language: Language = unknown ? shown.texts.language : (session?.user.language ?? "sv");
  // The English file that comes renders the texts again, also when a page loaded it for a refusal beside its own language.
  const came = useSyncExternalStore(onEnglish, () => english);
  const now = loadedTexts(language);
  // React renders again at once with the new state, before the children render.
  if (now !== undefined && (shown.texts !== now || shown.person !== person)) {
    setShown({ person, texts: now });
  }
  // A layout effect, so a file that waits for a page's hold on the reload is dropped before that page's own effects end the hold (chunk-reload.tsx).
  useLayoutEffect(() => {
    if (now !== undefined) {
      return undefined;
    }
    const wanted = new AbortController();
    void textsOf(language, wanted.signal);
    return () => {
      wanted.abort();
    };
  }, [language, now]);
  // The same person keeps the texts shown while a new language loads. A new person's have to come first: meanwhile only a page that stays shows, in the texts shown last.
  const kept = shown.person === person ? shown.texts : undefined;
  const texts = now ?? kept;
  // A new value when the English file comes: what the page shows of the server's texts is written again.
  const value = useMemo<ShownTexts>(() => ({ texts: texts ?? shown.texts, ready: texts !== undefined }), [texts, shown.texts, came]);
  useEffect(() => {
    document.documentElement.lang = value.texts.language;
    document.documentElement.dir = "ltr";
  }, [value.texts]);
  return <TextsContext value={value}>{children}</TextsContext>;
}
