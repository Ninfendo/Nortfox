// SPDX-License-Identifier: AGPL-3.0-only

// The names of companies that a page of Hantera NortFox ID knows by their
// ids alone (plan G15), such as those of Kontoaktivitet's token and consent
// events: from listCompanies, which gives the companies that the person has
// access to. It reads the list 500 companies at a time, the most that a page
// holds, until it has each name or the list ends, and nothing when no name
// is needed. A company that the person has left is not in the list, so it
// has no name here. While the names are read for another set of companies,
// and when that read fails, the names of the last read that succeeded stay
// (docs/design/rules.md, section 5).

import type { CompanyChoice } from "@nortfox/client";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { call } from "../../api/call.ts";
import { useClient } from "../../api/client.ts";

/** The most companies that listCompanies gives in a page. */
const PAGE = 500;

/** What the names are read from: a page of the person's companies, and where the next one starts. */
export interface CompanyPage {
  readonly items: readonly CompanyChoice[];
  readonly nextCursor?: string;
}

/** The name of each of the companies that the list holds, by the id. */
export async function readCompanyNames(ids: readonly string[], readPage: (cursor: string | undefined) => Promise<CompanyPage>): Promise<ReadonlyMap<string, string>> {
  const needed = new Set(ids);
  const names = new Map<string, string>();
  let cursor: string | undefined;
  let more = needed.size > 0;
  while (more) {
    const page = await readPage(cursor);
    for (const { company } of page.items) {
      if (needed.has(company.id)) {
        names.set(company.id, company.name);
      }
    }
    cursor = page.nextCursor;
    more = cursor !== undefined && names.size < needed.size;
  }
  return names;
}

/** The key of the names that the last read which succeeded gave, whatever companies it was for. */
const LAST_NAMES_KEY = ["companies", "last-names"] as const;

/** The names of the companies, once they have come: until then, those of the last read, if any. */
export function useCompanyNames(ids: readonly string[]): ReadonlyMap<string, string> | undefined {
  const client = useClient();
  const cache = useQueryClient();
  const { data: last } = useQuery<ReadonlyMap<string, string>>({ queryKey: LAST_NAMES_KEY, queryFn: skipToken });
  const { data } = useQuery({
    queryKey: ["companies", "names", ids],
    queryFn: async ({ signal }) => {
      const names = await readCompanyNames(ids, (cursor) =>
        call((options) => client.listCompanies(cursor === undefined ? { limit: PAGE } : { limit: PAGE, cursor }, options), { signal }),
      );
      cache.setQueryData(LAST_NAMES_KEY, names);
      return names;
    },
    enabled: ids.length > 0,
  });
  return data ?? last;
}
