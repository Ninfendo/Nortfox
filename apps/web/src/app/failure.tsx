// SPDX-License-Identifier: AGPL-3.0-only

// The server-failed look (docs/design/rules.md, section 5): the destructive
// tint and the server-off icon, what did not happen, "Försök igen", and
// "Kopiera fel-ID" only when the answer gave an error id. While the view tries
// again, "Försök igen" is busy: it keeps its label, gains a spinner and
// aria-busy, and takes no click (plan 2.9). When the view cannot try again,
// such as a form while the browser is offline, it is aria-disabled with the
// reason, "Kräver anslutning" (docs/design/screens/login.md, section 1): so is
// every one while the browser is offline (rules.md, section 5). "Försök igen" is the view's
// primary where the look stands alone. In a form, which has its
// own primary, such as the login page's "Logga in", it is an outline button
// (one primary per view, rules.md section 7). An outline button's own fill
// in dark would bring its text, the destructive ink, below 4.5:1 over the
// tint, so the look's outline buttons have none there, but on hover. In a
// window under 12 rem wide, as a phone's is with a font of twice the size,
// the icon goes and the padding is small, so the words have the room, a
// button's inside the button, and a word longer than its line breaks, as in
// the offline bar (offline-bar.tsx).

import { Button } from "@nortfox/ui";
import { ServerOff } from "lucide-react";
import type { Ref } from "react";
import { LOOK_ICON } from "./offline-bar.tsx";
import { useOnline } from "./online.ts";
import { useTexts } from "./texts.tsx";

/** The words of a button break onto more lines where the look is narrower than they are, as with a large font in a narrow window. */
const BREAKS = "min-h-fit max-w-full py-1 whitespace-normal";
/** An outline button on the destructive tint: no fill of its own in dark, so its text keeps 4.5:1 over the tint. */
const ON_TINT = `${BREAKS} dark:bg-transparent dark:hover:bg-input/50`;

export interface ServerFailedProps {
  /** What did not happen. */
  readonly text: string;
  /** The error id of the server's answer, when it gave one. */
  readonly errorId?: string | undefined;
  readonly onRetry: () => void;
  /** Whether the view is trying again, so "Försök igen" is busy. */
  readonly busy?: boolean | undefined;
  /** Why "Försök igen" cannot send now, such as "Kräver anslutning" while offline: it is aria-disabled with the reason. */
  readonly disabledReason?: string | undefined;
  /** Whether the view has a primary of its own, so "Försök igen" is not one. */
  readonly inForm?: boolean | undefined;
  /** The look's element, which takes focus when it shows. */
  readonly ref?: Ref<HTMLDivElement> | undefined;
}

export function ServerFailed({ text, errorId, onRetry, busy = false, disabledReason, inForm = false, ref }: ServerFailedProps) {
  const { t } = useTexts();
  const { online } = useOnline();
  const reason = disabledReason ?? (online ? undefined : t("outside.needs-connection"));
  return (
    <div ref={ref} role="alert" tabIndex={-1} className="flex flex-col gap-3 rounded-lg bg-destructive-tint p-4 text-destructive-ink tiny:p-1">
      <p className="flex items-start gap-2 wrap-anywhere">
        <ServerOff aria-hidden className={LOOK_ICON} />
        <span>{text}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant={inForm ? "outline" : "default"} className={inForm ? ON_TINT : BREAKS} busy={busy} disabledReason={reason} onClick={onRetry}>
          {t("outside.retry")}
        </Button>
        {errorId !== undefined && (
          <Button type="button" variant="outline" className={ON_TINT} onClick={() => void navigator.clipboard.writeText(errorId)}>
            {t("outside.copy-error-id")}
          </Button>
        )}
      </div>
    </div>
  );
}
