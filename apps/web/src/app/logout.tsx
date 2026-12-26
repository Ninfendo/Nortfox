// SPDX-License-Identifier: AGPL-3.0-only

// "Logga ut från NortFox" (issue #13, open point 8): logout with a key, then
// the page drops the cache, the browser's other tabs hear of it (D41), and
// the login page shows (plan 2.8). The old cookie is refused on the next
// call (slice 2c). "Försök igen" sends the same key until the tab has taken
// the session anew. A 401 means the session had ended already, so the page
// shows the login page and tells the other tabs too, unless a page has
// signed a person in itself since the logout started: the session that
// lives is another one then, and nothing changes. The tab has one logout,
// kept above the routes (person-actions.tsx): the company picker's page shows
// this button in every state, with its failure above it (login.md, section
// 5), the frame's user menu has the logout as an entry, whose failure the
// frame shows at the top of the content area, and the pages that slice 2c's
// links open have it too (shared/outside-logout.tsx). So a logout that starts
// in the one place is busy in the other, and its failure shows where the tab
// is. While it is tried again, the look stays, with "Försök igen" busy. While
// the browser is offline, the button says "Kräver anslutning".

import { Button } from "@nortfox/ui";
import { errorIdOf } from "../api/call.ts";
import { ServerFailed } from "./failure.tsx";
import { useOnline } from "./online.ts";
import { usePersonActions, type Logout } from "./person-actions.tsx";
import { useTexts } from "./texts.tsx";

/** The logout of the session: the tab's one (person-actions.tsx). */
export function useLogout(): Logout {
  return usePersonActions().logout;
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

export interface LogoutFailureProps {
  readonly logout: Logout;
  /** Why "Försök igen" cannot send now, from a page that knows its connection (shared/outside-logout.tsx). */
  readonly disabledReason?: string | undefined;
  /** Whether the view has a primary of its own, so "Försök igen" is not one. */
  readonly inForm?: boolean | undefined;
}

/** The server-failed look of a failed logout, with "Försök igen", busy while the logout is tried again; nothing for a 401, since the login page follows, nor offline, where the bar shows. */
export function LogoutFailure({ logout, disabledReason, inForm }: LogoutFailureProps) {
  const { t } = useTexts();
  const { failure } = logout;
  return failure !== undefined && failure.kind !== "signed-out" && failure.kind !== "offline" ? (
    <ServerFailed text={t("session.logout-failed")} errorId={errorIdOf(failure)} busy={logout.busy} disabledReason={disabledReason} inForm={inForm} onRetry={() => void logout.run()} />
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
