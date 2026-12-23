// SPDX-License-Identifier: AGPL-3.0-only

// The message at the top of a form on a page outside the app, for an action
// that is not a sign-in, such as an approval, an acceptance, a reset or a
// recovery (docs/design/screens/login.md, section 1; rules.md, section 5).
// A refusal shows the server's text, and a 429 or a 503 does so in the
// warning look. When the server failed or gave no answer in 30 seconds, the
// server-failed look says what did not happen, the action's own words, with
// "Försök igen" and "Kopiera fel-ID": the login form's own message says that
// the person is not signed in, which holds only for a sign-in. Focus moves
// to the message when it shows. A 401 has signed the page out, and offline
// shows the page's bar, so neither gives a message. The bar is here too.

import { CircleAlert, Clock, WifiOff } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Failure } from "../api/call.ts";
import { ServerFailed } from "../app/failure.tsx";
import type { FormMessage } from "../login/login-form.tsx";
import { texts } from "../texts.ts";

/** The message of an action's failure: `notDone` says what did not happen when the server failed. */
export function actionMessage(failure: Failure, notDone: string): FormMessage | undefined {
  const { t } = texts;
  switch (failure.kind) {
    case "signed-out":
    case "offline":
      return undefined;
    case "not-allowed":
      return { look: "refusal", text: failure.problem.detail };
    case "refused":
      return { look: failure.status === 429 || failure.status === 503 ? "warning" : "refusal", text: failure.problem.detail };
    case "server-failed":
      return { look: "server", text: t("outside.server-failed-then", { what: notDone }), errorId: failure.errorId };
    case "timeout":
      return { look: "server", text: t("outside.timeout-then", { what: notDone }) };
  }
}

export interface PageMessageProps {
  readonly message: FormMessage;
  /** "Försök igen" of the server-failed look. */
  readonly onRetry: () => void;
  /** Why "Försök igen" cannot send now, such as "Kräver anslutning" while offline. */
  readonly disabledReason?: string | undefined;
}

/** The message, which takes focus when it shows. The server-failed look's "Försök igen" is an outline button, so the form keeps its one primary. */
export function PageMessage({ message, onRetry, disabledReason }: PageMessageProps) {
  const own = useRef<HTMLDivElement>(null);
  useEffect(() => {
    own.current?.focus();
  }, [message]);
  if (message.look === "server") {
    return <ServerFailed ref={own} text={message.text} errorId={message.errorId} inForm disabledReason={disabledReason} onRetry={onRetry} />;
  }
  return (
    <div
      ref={own}
      role="alert"
      tabIndex={-1}
      data-look={message.look}
      className={
        message.look === "warning"
          ? "flex items-start gap-2 rounded-lg bg-warning-tint p-3 text-warning-ink"
          : "flex items-start gap-2 rounded-lg bg-[var(--destructive-tint)] p-3 text-[var(--destructive-ink)]"
      }
    >
      {message.look === "warning" ? <Clock aria-hidden className="mt-0.5 size-4 shrink-0" /> : <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />}
      <span>{message.text}</span>
    </div>
  );
}

/** The bar of a page outside the app while the browser is offline (login.md, section 1). */
export function OfflineBar({ online }: { readonly online: boolean }) {
  return online ? null : (
    <p role="status" className="flex items-start gap-2 rounded-lg bg-warning-tint p-3 text-warning-ink">
      <WifiOff aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{texts.t("outside.offline")}</span>
    </p>
  );
}
