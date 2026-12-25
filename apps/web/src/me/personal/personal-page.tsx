// SPDX-License-Identifier: AGPL-3.0-only

// Personuppgifter (docs/design/screens/profile.md, section 1): one card with
// the person's Personnummer, Namn, Personlig e-post and Mobilnummer, from
// getMe, and then Kontoinställningar with Språk. A personnummer is added
// once and never changed, so one that is set shows with the field-level
// lock of docs/design/rules.md, section 4, and its reason. The rows show
// the values only: the changes, with "Ändra", come next in slice 2g. getMe
// is read again when the tab comes back, since another tab may have changed
// the person's details (app/session.tsx).

import type { Me } from "@nortfox/client";
import { useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import type { ReactNode } from "react";
import { call } from "../../api/call.ts";
import { useClient } from "../../api/client.ts";
import { ME_QUERY_KEY, READ_AGAIN_WITH_SESSION } from "../../app/session.tsx";
import { ReadPlace } from "../shared/read-place.tsx";
import { useMeTexts } from "../texts.ts";

export function PersonalPage() {
  const { t } = useMeTexts();
  const client = useClient();
  const me = useQuery({ queryKey: ME_QUERY_KEY, queryFn: ({ signal }) => call((options) => client.getMe(options), { signal }), meta: READ_AGAIN_WITH_SESSION });
  return (
    <ReadPlace read={me} failedText={t("me.personal.failed")}>
      {(data) => <Details me={data} />}
    </ReadPlace>
  );
}

function Details({ me }: { readonly me: Me }) {
  const { t } = useMeTexts();
  const { user, personalIdentityNumber, mobile } = me;
  return (
    <>
      <Card>
        <Row label={t("me.personal.pin")}>{personalIdentityNumber === undefined ? <Missing /> : <Locked value={personalIdentityNumber} reason={t("me.personal.pin-locked")} />}</Row>
        <Row label={t("me.personal.name")}>{user.name}</Row>
        <Row label={t("me.personal.email")}>{user.email}</Row>
        <Row label={t("me.personal.mobile")}>{mobile ?? <Missing />}</Row>
      </Card>
      <h3 className="mt-2 text-base font-semibold">{t("me.personal.settings")}</h3>
      <Card>
        <Row label={t("user-menu.language")}>{user.language === "sv" ? t("language.sv") : t("language.en")}</Row>
      </Card>
    </>
  );
}

/** A card of rows. */
function Card({ children }: { readonly children: ReactNode }) {
  return <dl className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card text-card-foreground">{children}</dl>;
}

/** A row of a card: its label, and its value beside it, or under it below 768 px. */
function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[12rem_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1 p-4 max-[768px]:grid-cols-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="wrap-anywhere">{children}</dd>
    </div>
  );
}

/** A value that the person has not given. */
function Missing() {
  const { t } = useMeTexts();
  return <span className="text-muted-foreground">{t("me.personal.missing")}</span>;
}

/** A value that cannot be changed, and why (rules.md, section 4, Field level). */
function Locked({ value, reason }: { readonly value: string; readonly reason: string }) {
  return (
    <span className="flex flex-col items-start gap-1">
      <span className="inline-flex items-center gap-2 rounded-md bg-muted px-2 py-1 font-num tabular-nums">
        <Lock aria-hidden className="size-4 shrink-0" />
        <span>{value}</span>
      </span>
      <span className="text-sm text-muted-foreground">{reason}</span>
    </span>
  );
}
