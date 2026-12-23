// SPDX-License-Identifier: AGPL-3.0-only

// Who is signed in, on a page outside the app (docs/design/rules.md,
// section 3; plan 2.17): the initials, "Inloggad som" and the name, the
// e-mail address, and "Logga ut från NortFox" as a link-style button, before
// any action of the page. The logout takes a key, and "Försök igen" of its
// failure sends the same key (app/logout.tsx); once it succeeds the page
// shows its signed-out state, as the routes give it. The consent page and
// the invitation page show it, and so does slice 2g's link page (its G18).

import type { User } from "@nortfox/client";
import { Button, Initials } from "@nortfox/ui";
import { LogoutFailure, useLogout } from "../app/logout.tsx";
import { texts } from "../texts.ts";

export interface SignedInAsProps {
  /** The person the session signed in. */
  readonly user: Pick<User, "name" | "email">;
}

export function SignedInAs({ user }: SignedInAsProps) {
  const { t } = texts;
  const logout = useLogout();
  return (
    <section aria-label={t("signed-in.label")} className="flex flex-col gap-3">
      <LogoutFailure logout={logout} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Initials name={user.name} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span>{t("signed-in.as", { name: user.name })}</span>
          <span className="truncate text-muted-foreground">{user.email}</span>
        </div>
        <Button type="button" variant="link" className="ms-auto h-auto p-0" busy={logout.busy} onClick={() => void logout.run()}>
          {t("session.logout")}
        </Button>
      </div>
    </section>
  );
}
