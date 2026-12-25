// SPDX-License-Identifier: AGPL-3.0-only

// A logout on a page outside the app: the tab's one (app/logout.tsx), with
// the page's connection (rules.md, section 5; login.md, section 1). It needs
// a connection, so while the browser is offline the button that logs out,
// and "Försök igen" of a logout that failed before (LogoutFailure), are
// aria-disabled with "Kräver anslutning". A logout that failed while the
// browser says it is offline shows no server-failed look: the page reads the
// connection again, and its bar says it. Who is signed in
// (signed-in-as.tsx), the consent page's BankID refusal and "Logga in" after
// a change (sign-in-again.tsx) log out through it: each is busy while the
// logout runs, and a page shows its failure in one place. Where the view has
// a primary of its own, "Försök igen" is an outline button (inForm): one
// primary per view (login.md, section 1). The BankID refusal's view has no
// other, so there it is the primary.

import { useEffect } from "react";
import { useLogout } from "../app/logout.tsx";
import type { Logout } from "../app/person-actions.tsx";
import { useTexts } from "../app/texts.tsx";

export interface OutsideLogout {
  readonly logout: Logout;
  /** "Kräver anslutning" while the browser is offline, for the button that logs out and for its failure's "Försök igen". */
  readonly disabledReason: string | undefined;
}

/**
 * The logout, with the page's connection: `online` as the page's bar reads
 * it, and `onOffline`, which reads it again when the logout failed offline.
 */
export function useOutsideLogout(online: boolean, onOffline: () => void): OutsideLogout {
  const { t } = useTexts();
  const logout = useLogout();
  const offline = logout.failure?.kind === "offline";
  useEffect(() => {
    if (offline) {
      onOffline();
    }
  }, [offline, onOffline]);
  return { logout, disabledReason: online ? undefined : t("outside.needs-connection") };
}
