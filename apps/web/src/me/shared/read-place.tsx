// SPDX-License-Identifier: AGPL-3.0-only

// The place of what a section of Hantera NortFox ID reads (docs/design/
// rules.md, section 5; plan 2.5): a skeleton once the read has taken 300
// ms, "Kräver anslutning" while it waits for the connection, the
// server-failed look with "Försök igen", or the server's refusal, when it
// failed, and what it gave once it has come, which stays, with the thin
// line above it, while it is read again. It stays too when that later read
// fails, and the look above it then says that it may be old, not that it
// could not be shown. When a try with "Försök igen" succeeds, the look
// goes, and its focus to the section's heading. What it gave stays also when
// the cache loses it: another tab chose a company, whose cache is a new one,
// or this company again, which empties getMe's answer (app/session.tsx). The
// person is the same, and what stands on the page, such as a row half filled
// in, must stay while its values are read again. A change that is saved in
// that while is shown over them, until the read has answered
// (personal/me-changes.ts).

import type { UseQueryResult } from "@tanstack/react-query";
import { useCallback, useState, type ReactNode } from "react";
import { GivesFocus } from "../../app/gives-focus.tsx";
import { Loading, Refreshing } from "../../app/loading.tsx";
import { useReadFailure } from "../../app/read-failure.ts";
import { RowFailure } from "../../companies/row-failure.tsx";
import { useMeTexts } from "../texts.ts";
import { useSectionHeading } from "./section-heading.ts";

/** Changes what the section shows while the cache holds no answer of the read; the next answer takes its place. */
export type ShowMeanwhile<T> = (change: (shown: T) => T) => void;

export interface ReadPlaceProps<T> {
  readonly read: UseQueryResult<T>;
  /** What did not happen, for the server-failed look of a read that has given nothing yet. */
  readonly failedText: string;
  /** What the read gave, as the section shows it. */
  readonly children: (data: T, showMeanwhile: ShowMeanwhile<T>) => ReactNode;
}

export function ReadPlace<T>({ read, failedText, children }: ReadPlaceProps<T>) {
  const { t } = useMeTexts();
  const heading = useSectionHeading();
  const { failure, retrying, waits } = useReadFailure(read);
  const [last, setLast] = useState(read.data);
  // React renders again at once with the new state, before the children render.
  if (read.data !== undefined && read.data !== last) {
    setLast(read.data);
  }
  const showMeanwhile = useCallback<ShowMeanwhile<T>>((change) => {
    // The section stands on the page, so there is something that it shows.
    setLast((shown) => change(shown as T));
  }, []);
  const data = read.data ?? last;
  const loads = data === undefined && failure === undefined && !waits;
  return (
    <div className="relative flex flex-col gap-4" aria-busy={loads || undefined}>
      <Refreshing active={data !== undefined && read.isFetching && failure === undefined} />
      {failure !== undefined && (
        <GivesFocus to={heading}>
          <RowFailure
            failure={failure}
            failedText={data === undefined ? failedText : t("me.page.old")}
            busy={retrying}
            onRetry={() => {
              void read.refetch();
            }}
          />
        </GivesFocus>
      )}
      {waits && data === undefined && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("outside.needs-connection")}
        </p>
      )}
      {loads && <Loading />}
      {data !== undefined && children(data, showMeanwhile)}
    </div>
  );
}
