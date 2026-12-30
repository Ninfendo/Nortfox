// SPDX-License-Identifier: AGPL-3.0-only

// The name of one of the person's companies, for a text that names it when
// the server has given its id alone, as the refusal of a deletion does
// (privacy/delete-dialog.tsx; plan 2.5, G15; issue #148). No operation reads
// one company by its id, so this reads the person's list, 500 companies at a
// time, until a page has it. Nothing is kept in the data cache: the list may
// have changed when it is needed next, and the server takes no cursor from
// before it started again.

import type { Operations } from "@nortfox/client";
import { call } from "../../api/call.ts";

/** The most companies that listCompanies gives in one page. */
const PAGE = 500;

/**
 * The name of the company with this id, or undefined when the person has no
 * such company, when a page cannot be read, and once `signal` says that
 * nobody waits for it. With no id, one page is read, for what the read
 * itself tells: whether the session is still there.
 */
export async function readCompanyName(client: Operations, companyId: string | undefined, signal: AbortSignal): Promise<string | undefined> {
  try {
    let cursor: string | undefined;
    do {
      signal.throwIfAborted();
      const after = cursor === undefined ? {} : { cursor };
      const { items, nextCursor } = await call((options) => client.listCompanies({ limit: PAGE, ...after }, options), { signal });
      const found = items.find(({ company }) => company.id === companyId);
      if (found !== undefined) {
        return found.company.name;
      }
      cursor = companyId === undefined ? undefined : nextCursor;
    } while (cursor !== undefined);
  } catch {
    // The text that asks for the name has words without it.
  }
  return undefined;
}
