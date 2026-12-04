// SPDX-License-Identifier: AGPL-3.0-only

// The server-failed look (docs/design/rules.md, section 5): the destructive
// tint and the server-off icon, what did not happen, "Försök igen", and
// "Kopiera fel-ID" only when the answer gave an error id.

import { Button } from "@nortfox/ui";
import { ServerOff } from "lucide-react";
import type { Ref } from "react";
import { texts } from "../texts.ts";

export interface ServerFailedProps {
  /** What did not happen. */
  readonly text: string;
  /** The error id of the server's answer, when it gave one. */
  readonly errorId?: string | undefined;
  readonly onRetry: () => void;
  /** The look's element, which takes focus when it shows. */
  readonly ref?: Ref<HTMLDivElement> | undefined;
}

export function ServerFailed({ text, errorId, onRetry, ref }: ServerFailedProps) {
  const { t } = texts;
  return (
    <div ref={ref} role="alert" tabIndex={-1} className="flex flex-col gap-3 rounded-lg bg-[var(--destructive-tint)] p-4 text-[var(--destructive-ink)]">
      <p className="flex items-start gap-2">
        <ServerOff aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>{text}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onRetry}>
          {t("outside.retry")}
        </Button>
        {errorId !== undefined && (
          <Button type="button" variant="outline" onClick={() => void navigator.clipboard.writeText(errorId)}>
            {t("outside.copy-error-id")}
          </Button>
        )}
      </div>
    </div>
  );
}
