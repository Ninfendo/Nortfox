// SPDX-License-Identifier: AGPL-3.0-only

// A person's Språk, which the resolver reads with the identity in the
// credential's lookup, once it acts as the person: the identities' policy
// lets a person read their own row alone. It is the language of the
// request's texts, such as a problem's detail (plan D8). The lookup
// functions that find a session or a token give no language, so the resolver
// reads it with one query of the identity's primary key.

import { isLanguage, type Language } from "@nortfox/i18n";
import type { Queryable } from "../db/database.ts";

/** The language of `personId`, read as that person. A person whose row the lookup cannot read, or whose language is no language, is a fault of the server. */
export async function personLanguage(tx: Pick<Queryable, "query">, personId: string): Promise<Language> {
  const found = await tx.query<{ readonly language: string }>("SELECT language FROM access.identities WHERE id = $1", [personId]);
  const language = found.rows[0]?.language;
  if (language === undefined || !isLanguage(language)) {
    throw new Error("The lookup acts as a person whose language it cannot read.");
  }
  return language;
}
