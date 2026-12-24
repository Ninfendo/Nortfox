// SPDX-License-Identifier: AGPL-3.0-only

// The screens' texts, from packages/i18n, in the session's language (plan
// 2.1; D6, D8, D45 and D46). Before the sign-in, on the login page and after
// a logout they are Swedish (D8); once the person has signed in, they are
// in the person's language, which "Språk" in the user menu changes. Every
// screen reads them with useTexts(). The Swedish catalogue is in the first
// file. The English one is a file of its own, loaded only for a person whose
// language is English, through loadChunk, so a file that fails after an
// upgrade reloads the page once (D46). No page shows two languages: until
// the catalogue of a person who has just signed in has come, no text shows,
// as while the session is read (router.tsx); a change of the language keeps
// the texts shown until the new ones have come. <html lang> follows the
// texts, and the direction stays ltr (D6). Another tab takes a change of
// the language at its next read of the session (D41). A read of the session
// that fails is no logout: its look keeps the language of the person whom
// the page showed last, and is Swedish when it has shown none.

import { sv, translator, type Catalogue, type Language, type Translator } from "@nortfox/i18n";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { loadChunk } from "./chunk-reload.tsx";
import { useSession } from "./session.tsx";

/** The Swedish texts, the screens' before the sign-in (D8). */
export const SWEDISH: Translator = translator("sv", sv);

/** Where the English catalogue comes from: a code-split file (D45). A test replaces `load`, as it does `reloading`. */
export const englishFile: { load: () => Promise<{ readonly en: Catalogue }> } = {
  load: () => import("@nortfox/i18n/en"),
};

/** The English texts and their catalogue, once their file has loaded. */
let english: { readonly texts: Translator; readonly catalogue: Catalogue } | undefined;

/** The texts of a language that the page has loaded already: Swedish always. */
function loadedTexts(language: Language): Translator | undefined {
  return language === "sv" ? SWEDISH : english?.texts;
}

/** The catalogue of a language that the page has loaded already: Swedish always (server-text.ts). */
export function catalogueOf(language: Language): Catalogue | undefined {
  return language === "sv" ? sv : english?.catalogue;
}

/**
 * The texts of a language: Swedish at once, and English once its file has
 * loaded. A file that fails reloads the page, or shows the server-failed
 * look (chunk-reload.tsx), and the promise waits on.
 */
export async function textsOf(language: Language): Promise<Translator> {
  const loaded = loadedTexts(language);
  if (loaded !== undefined) {
    return loaded;
  }
  const { en } = await loadChunk(() => englishFile.load());
  english ??= { texts: translator("en", en), catalogue: en };
  return english.texts;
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

/** Whether the texts are the session's: the routes show no text until they are (router.tsx). */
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
  // Each catalogue that comes renders the texts again.
  const [, setCame] = useState(0);
  const now = loadedTexts(language);
  // React renders again at once with the new state, before the children render.
  if (now !== undefined && (shown.texts !== now || shown.person !== person)) {
    setShown({ person, texts: now });
  }
  useEffect(() => {
    // A catalogue that comes after the language changed again, or after the page went, renders once more, which is harmless.
    if (now === undefined) {
      void textsOf(language).then(() => {
        setCame((count) => count + 1);
      });
    }
  }, [language, now]);
  // The same person keeps the texts shown while a new language loads; a new person sees no text until theirs has come.
  const kept = shown.person === person ? shown.texts : undefined;
  const texts = now ?? kept;
  const value = useMemo<ShownTexts>(() => ({ texts: texts ?? shown.texts, ready: texts !== undefined }), [texts, shown.texts]);
  useEffect(() => {
    document.documentElement.lang = value.texts.language;
    document.documentElement.dir = "ltr";
  }, [value.texts]);
  return <TextsContext value={value}>{children}</TextsContext>;
}
