// SPDX-License-Identifier: AGPL-3.0-only

// Data och integritet (docs/design/screens/profile.md, section 4; issues
// #148 and #245): how the person's data is handled, which whoever runs the
// install writes, and under it the deletion of the NortFox ID (deletion.tsx).
// NortFox holds only the address of that privacy notice, and says whose text
// it is, not who the controller is, which it cannot know. The block stands
// here only when the address is set, and the deletion always.
//
// The two share one place, with two rules. "Radera NortFox ID" never moves
// when the answer comes: until the read of the address has ended, the place
// waits, and shows neither. And a read that failed takes nothing from the
// person: the deletion shows all the same, under a short text of the block
// with "Försök igen". A read that failed on another section is made again on
// the way here (routes.tsx), so that failure does not count: nobody here
// pressed "Försök igen", and the answer would push the deletion down.

import type { OperatorLinks, Session } from "@nortfox/client";
import type { UseQueryResult } from "@tanstack/react-query";
import { useState } from "react";
import { GivesFocus } from "../../app/gives-focus.tsx";
import { Loading } from "../../app/loading.tsx";
import { useReadFailure } from "../../app/read-failure.ts";
import { RowFailure } from "../../companies/row-failure.tsx";
import { OperatorLink } from "../../shared/operator-link.tsx";
import { useSectionHeading } from "../shared/section-heading.ts";
import { useMeTexts } from "../texts.ts";
import { Deletion } from "./deletion.tsx";

export interface PrivacyPageProps {
  readonly session: Session;
  readonly links: UseQueryResult<OperatorLinks>;
}

export function PrivacyPage({ session, links }: PrivacyPageProps) {
  const { t } = useMeTexts();
  const heading = useSectionHeading();
  // When the read had failed last as the section opened.
  const [before] = useState(links.errorUpdatedAt);
  const { data } = links;
  const { failure, retrying, waits } = useReadFailure({ ...links, isError: links.isError && links.errorUpdatedAt !== before });
  const ended = data !== undefined || failure !== undefined;
  const loads = !ended && !waits;
  return (
    <div className="relative flex flex-col gap-4" aria-busy={loads || undefined}>
      {failure !== undefined && (
        <GivesFocus to={heading}>
          <RowFailure
            failure={failure}
            failedText={t("me.privacy.failed")}
            busy={retrying}
            onRetry={() => {
              void links.refetch();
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
      {data?.privacyNotice !== undefined && (
        <>
          <h3 className="text-base font-semibold wrap-anywhere">{t("me.privacy.notice")}</h3>
          <p className="wrap-anywhere">{t("me.privacy.intro")}</p>
          <OperatorLink address={data.privacyNotice}>{t("me.privacy.read")}</OperatorLink>
        </>
      )}
      {ended && <Deletion session={session} />}
    </div>
  );
}
