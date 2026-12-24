// SPDX-License-Identifier: AGPL-3.0-only

// "Logga ut från NortFox" (issue #13, open point 8): logout with a key, then
// the page drops the cache, the browser's other tabs hear of it (D41), and
// the login page shows (plan 2.8). The old cookie is refused on the next
// call (slice 2c). "Försök igen" sends the same key. A 401 means the session
// had ended already, so the page shows the login page too. The company
// picker's page shows this button in every state, with its failure above it
// (login.md, section 5). The frame's user menu has the logout as an entry,
// and the frame shows its failure at the top of the content area. While
// the browser is offline, the button says "Kräver anslutning".

import { Button } from "@nortfox/ui";
import { useState } from "react";
import { errorIdOf, failureOf, keyedWrite, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { ServerFailed } from "./failure.tsx";
import { useOnline } from "./online.ts";
import { useSession } from "./session.tsx";
import { useTexts } from "./texts.tsx";

/** The logout: its call, whether it runs, and why it failed, for the button and the place that shows its failure. */
export interface Logout {
  readonly run: () => Promise<void>;
  readonly busy: boolean;
  readonly failure: Failure | undefined;
}

/** The logout of the session, with one key for every try. */
export function useLogout(): Logout {
  const client = useClient();
  const { loggedOut } = useSession();
  const [write] = useState(() => keyedWrite((options) => client.logout(options)));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const run = async () => {
    setBusy(true);
    setFailure(undefined);
    try {
      await write.run();
      loggedOut();
    } catch (error) {
      setBusy(false);
      setFailure(failureOf(error));
    }
  };
  return { run, busy, failure };
}

/** "Logga ut från NortFox". */
export function LogoutAction({ logout }: { readonly logout: Logout }) {
  const { t } = useTexts();
  const { online } = useOnline();
  return (
    <Button type="button" variant="outline" busy={logout.busy} disabledReason={online ? undefined : t("outside.needs-connection")} onClick={() => void logout.run()}>
      {t("session.logout")}
    </Button>
  );
}

/** The server-failed look of a failed logout, with "Försök igen"; nothing for a 401, since the login page follows, nor offline, where the bar shows. */
export function LogoutFailure({ logout }: { readonly logout: Logout }) {
  const { t } = useTexts();
  const { failure } = logout;
  return failure !== undefined && failure.kind !== "signed-out" && failure.kind !== "offline" ? (
    <ServerFailed text={t("session.logout-failed")} errorId={errorIdOf(failure)} onRetry={() => void logout.run()} />
  ) : null;
}

/** The button with its failure above it, as the company picker's page shows it. */
export function LogoutButton() {
  const logout = useLogout();
  return (
    <div className="flex flex-col gap-3">
      <LogoutFailure logout={logout} />
      <LogoutAction logout={logout} />
    </div>
  );
}
