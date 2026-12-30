// SPDX-License-Identifier: AGPL-3.0-only

// Who is signed in, on a page outside the app (docs/design/rules.md,
// section 3; plan 2.17): the initials, "Inloggad som" and the name, the
// e-mail address, and "Logga ut från NortFox" as a link-style button, before
// any action of the page. The name and the address show whole, on more
// lines when they are wider than their place. The logout takes a key, and
// "Försök igen" of its failure follows its key rule (app/logout.tsx). That
// button is an outline one, since the page has a primary of its own, and
// the failure goes once another person is signed in, or the same person has
// chosen another company; focus on it then goes to the logout, unless the
// page has moved it to its heading. When the logout succeeds the page shows
// its signed-out state, as the routes give it. It needs a connection: the
// page gives its own, so offline the button and "Försök igen" say "Kräver
// anslutning", and a logout that failed offline shows the page's bar, not
// the server-failed look (outside-logout.tsx). The consent page and the
// invitation page show it, and so does slice 2g's link page (its G18).

import type { User } from "@nortfox/client";
import { Button, Initials } from "@nortfox/ui";
import { useRef } from "react";
import { LogoutFailure } from "../app/logout.tsx";
import { useTexts } from "../app/texts.tsx";
import { useFocusAfterFailure, useOutsideLogout } from "./outside-logout.tsx";

export interface SignedInAsProps {
  /** The person the session signed in. */
  readonly user: Pick<User, "name" | "email">;
  /** Whether the browser is online, as the page's bar reads it. */
  readonly online: boolean;
  /** The logout failed while the browser says it is offline: the page reads it again, and shows its bar. */
  readonly onOffline: () => void;
  /** Whether the page shows a failed logout in another place, whose button logs out too: the tab has one logout (app/person-actions.tsx), so its failure would show twice. */
  readonly failureElsewhere?: boolean | undefined;
}

export function SignedInAs({ user, online, onOffline, failureElsewhere = false }: SignedInAsProps) {
  const { t } = useTexts();
  const { logout, disabledReason } = useOutsideLogout(online, onOffline);
  const own = useRef<HTMLButtonElement>(null);
  useFocusAfterFailure(!failureElsewhere && logout.failure !== undefined, own);
  return (
    <section aria-label={t("signed-in.label")} className="flex flex-col gap-3">
      {!failureElsewhere && <LogoutFailure logout={logout} disabledReason={disabledReason} inForm />}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Initials name={user.name} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span>{t("signed-in.as", { name: user.name })}</span>
          <span className="text-muted-foreground">{user.email}</span>
        </div>
        <Button ref={own} type="button" variant="link" className="ms-auto h-auto max-w-full p-0 whitespace-normal" busy={logout.busy} disabledReason={disabledReason} onClick={() => void logout.run()}>
          {t("session.logout")}
        </Button>
      </div>
    </section>
  );
}
