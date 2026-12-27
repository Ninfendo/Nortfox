// SPDX-License-Identifier: AGPL-3.0-only

// GET /3/me (issue #14, The compatible endpoints; plan 2.19, D39): the
// established user read, over getMe, the operation of GET /v1/me, with its
// scope profile. It answers {"Me":{...}} with five keys in the established
// order. Id is the user number as text, Email the address that the person
// signs in with, SysAdmin true for a member with the owner's or the admin's
// level, and Locale the person's language at the call.
//
// A service account of the program is its own user: its own number, its
// client's name and "" for the e-mail. getMe gives it no membership, which a
// person's token always has, so its SysAdmin is false and its Locale null, as
// seen.
//
// It takes no query parameter of its own, and does with the shared names as
// the company read does (endpoints/company-information.ts; plan D43): the
// names were not tried on the established user read.

import { getMe, type User } from "@nortfox/contract";
import { compatibleRoute } from "../route.ts";

/** The established name of each language. */
const LOCALES: Readonly<Record<User["language"], string>> = { sv: "sv_SE", en: "en_GB" };

export const meRoute = compatibleRoute({
  method: "GET",
  path: "/3/me",
  operation: getMe,
  query: { names: ["limit", "page", "offset", "lastmodified"], others: "ignore" },
  input: () => ({ query: {}, body: undefined }),
  output: ({ user, membership }) => ({
    Me: {
      Id: String(user.number),
      Name: user.name,
      Email: user.email,
      SysAdmin: membership?.adminLevel !== undefined,
      Locale: membership === undefined ? null : LOCALES[user.language],
    },
  }),
});
