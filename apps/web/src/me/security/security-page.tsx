// SPDX-License-Identifier: AGPL-3.0-only

// Säkerhet (docs/design/screens/profile.md, section 2; issue #148): under
// its heading a card for each block, in the issue's order. The cards read
// one getMe, which each change here reads again once it is made. The login
// methods say which providers the install has, for Kopplade konton alone: the
// page neither waits for them nor says that they failed. The section stays
// as it stands when another tab chooses a company: a card may hold a
// password that the person has typed (shared/read-place.tsx).

import type { LoginMethods, Me, Session } from "@nortfox/client";
import { call } from "../../api/call.ts";
import { useClient } from "../../api/client.ts";
import { ME_QUERY_KEY, READ_AGAIN_WITH_SESSION } from "../../app/session.tsx";
import { ReadPlace } from "../shared/read-place.tsx";
import { useInstallQuery, useSessionQuery } from "../shared/session-query.ts";
import { useMeTexts } from "../texts.ts";
import { AuthenticatorCard } from "./authenticator-card.tsx";
import { LinkedAccounts } from "./linked-accounts.tsx";
import { PasswordCard } from "./password-card.tsx";
import { RecoveryCard } from "./recovery-card.tsx";
import { TwoStepCard } from "./two-step-card.tsx";

export function SecurityPage({ session }: { readonly session: Session }) {
  const { t } = useMeTexts();
  const client = useClient();
  const me = useSessionQuery<Me>({ queryKey: ME_QUERY_KEY, queryFn: ({ signal }) => call((options) => client.getMe(options), { signal }), meta: READ_AGAIN_WITH_SESSION });
  const methods = useInstallQuery<LoginMethods>({ queryKey: ["login-methods"], queryFn: ({ signal }) => call((options) => client.getLoginMethods(options), { signal, counts: false }) });
  return (
    <ReadPlace read={me} failedText={t("me.page.section-failed")}>
      {({ user, twoStep, personalIdentityNumber, oidcLinks }, showMeanwhile) => (
        <>
          <PasswordCard session={session} email={user.email} />
          <TwoStepCard session={session} twoStep={twoStep} showMeanwhile={showMeanwhile} />
          <AuthenticatorCard session={session} />
          <RecoveryCard session={session} personalIdentityNumber={personalIdentityNumber} />
          <LinkedAccounts session={session} links={oidcLinks} methods={methods} showMeanwhile={showMeanwhile} />
        </>
      )}
    </ReadPlace>
  );
}
