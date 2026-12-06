// SPDX-License-Identifier: AGPL-3.0-only

// "Logga ut från NortFox" (issue #13, open point 8): logout with a key, then
// the page drops the cache, the browser's other tabs hear of it (D41), and
// the login page shows (plan 2.8). The old cookie is refused on the next
// call (slice 2c). "Försök igen" sends the same key. A 401 means the session
// had ended already, so the page shows the login page too. The company
// picker's page shows this button in every state (login.md, section 5).
// Until slice 2d's part 4b brings the user menu, the frame's top bar shows
// it too.

import { Button } from "@nortfox/ui";
import { useState } from "react";
import { errorIdOf, failureOf, keyedWrite, type Failure } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { texts } from "../texts.ts";
import { ServerFailed } from "./failure.tsx";
import { useSession } from "./session.tsx";

export function LogoutButton() {
  const { t } = texts;
  const client = useClient();
  const { loggedOut } = useSession();
  const [write] = useState(() => keyedWrite((options) => client.logout(options)));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const logout = async () => {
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
  return (
    <div className="flex flex-col gap-3">
      {failure !== undefined && failure.kind !== "signed-out" && (
        <ServerFailed text={t("session.logout-failed")} errorId={errorIdOf(failure)} onRetry={() => void logout()} />
      )}
      <Button type="button" variant="outline" busy={busy} onClick={() => void logout()}>
        {t("session.logout")}
      </Button>
    </div>
  );
}
