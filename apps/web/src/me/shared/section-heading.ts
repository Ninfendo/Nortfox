// SPDX-License-Identifier: AGPL-3.0-only

// The heading of the section of Hantera NortFox ID that shows, which the
// page that the sections share draws (profile-layout.tsx). It can take
// focus, so what goes away inside the section gives it the focus it had
// (app/gives-focus.tsx).

import { createContext, useContext, type RefObject } from "react";

const SectionHeadingContext = createContext<RefObject<HTMLHeadingElement | null> | undefined>(undefined);

/** Gives the heading to what the section shows. */
export const SectionHeadingProvider = SectionHeadingContext.Provider;

/** The heading of the section that shows. */
export function useSectionHeading(): RefObject<HTMLHeadingElement | null> | undefined {
  return useContext(SectionHeadingContext);
}
