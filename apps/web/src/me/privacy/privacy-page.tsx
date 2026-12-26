// SPDX-License-Identifier: AGPL-3.0-only

// Data och integritet (docs/design/screens/profile.md, section 4; issue
// #245): how the person's data is handled, which whoever runs the install
// writes. NortFox holds only the address of that privacy notice, and says
// whose text it is, not who the controller is, which it cannot know. The
// section is there only when the address is set (sections.ts).

import type { OperatorLinks } from "@nortfox/client";
import type { UseQueryResult } from "@tanstack/react-query";
import { OperatorLink } from "../../shared/operator-link.tsx";
import { ReadPlace } from "../shared/read-place.tsx";
import { useMeTexts } from "../texts.ts";

export function PrivacyPage({ links }: { readonly links: UseQueryResult<OperatorLinks> }) {
  const { t } = useMeTexts();
  return (
    <ReadPlace read={links} failedText={t("me.page.section-failed")}>
      {({ privacyNotice }) =>
        privacyNotice !== undefined && (
          <>
            <h3 className="text-base font-semibold wrap-anywhere">{t("me.privacy.notice")}</h3>
            <p className="wrap-anywhere">{t("me.privacy.intro")}</p>
            <OperatorLink address={privacyNotice}>{t("me.privacy.read")}</OperatorLink>
          </>
        )
      }
    </ReadPlace>
  );
}
