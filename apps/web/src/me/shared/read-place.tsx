// SPDX-License-Identifier: AGPL-3.0-only

// The place of what a section of Hantera NortFox ID reads (docs/design/
// rules.md, section 5; plan 2.5): a skeleton once the read has taken 300
// ms, "Kräver anslutning" while it waits for the connection, the
// server-failed look with "Försök igen", or the server's refusal, when it
// failed, and what it gave once it has come, which stays, with the thin
// line above it, while it is read again. It stays too when that later read
// fails, and the look above it then says that it may be old, not that it
// could not be shown. When a try with "Försök igen" succeeds, the look
// goes, and its focus to the section's heading.

import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { GivesFocus } from "../../app/gives-focus.tsx";
import { Loading, Refreshing } from "../../app/loading.tsx";
import { useReadFailure } from "../../app/read-failure.ts";
import { RowFailure } from "../../companies/row-failure.tsx";
import { useMeTexts } from "../texts.ts";
import { useSectionHeading } from "./section-heading.ts";

export interface ReadPlaceProps<T> {
  readonly read: UseQueryResult<T>;
  /** What did not happen, for the server-failed look of a read that has given nothing yet. */
  readonly failedText: string;
  /** What the read gave, as the section shows it. */
  readonly children: (data: T) => ReactNode;
}

export function ReadPlace<T>({ read, failedText, children }: ReadPlaceProps<T>) {
  const { t } = useMeTexts();
  const heading = useSectionHeading();
  const { failure, retrying, waits } = useReadFailure(read);
  const loads = read.isPending && failure === undefined && !waits;
  return (
    <div className="relative flex flex-col gap-4" aria-busy={loads || undefined}>
      <Refreshing active={read.isRefetching && failure === undefined} />
      {failure !== undefined && (
        <GivesFocus to={heading}>
          <RowFailure
            failure={failure}
            failedText={read.data === undefined ? failedText : t("me.page.old")}
            busy={retrying}
            onRetry={() => {
              void read.refetch();
            }}
          />
        </GivesFocus>
      )}
      {waits && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("outside.needs-connection")}
        </p>
      )}
      {loads && <Loading />}
      {read.data !== undefined && children(read.data)}
    </div>
  );
}
