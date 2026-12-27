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
//   when none does. After an answer the login page shows as it is, with no
//   refusal of an earlier sign-in, which the address of the first tab may
//   still have had. That tab signs the person in, and this one then goes on
//   by itself, as every tab of the browser does (app/tabs.ts).
// - A page that is up already stays as it is meanwhile, since the order's own
//   view may stand on it.
// - When no tab has taken a sign-in's nonce, the login page says that the
//   sign-in failed, with the text and at the address of any refused sign-in
//   that comes back to it (login/login-page.tsx). A person who is signed in
//   sees nothing of it.
//
// The page's path tells what the nonce is for, since an order comes back to
// the page that started it: a sign-in to the login page, and a verification
// to the profile. At any other address it is of no order of NortFox's, and
// goes to none.

import { startTransition, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { matchPath, useLocation, type Location } from "react-router";
import { isAppPath, useGo } from "../app/go.tsx";
import { PageLoading } from "../app/loading.tsx";
import { useSession } from "../app/session.tsx";
import { giveNonce, nonceIn, type NoncePurpose } from "./nonce-tabs.ts";

/** Where the login page says that a sign-in failed. */
const SIGN_IN_FAILED = "/login?error=sign-in-failed";

/** What the nonce in the address of this path is for, or nothing when no order comes back there. */
function purposeOf(pathname: string): NoncePurpose | undefined {
  if (matchPath("/login", pathname) !== null) {
    return "login";
  }
  return matchPath("/me/*", pathname) === null ? undefined : "verification";
}

/** The query without the code of a refused sign-in. */
function withoutRefusal(search: string): string {
  const query = new URLSearchParams(search);
  query.delete("error");
  const rest = query.toString();
  return rest === "" ? "" : `?${rest}`;
}

/** Takes the nonce out of each address of the page that has one, and gives it to its order. `opens` says that the page shows nothing yet, and `onGiven` that it may. */
function NonceReader({ opens, onGiven }: { readonly opens: boolean; readonly onGiven: () => void }) {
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
      // As one change, as the router's own moves are, so the login page never shows without its text.
      startTransition(() => {
        if (!isTaken && purpose === "login" && taken.current.status !== "signed-in") {
          go(SIGN_IN_FAILED, { replace: true });
        }
        onGiven();
      });
    });
  }, [address, opens, go, taken, onGiven]);
  return null;
}

/** The routes, once the nonce in the address that the page opened at, if it had one, is with its order. */
export function NonceReturn({ children }: { readonly children: ReactNode }) {
  const { hash } = useLocation();
  const [opens, setOpens] = useState(() => nonceIn(hash) !== undefined);
  const given = useCallback(() => {
    setOpens(false);
  }, []);
  return (
    <>
      {/* Before the routes, so its effect runs before theirs: a page that sends the person on as the nonce comes has the last word. */}
      <NonceReader opens={opens} onGiven={given} />
      {opens ? <PageLoading /> : children}
    </>
  );
}
