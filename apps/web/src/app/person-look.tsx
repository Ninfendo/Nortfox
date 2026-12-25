// SPDX-License-Identifier: AGPL-3.0-only

// The look on the page (plan 2.10; D8, D33 and D55; docs/design/
// theming.md), decided in one place above the routes: the frame shows the
// person's appearance values, and every other page the default look in the
// browser's own mode. The login page and the company picker have no
// company, so no company style either (slice 4g).
//
// The frame hands its values in while it is on the page (usePersonLook).
// The router keys the frame by the person and the company, so a switch
// takes one frame away and brings another in one update: the person's last
// values hold until the new frame has read its own, and no other look shows
// between, also when that read fails. They are the person's alone: another
// person's frame starts from the default look. So does a frame whose first
// read runs or has failed.

import type { AppearanceValues } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { keepAppearance } from "./look.ts";

/** The look of every page outside the frame: the default one, in the browser's mode (D55). */
const OUTSIDE: AppearanceValues = { ...DEFAULT_APPEARANCE, mode: "system" };

/** Whether the frame is on the page, whose it was last, and the values that the person had there last. */
interface Framed {
  readonly shown: boolean;
  readonly person: string;
  readonly values: AppearanceValues | undefined;
}

type ShowFramed = (change: (last: Framed) => Framed) => void;

const PersonLookContext = createContext<ShowFramed | undefined>(undefined);

/** Keeps the look on the page: the person's while the frame shows and its values are known, else the default one. */
export function PersonLookProvider({ children }: { readonly children: ReactNode }) {
  const [framed, setFramed] = useState<Framed>({ shown: false, person: "", values: undefined });
  const values = (framed.shown ? framed.values : undefined) ?? OUTSIDE;
  // Before the browser paints, so a frame whose values are known never shows another look first.
  useLayoutEffect(() => keepAppearance(values), [values]);
  return <PersonLookContext value={setFramed}>{children}</PersonLookContext>;
}

/** The frame's look: `person`'s values, once they are known, while the frame is on the page. */
export function usePersonLook(person: string, values: AppearanceValues | undefined): void {
  const show = useContext(PersonLookContext);
  if (show === undefined) {
    throw new Error("usePersonLook needs a PersonLookProvider.");
  }
  useLayoutEffect(() => {
    show((last) => ({ shown: true, person, values: values ?? (last.person === person ? last.values : undefined) }));
    return () => {
      show((last) => ({ ...last, shown: false }));
    };
  }, [show, person, values]);
}
