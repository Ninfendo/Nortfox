// SPDX-License-Identifier: AGPL-3.0-only

// The way back from the BankID app on this device (issue #153, section 9,
// "This device", items 3 and 4; docs/design/screens/login.md, section 4).
// Once the person is done the app opens the page's address with the order's
// nonce in its fragment, #nonce=nfn_…, in the tab that started the order or
// in a new one. This stands around the routes, at every address, so nothing
// of the page keeps or drops the nonce before it: it reads the nonce, takes
// it out of the address at once, in the history's own entry, and gives it to
// the order, whichever tab holds that (nonce-tabs.ts). The nonce goes nowhere
// else: to no storage, no history state and no text of the page.
//
// - A page that opens with a nonce holds no order itself. It shows as a page
//   that loads until a tab has said that it took the nonce, or for a second
//   when none does. After an answer the login page says that the sign-in goes
//   on in that tab (other-tab.tsx), with no refusal of an earlier one, which
//   the address of the first tab may still have had. That tab signs the person
//   in, or shows what it needs of them or how the sign-in ended. Once it has
//   signed them in, this one goes on by itself, as every tab of the browser
//   does (app/tabs.ts).
// - A page that is up already stays as it is until the answer, since the
//   order's own view may stand on it. That view stays after it too, whichever
//   tab took the nonce; the login form gives way to the same line.
// - When no tab has taken a sign-in's nonce, the login page says that the
//   sign-in failed, with the text and at the address of any refused sign-in
//   that comes back to it (login/login-page.tsx). The form that the view's
//   "Avbryt" has given says nothing of it, and keeps what the person types. A
//   person who is signed in sees nothing of it either.
//
// The page's path tells what the nonce is for, since an order comes back to
// the page that started it: a sign-in to the login page, and a verification
// to the profile. The path is read as the app's routes read it, so /%6Cogin
// is the login page here too. At any other address the nonce is of no order
// of NortFox's, and goes to none.

import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { matchRoutes, useLocation, type Location } from "react-router";
import { isAppPath, useGo } from "../app/go.tsx";
import { PageLoading } from "../app/loading.tsx";
import { readablePath } from "../app/readable-path.ts";
import { useSession } from "../app/session.tsx";
import { giveNonce, nonceIn, type NoncePurpose } from "./nonce-tabs.ts";

/** Where the login page says that a sign-in failed. */
const SIGN_IN_FAILED = "/login?error=sign-in-failed";

/** The pages that an order comes back to, by what it is for. */
const RETURNS: { id: NoncePurpose; path: string }[] = [
  { id: "login", path: "/login" },
  { id: "verification", path: "/me/*" },
];

/** What the nonce in the address of this path is for, or nothing when no order comes back there. */
function purposeOf(pathname: string): NoncePurpose | undefined {
  return matchRoutes(RETURNS, readablePath(pathname))?.[0]?.route.id;
}

/** The query without the code of a refused sign-in. */
export function withoutRefusal(search: string): string {
  const query = new URLSearchParams(search);
  query.delete("error");
  const rest = query.toString();
  return rest === "" ? "" : `?${rest}`;
}

/** A sign-in whose nonce came to this page. */
export interface ReturnedSignIn {
  /** Whether a tab goes on with it: another one, or this one, whose own view then shows (login/login-page.tsx). */
  readonly goesOn: boolean;
  /** The person turns to the login form here, or has the view of an order of this tab's own, so the page says no more of it. */
  readonly leave: () => void;
}

const ReturnedContext = createContext<ReturnedSignIn>({ goesOn: false, leave: () => undefined });

/** The sign-in that the BankID app has come back to this page with, for the login page. */
export const useReturnedSignIn = (): ReturnedSignIn => useContext(ReturnedContext);

/** Takes the nonce out of each address of the page that has one, and gives it to its order. `opens` says that the page shows nothing yet, and `onGiven` that it may, and whether a tab goes on with a sign-in. */
function NonceReader({ opens, onGiven }: { readonly opens: boolean; readonly onGiven: (goesOn: boolean) => void }) {
  const address = useLocation();
  const go = useGo();
  const { taken } = useSession();
  const isHere = useRef(false);
  // The address whose nonce was read last: React's development mode runs an effect twice.
  const read = useRef<Location | undefined>(undefined);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  useEffect(() => {
    const nonce = nonceIn(address.hash);
    if (nonce === undefined) {
      read.current = undefined;
      return;
    }
    if (read.current === address) {
      return;
    }
    read.current = address;
    const { pathname, search } = address;
    const path = `${pathname}${opens ? withoutRefusal(search) : search}`;
    // The browser may open the page at a path that the app cannot go to.
    go(isAppPath(path) ? path : "/login", { replace: true });
    const purpose = purposeOf(pathname);
    void (purpose === undefined ? Promise.resolve(true) : giveNonce(purpose, nonce)).then((isTaken) => {
      if (!isHere.current) {
        return;
      }
      const isSignIn = purpose === "login";
      // As one change, as the router's own moves are, so the login page never shows without its text.
      startTransition(() => {
        if (isSignIn && !isTaken && taken.current.status !== "signed-in") {
          go(SIGN_IN_FAILED, { replace: true });
        }
        onGiven(isSignIn && isTaken);
      });
    });
  }, [address, opens, go, taken, onGiven]);
  return null;
}

/** The routes, once the nonce in the address that the page opened at, if it had one, is with its order. */
export function NonceReturn({ children }: { readonly children: ReactNode }) {
  const { hash } = useLocation();
  const { state } = useSession();
  const [opens, setOpens] = useState(() => nonceIn(hash) !== undefined);
  const [goesOn, setGoesOn] = useState(false);
  const given = useCallback((nowGoesOn: boolean) => {
    setOpens(false);
    setGoesOn(nowGoesOn);
  }, []);
  // The person is signed in, so nothing goes on: a login page that shows later in this tab says nothing of it. React renders again at once with the new state.
  if (goesOn && state.status === "signed-in") {
    setGoesOn(false);
  }
  const returned = useMemo(
    () => ({
      goesOn,
      leave: () => {
        setGoesOn(false);
      },
    }),
    [goesOn],
  );
  return (
    <ReturnedContext value={returned}>
      {/* Before the routes, so its effect runs before theirs: a page that sends the person on as the nonce comes has the last word. */}
      <NonceReader opens={opens} onGiven={given} />
      {opens ? <PageLoading /> : children}
    </ReturnedContext>
  );
}
