// SPDX-License-Identifier: AGPL-3.0-only

// The way from the link page back to the sections of Hantera NortFox ID
// (issue #148, The link page, items 7, 9 and 10; docs/design/screens/
// profile.md, section 2). The link page goes as the person leaves it, by a
// link that is made, by "Börja om" or by "Avbryt", also while the link still
// runs. So what became of the link is said by what shows then: by Kopplade
// konton, where the row is, with the account's label from getMe; by the
// page's notice with no label, in another section, or on Säkerhet while it
// cannot show its cards; and by the card at the next visit once the person
// has left /me (security/card.tsx). What came of it is given to one of them,
// once.
//
// What takes the focus on Säkerhet is told in the same way, since the link
// page's own control has gone: the row's button after a link, the heading
// Kopplade konton after "Börja om", and after "Avbryt" when the link may be
// made, so that what the card says of it shows in the window, and the
// section's heading otherwise, and until the card shows.
//
// Both are kept in the page's memory above the link page and the sections
// (routes.tsx), and go with the person and with /me. They hold the provider's
// id and its name, and nothing of the address, of the password or of the
// account. They stand in no state of the router, which the browser writes to
// its history.

import { message } from "@nortfox/i18n";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useSession } from "../../app/session.tsx";
import { noteUnheard, type Told } from "../security/card.tsx";
import { useClosed } from "../verification/use-change.ts";

/** What became of a link that the link page sent. */
export interface LinkOutcome {
  /** It is made, or may be made though no answer came. */
  readonly how: "linked" | "unsure";
  readonly provider: string;
  /** The provider's name, as the install gives it. */
  readonly name: string;
}

/** What takes the focus on Säkerhet, once it shows there. */
export type Landing = "row" | "card" | "section";

export interface WayBack {
  /** What became of the link, until somebody has said it. */
  readonly outcome: LinkOutcome | undefined;
  /** The link page tells what became of its link, also once it has gone. */
  readonly tell: (outcome: LinkOutcome) => void;
  /** Gives what became of it to the one who says it: the next one gets nothing. */
  readonly take: () => LinkOutcome | undefined;
  /** How the person came from the link page, until the focus is where it belongs or they go on to another section. */
  readonly landing: RefObject<Landing | undefined>;
}

const WayBackContext = createContext<WayBack | undefined>(undefined);

export function useWayBack(): WayBack {
  const way = useContext(WayBackContext);
  if (way === undefined) {
    throw new Error("useWayBack needs a WayBackProvider.");
  }
  return way;
}

/** What became of the link, in words that name no account. */
export const outcomeTold = ({ how, provider, name }: LinkOutcome): Told =>
  how === "linked" ? { words: message("me.notice.linked", { name }), look: "done", of: { provider, linked: true } } : { words: message("me.link.unsure"), look: "unsure" };

/** Holds the way back of the pages that it stands around. */
export function WayBackProvider({ children }: { readonly children: ReactNode }) {
  const { personKey } = useSession();
  const [signIn] = useState(personKey);
  const closed = useClosed();
  const [outcome, setOutcome] = useState<LinkOutcome | undefined>(undefined);
  const untold = useRef<LinkOutcome | undefined>(undefined);
  const landing = useRef<Landing | undefined>(undefined);
  const tell = useCallback(
    (what: LinkOutcome) => {
      if (closed()) {
        noteUnheard("links", outcomeTold(what), signIn);
      } else {
        untold.current = what;
        setOutcome(what);
      }
    },
    [closed, signIn],
  );
  const take = useCallback(() => {
    const what = untold.current;
    untold.current = undefined;
    setOutcome(undefined);
    return what;
  }, []);
  const way = useMemo(() => ({ outcome, tell, take, landing }), [outcome, tell, take]);
  return <WayBackContext value={way}>{children}</WayBackContext>;
}
