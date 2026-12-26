// SPDX-License-Identifier: AGPL-3.0-only

// Personuppgifter (docs/design/screens/profile.md, section 1): under its
// heading one card with the person's Personnummer, Namn, Personlig e-post
// and Mobilnummer, from getMe, and then Kontoinställningar with Språk. Each
// row that can be changed has a file of its own here, and editable-row.tsx
// is what they share. A personnummer is added once and never changed, so one
// that is set shows with the field-level lock of docs/design/rules.md,
// section 4, and its reason. It shows without its last four digits, as in
// the established system: getMe gives the whole number, and the page cuts it
// before it draws it, so no element holds the rest. getMe is read again when
// the tab comes back, since another tab may have changed the person's
// details (app/session.tsx).

import type { Me, Session } from "@nortfox/client";
import { Lock } from "lucide-react";
import type { ReactNode } from "react";
import { call } from "../../api/call.ts";
import { useClient } from "../../api/client.ts";
import { ME_QUERY_KEY, READ_AGAIN_WITH_SESSION } from "../../app/session.tsx";
import { ReadPlace } from "../shared/read-place.tsx";
import { useSessionQuery } from "../shared/session-query.ts";
import { useMeTexts } from "../texts.ts";
import { Missing, Row } from "./editable-row.tsx";
import { EmailRow } from "./email-row.tsx";
import { LanguageRow } from "./language-row.tsx";
import { MobileRow } from "./mobile-row.tsx";
import { NameRow } from "./name-row.tsx";

export function PersonalPage({ session }: { readonly session: Session }) {
  const { t } = useMeTexts();
  const client = useClient();
  const me = useSessionQuery<Me>({ queryKey: ME_QUERY_KEY, queryFn: ({ signal }) => call((options) => client.getMe(options), { signal }), meta: READ_AGAIN_WITH_SESSION });
  return (
    <ReadPlace read={me} failedText={t("me.personal.failed")}>
      {(data) => <Details session={session} me={data} />}
    </ReadPlace>
  );
}

function Details({ session, me }: { readonly session: Session; readonly me: Me }) {
  const { t } = useMeTexts();
  const { user, personalIdentityNumber, mobile } = me;
  return (
    <>
      <CardHeading>{t("me.sections.personal")}</CardHeading>
      <Card>
        <Row label={t("me.personal.pin")}>
          {personalIdentityNumber === undefined ? (
            <Missing />
          ) : (
            <Locked reason={t("me.personal.pin-locked")}>
              <PersonalIdentityNumber number={personalIdentityNumber} />
            </Locked>
          )}
        </Row>
        <NameRow session={session} user={user} />
        <EmailRow session={session} me={me} />
        <MobileRow session={session} mobile={mobile} />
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

/** A value that cannot be changed, and why (rules.md, section 4, Field level). */
function Locked({ reason, children }: { readonly reason: string; readonly children: ReactNode }) {
  return (
    <span className="flex flex-col items-start gap-1">
      <span className="inline-flex items-center gap-2 rounded-md bg-muted px-2 py-1 font-num tabular-nums">
        <Lock aria-hidden className="size-4 shrink-0" />
        <span>{children}</span>
      </span>
      <span className="text-sm text-muted-foreground">{reason}</span>
    </span>
  );
}

/** How much of a personnummer shows: its date, ÅÅÅÅMMDD, of ÅÅÅÅMMDD-NNNN. */
const DATE_LENGTH = 8;

/** A personnummer without its last four digits: its date and four dots, and for a screen reader a text that says so in the dots' place. */
function PersonalIdentityNumber({ number }: { readonly number: string }) {
  const { t } = useMeTexts();
  return (
    <>
      {number.slice(0, DATE_LENGTH)}
      <span aria-hidden>••••</span> <span className="sr-only">{t("me.personal.pin-hidden")}</span>
    </>
  );
}
