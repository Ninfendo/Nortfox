// SPDX-License-Identifier: AGPL-3.0-only

// Kontoaktivitet (docs/design/screens/profile.md, section 3; issue #148):
// the person's own 100 latest events, in every company, newest first, as
// listMyActivity gives them, with no paging and no sorting. A table with the
// time, the event and its details; under 768 px the cells of an event stand
// on top of each other, each with its column's header as a label, which a
// screen reader skips, since the cell keeps its header there. The list is
// read again at each visit. It shows as soon as it has come: the names of
// the providers and the companies that its events name by their ids come
// after it, from calls that are made only when an event needs them, and
// their failure leaves the id of a provider, and no line for a company.

import type { AccountEvent } from "@nortfox/client";
import { formatInstant } from "@nortfox/i18n";
import { Badge, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@nortfox/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, type ReactNode } from "react";
import { call } from "../../api/call.ts";
import { useClient } from "../../api/client.ts";
import { ME_QUERY_KEY, READ_AGAIN_WITH_SESSION } from "../../app/session.tsx";
import { useCompanyNames } from "../shared/company-names.ts";
import { ReadPlace } from "../shared/read-place.tsx";
import { useMeTexts } from "../texts.ts";
import { EventDetails, type EventContext } from "./event-details.tsx";
import { KIND_WORDS, OUTCOME_WORDS, wordOf } from "./event-words.ts";
import { browserZone } from "./when.ts";

export function ActivityPage() {
  const { t } = useMeTexts();
  const client = useClient();
  // A key of its own, not one under ["me"], which the session empties when another tab's news comes (app/session.tsx).
  const activity = useQuery({ queryKey: ["account-activity"], queryFn: ({ signal }) => call((options) => client.listMyActivity(options), { signal }) });
  return (
    <>
      <p>{t("me.activity.intro")}</p>
      <ReadPlace read={activity} failedText={t("me.activity.failed")}>
        {({ events }) => (events.length === 0 ? <p>{t("me.activity.none")}</p> : <EventTable events={events} readAt={activity.dataUpdatedAt} />)}
      </ReadPlace>
    </>
  );
}

/** The ids that events give, each once, in an order of their own, so the same ids are the same read. */
function idsOf(events: readonly AccountEvent[], idOf: (event: AccountEvent) => string | undefined): readonly string[] {
  return [...new Set(events.map(idOf).filter((id) => id !== undefined))].toSorted();
}

/** The company that an event names by its id alone: one made or left gives its name itself. */
const companyOf = ({ kind, details }: AccountEvent) => (kind === "company-created" || kind === "company-left" ? undefined : details.companyId);

/** The providers' names, from the login methods, else from the person's linked accounts, else none. */
function useProviderNames(ids: readonly string[]): (id: string) => string {
  const client = useClient();
  const methods = useQuery({ queryKey: ["login-methods"], queryFn: ({ signal }) => call((options) => client.getLoginMethods(options), { signal }), enabled: ids.length > 0 });
  const offered = new Map(methods.data?.oidcProviders.map(({ id, name }) => [id, name]));
  const me = useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: ({ signal }) => call((options) => client.getMe(options), { signal }),
    meta: READ_AGAIN_WITH_SESSION,
    enabled: (methods.isSuccess || methods.isError) && ids.some((id) => !offered.has(id)),
  });
  const linked = new Map(me.data?.oidcLinks?.map(({ provider, name }) => [provider, name]));
  return (id) => offered.get(id) ?? linked.get(id) ?? id;
}

function EventTable({ events, readAt }: { readonly events: readonly AccountEvent[]; readonly readAt: number }) {
  const texts = useMeTexts();
  const { t } = texts;
  const providerName = useProviderNames(useMemo(() => idsOf(events, ({ details }) => details.provider), [events]));
  const companies = useCompanyNames(useMemo(() => idsOf(events, companyOf), [events]));
  const context: EventContext = { providerName, companyName: (id) => companies?.get(id), zone: browserZone(), readAt };
  return (
    <Table>
      <TableHeader className="max-[768px]:sr-only">
        <TableRow>
          <TableHead>{t("me.activity.time")}</TableHead>
          <TableHead>{t("me.activity.event")}</TableHead>
          <TableHead>{t("me.activity.details")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody className="max-[768px]:block">
        {events.map((event, index) => (
          <TableRow key={`${event.at}/${String(index)}`} className="max-[768px]:block max-[768px]:py-2">
            <Cell label={t("me.activity.time")} className="font-num tabular-nums min-[768px]:whitespace-nowrap">
              <time dateTime={event.at}>{formatInstant(event.at, context.zone)}</time>
            </Cell>
            <Cell label={t("me.activity.event")}>
              <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>{wordOf(texts, KIND_WORDS, event.kind)}</span>
                {event.details.outcome !== undefined && (
                  <Badge variant="secondary" className={event.details.outcome === "succeeded" ? "bg-ok-tint text-ok-ink" : "bg-destructive-tint text-destructive-ink"}>
                    {wordOf(texts, OUTCOME_WORDS, event.details.outcome)}
                  </Badge>
                )}
              </span>
            </Cell>
            <Cell label={t("me.activity.details")}>
              <EventDetails event={event} context={context} />
            </Cell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** A cell, with its column's header as a label where the cells of a row stand on top of each other. */
function Cell({ label, className = "", children }: { readonly label: string; readonly className?: string; readonly children: ReactNode }) {
  return (
    <TableCell className={`align-top whitespace-normal max-[768px]:grid max-[768px]:grid-cols-[5.5rem_minmax(0,1fr)] max-[768px]:gap-x-3 max-[768px]:py-1 ${className}`}>
      <span data-slot="cell-label" aria-hidden className="hidden text-muted-foreground max-[768px]:block">
        {label}
      </span>
      {children}
    </TableCell>
  );
}
