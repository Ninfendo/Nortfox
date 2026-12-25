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
// between, also when that read fails. The frame gives every amount the
// number form of the same values, so the form holds as the look does. They
// are the person's alone: another person's frame starts from the default
// look, and from the browser's number form. So does a frame whose first
// read runs or has failed.

import type { AppearanceValues } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { keepAppearance } from "./look.ts";

/** The look of every page outside the frame: the default one, in the browser's mode (D55). */
const OUTSIDE: AppearanceValues = { ...DEFAULT_APPEARANCE, mode: "system" };

/** Whether the frame is on the page, whose it was last, and the values that the person had there last. */
interface Framed {
  readonly shown: boolean;
  readonly person: string;
  readonly values: AppearanceValues | undefined;
}

interface PersonLook {
  readonly framed: Framed;
  readonly show: (change: (last: Framed) => Framed) => void;
}

const PersonLookContext = createContext<PersonLook | undefined>(undefined);

/** Keeps the look on the page: the person's while the frame shows and its values are known, else the default one. */
export function PersonLookProvider({ children }: { readonly children: ReactNode }) {
  const [framed, setFramed] = useState<Framed>({ shown: false, person: "", values: undefined });
  const values = (framed.shown ? framed.values : undefined) ?? OUTSIDE;
  // Before the browser paints, so a frame whose values are known never shows another look first.
  useLayoutEffect(() => keepAppearance(values), [values]);
  const look = useMemo<PersonLook>(() => ({ framed, show: setFramed }), [framed]);
  return <PersonLookContext value={look}>{children}</PersonLookContext>;
}

/**
 * Puts the frame's look on the page while the frame is there: `values`, or
 * the values that `person` had last, when these have not come. Gives the
 * values that hold; undefined for a person whose values the tab has not read.
 */
export function usePersonLook(person: string, values: AppearanceValues | undefined): AppearanceValues | undefined {
  const look = useContext(PersonLookContext);
  if (look === undefined) {
    throw new Error("usePersonLook needs a PersonLookProvider.");
  }
  const { framed, show } = look;
  const now = values ?? (framed.person === person ? framed.values : undefined);
  useLayoutEffect(() => {
    show(() => ({ shown: true, person, values: now }));
    return () => {
      show((last) => ({ ...last, shown: false }));
    };
  }, [show, person, now]);
  return now;
}
