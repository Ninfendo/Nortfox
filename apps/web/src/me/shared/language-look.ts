// SPDX-License-Identifier: AGPL-3.0-only

// The place of the look of a change of the language that failed, which
// stands under the top bar of Hantera NortFox ID (profile-layout.tsx,
// app/language-looks.tsx). "Språk" of Personuppgifter is the last row of its
// page, so on a phone the look is above the window: the row gives it the
// focus, which brings it into view (personal/language-row.tsx).

import { createContext, useContext, type RefObject } from "react";

const LanguageLookContext = createContext<RefObject<HTMLDivElement | null>>({ current: null });

/** Gives the look's place to what the section shows. */
export const LanguageLookProvider = LanguageLookContext.Provider;

/** The look's place, which holds an element while the look shows. */
export function useLanguageLook(): RefObject<HTMLDivElement | null> {
  return useContext(LanguageLookContext);
}
