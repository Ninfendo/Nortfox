// SPDX-License-Identifier: AGPL-3.0-only

// "Logga ut från NortFox" (issue #13, open point 8): logout with a key, then
// the page drops the cache, the browser's other tabs hear of it (D41), and
// the login page shows (plan 2.8). The old cookie is refused on the next
// call (slice 2c). "Försök igen" sends the same key, as long as the page
// still has the session that it tried to end. A page may stay as it is when
// the session changes, such as the invitation's, so once the page has read
// the session again the next logout takes a new key: the server keeps each
// person's keys, and it answers a repeated one with the first answer and
// ends no session. The failure goes when another person signs in. A 401
// means the session had ended already, so the page shows the login page too. The company
// picker's page shows this button in every state, with its failure above it
// (login.md, section 5). Until slice 2d's part 4b brings the user menu, the
// frame's top bar shows the button too, and the frame shows its failure
// under the top bar, which has no room for it.

import type { Session } from "@nortfox/client";
import { Button } from "@nortfox/ui";
import { useRef, useState } from "react";
import { errorIdOf, failureOf, keyedWrite, type Failure, type KeyedWrite } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { texts } from "../texts.ts";
import { ServerFailed } from "./failure.tsx";
import { useSession } from "./session.tsx";

/** The logout: its call, whether it runs, and why it failed, for the button and the place that shows its failure. */
export interface Logout {
  readonly run: () => Promise<void>;
  readonly busy: boolean;
  readonly failure: Failure | undefined;
}

/** Why a logout failed, and whose it was, when the page knew. */
interface FailedLogout {
  readonly failure: Failure;
  readonly user: string | undefined;
}

/** The logout of the session that the page has read, with one key for every try to end that session. */
export function useLogout(): Logout {
  const client = useClient();
  const { state, loggedOut } = useSession();
  const session = state.status === "signed-in" ? state.session : undefined;
  const user = session?.user.id;
  const write = useRef<{ readonly session: Session | undefined; readonly keyed: KeyedWrite<void> } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<FailedLogout | undefined>(undefined);
  // React renders again at once: the failure is of the person who tried, not of the one who has signed in since.
  if (failed?.user !== undefined && failed.user !== user) {
    setFailed(undefined);
  }
  const run = async () => {
    setBusy(true);
    setFailed(undefined);
    // Each read of the session gives a new one, so a logout after it never repeats the key of a session that is gone.
    if (write.current === undefined || write.current.session !== session) {
      write.current = { session, keyed: keyedWrite((options) => client.logout(options)) };
    }
    try {
      await write.current.keyed.run();
      loggedOut();
    } catch (error) {
      setBusy(false);
      setFailed({ failure: failureOf(error), user });
    }
  };
  return { run, busy, failure: failed?.failure };
}

/** "Logga ut från NortFox". */
export function LogoutAction({ logout }: { readonly logout: Logout }) {
  return (
    <Button type="button" variant="outline" busy={logout.busy} onClick={() => void logout.run()}>
      {texts.t("session.logout")}
    </Button>
  );
}

export interface LogoutFailureProps {
  readonly logout: Logout;
  /** Why "Försök igen" cannot send now, from a page that knows its connection (shared/outside-logout.tsx). */
  readonly disabledReason?: string | undefined;
  /** Whether the view has a primary of its own, so "Försök igen" is not one. */
  readonly inForm?: boolean | undefined;
}

/** The server-failed look of a failed logout, with "Försök igen"; nothing for a 401, since the login page follows. */
export function LogoutFailure({ logout, disabledReason, inForm }: LogoutFailureProps) {
  const { failure } = logout;
  return failure !== undefined && failure.kind !== "signed-out" ? (
    <ServerFailed text={texts.t("session.logout-failed")} errorId={errorIdOf(failure)} disabledReason={disabledReason} inForm={inForm} onRetry={() => void logout.run()} />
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
