// SPDX-License-Identifier: AGPL-3.0-only

// Kontoaktivitet (docs/design/screens/profile.md, section 3; issue #148):
// the person's own events, in every company, newest first, as
// listMyActivity gives them, with no paging and no sorting. The page asks
// for the short list (issue #247): the 100 latest without what a person does
// every day, such as a sign-in on a known device or a logout, so an event
// that matters is easy to find. The server leaves those out before it
// counts. As on the established page, a list with one card for each event:
// what happened, in bold, and its time under it. Nothing else that the
// server gives shows, such as an IP address. The list is read again at each
// visit. It shows as soon as it has come: the names of the providers that
// its events name by their ids come after it, from calls that are made only
// when an event shows one, and their failure leaves the id.

import type { AccountEvent } from "@nortfox/client";
import { formatInstant } from "@nortfox/i18n";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { call } from "../../api/call.ts";
import { useClient } from "../../api/client.ts";
import { ME_QUERY_KEY, READ_AGAIN_WITH_SESSION } from "../../app/session.tsx";
import { ReadPlace } from "../shared/read-place.tsx";
import { useMeTexts } from "../texts.ts";
import { EventLine, providerOf } from "./event-line.tsx";
import { browserZone } from "./when.ts";

export function ActivityPage() {
  const { t } = useMeTexts();
  const client = useClient();
  // A key of its own, not one under ["me"], which the session empties when another tab's news comes (app/session.tsx).
  const activity = useQuery({ queryKey: ["account-activity"], queryFn: ({ signal }) => call((options) => client.listMyActivity({ list: "short" }, options), { signal }) });
  return (
    <>
      <h3 className="text-base font-semibold">{t("me.activity.title")}</h3>
      <p>{t("me.activity.intro")}</p>
      <ReadPlace read={activity} failedText={t("me.activity.failed")}>
        {({ events }) => (events.length === 0 ? <p>{t("me.activity.none")}</p> : <EventList events={events} />)}
      </ReadPlace>
    </>
  );
}

/** The providers' names, from the login methods, else from the person's linked accounts, else none. */
function useProviderNames(ids: readonly string[]): (id: string) => string {
  const client = useClient();
  const methods = useQuery({ queryKey: ["login-methods"], queryFn: ({ signal }) => call((options) => client.getLoginMethods(options), { signal, counts: false }), enabled: ids.length > 0 });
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

function EventList({ events }: { readonly events: readonly AccountEvent[] }) {
  const providerName = useProviderNames(useMemo(() => events.map(providerOf).filter((id) => id !== undefined), [events]));
  const zone = browserZone();
  return (
    <ul className="flex flex-col gap-3">
      {events.map((event, index) => (
        <li key={`${event.at}/${String(index)}`} className="flex flex-col gap-1 rounded-lg border border-border bg-card p-4 text-card-foreground">
          <p className="font-semibold wrap-anywhere">
            <EventLine event={event} providerName={providerName} />
          </p>
          <time dateTime={event.at} className="font-num text-sm text-muted-foreground tabular-nums">
            {formatInstant(event.at, zone)}
          </time>
        </li>
      ))}
    </ul>
  );
}
