// SPDX-License-Identifier: AGPL-3.0-only

// Personuppgifter (docs/design/screens/profile.md, section 1): under its
// heading one card with the person's Personnummer, Namn, Personlig e-post
// and Mobilnummer, from getMe, and then Kontoinställningar with Språk. Språk
// has the user menu's value: the language chosen last while a change runs,
// else the session's, which a change updates at once, when getMe may still
// hold the old one. A personnummer is added once and never changed, so one
// that is set shows with the field-level lock of docs/design/rules.md,
// section 4, and its reason. It shows without its last four digits, as in
// the established system: getMe gives the whole number, and the page cuts it
// before it draws it, so no element holds the rest. The rows show the values
// only: the changes, with "Ändra", come next in slice 2g. getMe is read
// again when the tab comes back, since another tab may have changed the
// person's details (app/session.tsx). A value stands beside its label where
// the card has room for both, which it measures in the browser's own font
// size, and under it elsewhere and below 768 px.

import type { Me, Session } from "@nortfox/client";
import type { Language } from "@nortfox/i18n";
import { Lock } from "lucide-react";
import type { ReactNode } from "react";
import { call } from "../../api/call.ts";
import { useClient } from "../../api/client.ts";
import { usePersonActions } from "../../app/person-actions.tsx";
import { ME_QUERY_KEY, READ_AGAIN_WITH_SESSION } from "../../app/session.tsx";
import { ReadPlace } from "../shared/read-place.tsx";
import { useSessionQuery } from "../shared/session-query.ts";
import { useMeTexts } from "../texts.ts";

export function PersonalPage({ session }: { readonly session: Session }) {
  const { t } = useMeTexts();
  const client = useClient();
  const { language } = usePersonActions();
  const me = useSessionQuery<Me>({ queryKey: ME_QUERY_KEY, queryFn: ({ signal }) => call((options) => client.getMe(options), { signal }), meta: READ_AGAIN_WITH_SESSION });
  return (
    <ReadPlace read={me} failedText={t("me.personal.failed")}>
      {(data) => <Details me={data} language={language.chosen ?? session.user.language} />}
    </ReadPlace>
  );
}

function Details({ me, language }: { readonly me: Me; readonly language: Language }) {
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
        <Row label={t("me.personal.name")}>{user.name}</Row>
        <Row label={t("me.personal.email")}>{user.email}</Row>
        <Row label={t("me.personal.mobile")}>{mobile ?? <Missing />}</Row>
      </Card>
      <CardHeading>{t("me.personal.settings")}</CardHeading>
      <Card>
        <Row label={t("user-menu.language")}>{language === "sv" ? t("language.sv") : t("language.en")}</Row>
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

/**
 * A row of a card: its label, and its value beside it, or under it below 768
 * px and in a card narrower than 28rem. The label's column grows with the
 * browser's font size, and the window does not, so with a large font the
 * window's width alone would leave the value no room.
 */
function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-baseline gap-x-4 gap-y-1 p-4 wrap-anywhere min-[768px]:@md:grid-cols-[12rem_minmax(0,1fr)]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** A value that the person has not given. */
function Missing() {
  const { t } = useMeTexts();
  return <span className="text-muted-foreground">{t("me.personal.missing")}</span>;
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
