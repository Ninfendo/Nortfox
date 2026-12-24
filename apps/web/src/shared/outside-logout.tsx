// SPDX-License-Identifier: AGPL-3.0-only

// A logout on a page outside the app (app/logout.tsx), which knows the
// page's connection (rules.md, section 5; login.md, section 1): with a key,
// and "Försök igen" of its failure on the same key. It needs a connection,
// so while the browser is offline the button that logs out, and "Försök
// igen" of a logout that failed before, are aria-disabled with "Kräver
// anslutning". A logout that failed while the browser says it is offline
// shows no server-failed look: the page reads the connection again, and its
// bar says it. Who is signed in (signed-in-as.tsx), the consent page's
// BankID refusal and "Logga in" after a change (sign-in-again.tsx) log out
// through it.

import { useEffect } from "react";
import { LogoutFailure, useLogout, type Logout } from "../app/logout.tsx";
import { texts } from "../texts.ts";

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
  const logout = useLogout();
  const offline = logout.failure?.kind === "offline";
  useEffect(() => {
    if (offline) {
      onOffline();
    }
  }, [offline, onOffline]);
  return { logout, disabledReason: online ? undefined : texts.t("outside.needs-connection") };
}

/** The failed logout's look, above its button; none for a logout that failed offline, which the page's bar shows. */
export function OutsideLogoutFailure({ logout, disabledReason }: OutsideLogout) {
  return logout.failure?.kind === "offline" ? null : <LogoutFailure logout={logout} disabledReason={disabledReason} />;
}
