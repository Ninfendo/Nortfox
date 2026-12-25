// SPDX-License-Identifier: AGPL-3.0-only

// "Logga in" at the foot of a page outside the app whose next page is the
// login page: the new NortFox ID's secret on the invitation page, and the
// notice of a reset or a recovery shown in place (login.md, sections 7 to
// 9). With a session live, another person's or one that the page's own
// sign-in made, it logs that session out first, with a key, since the
// signed-in routes have no login page, and the failed logout shows above
// it (app/logout.tsx), with "Försök igen" as an outline button: "Logga in"
// stays the one primary. When that look goes and takes focus with it, focus
// goes to "Logga in", never to the body. That logout needs a connection:
// offline, the button and "Försök igen" are aria-disabled with "Kräver
// anslutning", and a logout that failed offline shows the page's bar, which
// the page puts at its top, never the server-failed look
// (outside-logout.tsx). With no session, it needs no call.

import { Button } from "@nortfox/ui";
import { useEffect, useRef } from "react";
import { LogoutFailure } from "../app/logout.tsx";
import { useTexts } from "../app/texts.tsx";
import { useOutsideLogout } from "./outside-logout.tsx";

export interface SignInAgainProps {
  /** Whether a session is live, which the button logs out first. */
  readonly logsOut: boolean;
  /** Whether the browser is online, as the page's bar reads it. */
  readonly online: boolean;
  /** The logout failed while the browser says it is offline: the page reads it again, and shows its bar. */
  readonly onOffline: () => void;
  /** What the click does before the logout, such as giving the router the login page as the next page. */
  readonly onClick?: (() => void) | undefined;
}

export function SignInAgain({ logsOut, online, onOffline, onClick }: SignInAgainProps) {
  const { t } = useTexts();
  const { logout, disabledReason } = useOutsideLogout(online, onOffline);
  const own = useRef<HTMLButtonElement>(null);
  const failed = logout.failure !== undefined;
  const hadFailed = useRef(failed);
  useEffect(() => {
    if (hadFailed.current && !failed && document.activeElement === document.body) {
      own.current?.focus();
    }
    hadFailed.current = failed;
  }, [failed]);
  return (
    <>
      <LogoutFailure logout={logout} disabledReason={disabledReason} inForm />
      <Button
        ref={own}
        type="button"
        className="h-10 w-full"
        busy={logout.busy}
        disabledReason={logsOut ? disabledReason : undefined}
        onClick={() => {
          onClick?.();
          if (logsOut) {
            void logout.run();
          }
        }}
      >
        {t("outside.sign-in-again")}
      </Button>
    </>
  );
}
