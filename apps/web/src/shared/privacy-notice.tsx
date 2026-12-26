// SPDX-License-Identifier: AGPL-3.0-only

// The link to the operator's privacy notice, "Integritetsmeddelande", as the
// last line of the login page and of the invitation page (docs/design/
// screens/login.md, sections 3 and 7; issue #245). It reads the operator's
// links once, as it shows, and shows nothing until the answer has come: the
// page works without it, and nothing stands under it that it could move.
// With no notice set it shows nothing, and so it does when the call fails,
// gets no answer in 30 seconds or finds the browser offline: that is no
// error to a person who signs in, and the next visit asks again. The terms
// show on the profile page only (me/terms/terms-page.tsx).

import type { OperatorLinks } from "@nortfox/client";
import { useEffect, useState } from "react";
import { call } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { useTexts } from "../app/texts.tsx";
import { OperatorLink } from "./operator-link.tsx";

export function PrivacyNotice() {
  const { t } = useTexts();
  const client = useClient();
  const [links, setLinks] = useState<OperatorLinks>({});
  useEffect(() => {
    const controller = new AbortController();
    call((options) => client.getOperatorLinks(options), { signal: controller.signal, counts: false }).then(setLinks, () => undefined);
    return () => {
      controller.abort();
    };
  }, [client]);
  return links.privacyNotice === undefined ? null : <OperatorLink address={links.privacyNotice}>{t("outside.privacy-notice")}</OperatorLink>;
}
