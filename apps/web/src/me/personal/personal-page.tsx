// SPDX-License-Identifier: AGPL-3.0-only

// Personuppgifter (docs/design/screens/profile.md, section 1): under its
// heading one card with the person's Personnummer, Namn, Personlig e-post
// and Mobilnummer, from getMe, and then Kontoinställningar with Språk. Each
// row has a file of its own here, and editable-row.tsx is what they share.
// getMe is read again when the tab comes back, since another tab may have
// changed the person's details (app/session.tsx). The login methods say
// whether the install offers BankID, for the personnummer's row alone, so
// they are read beside getMe, and the page neither waits for them nor says
// that they failed.

import type { LoginMethods, Me, Session } from "@nortfox/client";
import type { ReactNode } from "react";
import { call } from "../../api/call.ts";
import { useClient } from "../../api/client.ts";
import { ME_QUERY_KEY, READ_AGAIN_WITH_SESSION } from "../../app/session.tsx";
import { ReadPlace, type ShowMeanwhile } from "../shared/read-place.tsx";
import { useInstallQuery, useSessionQuery } from "../shared/session-query.ts";
import { useMeTexts } from "../texts.ts";
import { EmailRow } from "./email-row.tsx";
import { LanguageRow } from "./language-row.tsx";
import { useTakeProfile } from "./me-changes.ts";
import { MobileRow } from "./mobile-row.tsx";
import { NameRow } from "./name-row.tsx";
import { PinRow } from "./pin-row.tsx";

export function PersonalPage({ session }: { readonly session: Session }) {
  const { t } = useMeTexts();
  const client = useClient();
  const me = useSessionQuery<Me>({ queryKey: ME_QUERY_KEY, queryFn: ({ signal }) => call((options) => client.getMe(options), { signal }), meta: READ_AGAIN_WITH_SESSION });
  const methods = useInstallQuery<LoginMethods>({ queryKey: ["login-methods"], queryFn: ({ signal }) => call((options) => client.getLoginMethods(options), { signal, counts: false }) });
  return (
    <ReadPlace read={me} failedText={t("me.personal.failed")}>
      {(data, showMeanwhile) => <Details session={session} me={data} bankId={methods.data?.bankId === true} showMeanwhile={showMeanwhile} />}
    </ReadPlace>
  );
}

interface DetailsProps {
  readonly session: Session;
  readonly me: Me;
  readonly bankId: boolean;
  readonly showMeanwhile: ShowMeanwhile<Me>;
}

function Details({ session, me, bankId, showMeanwhile }: DetailsProps) {
  const { t } = useMeTexts();
  const takeProfile = useTakeProfile(showMeanwhile);
  return (
    <>
      <CardHeading>{t("me.sections.personal")}</CardHeading>
      <Card>
        <PinRow session={session} me={me} bankId={bankId} takeProfile={takeProfile} />
        <NameRow session={session} user={me.user} takeProfile={takeProfile} />
        <EmailRow session={session} me={me} takeProfile={takeProfile} />
        <MobileRow session={session} mobile={me.mobile} takeProfile={takeProfile} />
      </Card>
      <CardHeading>{t("me.personal.settings")}</CardHeading>
      <Card>
        <LanguageRow session={session} />
      </Card>
    </>
  );
}

/** The heading over a card. */
function CardHeading({ children }: { readonly children: string }) {
  return <h3 className="text-base font-semibold wrap-anywhere [dl+&]:mt-2">{children}</h3>;
}

/** A card of rows, by whose width they lay themselves out. */
function Card({ children }: { readonly children: ReactNode }) {
  return <dl className="@container flex flex-col divide-y divide-border rounded-lg border border-border bg-card text-card-foreground">{children}</dl>;
}
