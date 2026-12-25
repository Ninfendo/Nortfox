// SPDX-License-Identifier: AGPL-3.0-only

// The screen's number form (issue #13, F1; plan 2.3, D5 and D49): the
// person's Talformat, which the frame gives once to the page and to the
// side panel "Utseende", so a change of it writes every amount anew at
// once. Until the person's values have come to the tab, and with none
// saved, it is the form of the browser's languages, which are read again
// when the browser says that they changed. A switch of company keeps the
// person's form (person-look.tsx).

import { resolveNumberForm, type NumberForm, type NumberFormSetting } from "@nortfox/i18n";
import { NumberFormProvider } from "@nortfox/ui";
import { useSyncExternalStore, type ReactNode } from "react";

function onLanguages(changed: () => void): () => void {
  window.addEventListener("languagechange", changed);
  return () => {
    window.removeEventListener("languagechange", changed);
  };
}

/** The form that a value of Talformat gives in this browser. */
export function useFormOf(setting: NumberFormSetting): NumberForm {
  return useSyncExternalStore(onLanguages, () => resolveNumberForm(setting, navigator.languages));
}

/** Gives the form of `setting` to every amount inside it. */
export function NumberFormOf({ setting, children }: { readonly setting: NumberFormSetting; readonly children: ReactNode }) {
  return <NumberFormProvider value={useFormOf(setting)}>{children}</NumberFormProvider>;
}
