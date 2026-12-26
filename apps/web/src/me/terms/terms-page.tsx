// SPDX-License-Identifier: AGPL-3.0-only

// Avtal och villkor (docs/design/screens/profile.md, section 5; issue #245):
// the terms for using NortFox, which whoever runs the install writes.
// NortFox holds only their address. Nobody accepts them here, so the section
// says nothing of that, nor of a version or a date. It is there only when
// the address is set (sections.ts).

import type { OperatorLinks } from "@nortfox/client";
import type { UseQueryResult } from "@tanstack/react-query";
import { OperatorLink } from "../../shared/operator-link.tsx";
import { ReadPlace } from "../shared/read-place.tsx";
import { useMeTexts } from "../texts.ts";

export function TermsPage({ links }: { readonly links: UseQueryResult<OperatorLinks> }) {
  const { t } = useMeTexts();
  return (
    <ReadPlace read={links} failedText={t("me.page.section-failed")}>
      {({ terms }) =>
        terms !== undefined && (
          <>
            <p className="wrap-anywhere">{t("me.terms.intro")}</p>
            <OperatorLink address={terms}>{t("me.terms.read")}</OperatorLink>
          </>
        )
      }
    </ReadPlace>
  );
}
