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
//
// A style's or a font's file that does not load while the browser is online
// is most often gone with an upgrade (D24), as a code-split file is, and
// takes the same path (chunk-reload.tsx, D46): the page reloads once, to get
// the new build. It does so once the person's changes are saved, since a
// reload loses one that is not: a save asks for the look's files again, and
// that failure is the one that counts. While the page holds what a reload
// would lose, such as a key that shows once, it does not reload: once it
// holds that no more, it asks for the files again, and reloads if they fail
// then too. When the reload brings no such file, or the page has just
// reloaded, the page keeps the style that it has, and stays in use: the
// switcher's status line says that the look could not be shown
// (useLookLost), until its files load or another look is chosen.

import type { AppearanceValues } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { reloadsForLook } from "./chunk-reload.tsx";
import { keepAppearance } from "./look.ts";

/** The look of every page outside the frame: the default one, in the browser's mode (D55). */
const OUTSIDE: AppearanceValues = { ...DEFAULT_APPEARANCE, mode: "system" };

/** Whether the frame is on the page, whose it was last, the values that the person had there last, and whether they were saved. */
interface Framed {
  readonly shown: boolean;
  readonly person: string;
  readonly values: AppearanceValues | undefined;
  readonly saved: boolean;
}

interface PersonLook {
  readonly framed: Framed;
  /** Whether the page keeps an older style, since the files of the look that it should show did not load, also after a reload. */
  readonly lost: boolean;
  readonly show: (change: (last: Framed) => Framed) => void;
}

const PersonLookContext = createContext<PersonLook | undefined>(undefined);

/** Keeps the look on the page: the person's while the frame shows and its values are known, else the default one. */
export function PersonLookProvider({ children }: { readonly children: ReactNode }) {
  const [framed, setFramed] = useState<Framed>({ shown: false, person: "", values: undefined, saved: true });
  const values = (framed.shown ? framed.values : undefined) ?? OUTSIDE;
  // The values whose files did not load, and those for which no reload is left to try.
  const [failed, setFailed] = useState<AppearanceValues | undefined>(undefined);
  const [givenUp, setGivenUp] = useState<AppearanceValues | undefined>(undefined);
  // How often the page has asked for them once more, since it had held what a reload would lose.
  const [asked, setAsked] = useState(0);
  // Before the browser paints, so a frame whose values are known never shows another look first.
  useLayoutEffect(
    () =>
      keepAppearance(values, (loaded) => {
        setFailed(loaded ? undefined : values);
      }),
    [values, asked],
  );
  const gone = failed === values && framed.saved;
  useEffect(() => {
    const again = () => {
      setFailed(undefined);
      setAsked((times) => times + 1);
    };
    if (gone && !reloadsForLook(again)) {
      setGivenUp(values);
    }
  }, [gone, values]);
  const lost = gone && givenUp === values;
  const look = useMemo<PersonLook>(() => ({ framed, lost, show: setFramed }), [framed, lost]);
  return <PersonLookContext value={look}>{children}</PersonLookContext>;
}

/** What the provider keeps of the look. */
function usePersonLookContext(): PersonLook {
  const look = useContext(PersonLookContext);
  if (look === undefined) {
    throw new Error("usePersonLook needs a PersonLookProvider.");
  }
  return look;
}

/** Whether the look that the person has chosen could not be shown: the page keeps an older style. */
export function useLookLost(): boolean {
  return usePersonLookContext().lost;
}

/**
 * Puts the frame's look on the page while the frame is there: `values`, or
 * the values that `person` had last, when these have not come. `saved` says
 * whether no change among them waits for its save, or could not be saved.
 * Gives the values that hold; undefined for a person whose values the tab has
 * not read.
 */
export function usePersonLook(person: string, values: AppearanceValues | undefined, saved: boolean): AppearanceValues | undefined {
  const { framed, show } = usePersonLookContext();
  const now = values ?? (framed.person === person ? framed.values : undefined);
  useLayoutEffect(() => {
    show(() => ({ shown: true, person, values: now, saved }));
    return () => {
      show((last) => ({ ...last, shown: false }));
    };
  }, [show, person, now, saved]);
  return now;
}
