// SPDX-License-Identifier: AGPL-3.0-only

// The addresses of the operator's privacy notice and terms (issue 245). The
// operator, whoever runs the install, writes both texts and sets where they
// are: NORTFOX_PRIVACY_NOTICE_URL and NORTFOX_TERMS_URL, each optional and
// each alone. The server never opens an address, and does not know whether a
// page is there. getOperatorLinks gives them to anyone, and every
// invitation's mail ends with the privacy notice's (modules/users/
// invitations.ts).
//
// An address is whole, over https. A wrong one stops the start: the operator
// would otherwise believe that people get the notice. The text is checked
// before it is read as a URL, because the URL parser repairs a wrong text
// without a word: it reads https:/integritet and https:integritet as whole
// addresses, with the first word as the host. It drops a colon that has no
// port after it, so it reads https://https://example.org as an address on a
// host named https. It also drops a line break, a tab and a character that no
// one sees, or turns a backslash into a slash.
// What the server keeps is the URL's one form, which holds visible ASCII
// alone, so an address adds no line to a mail.

import { OPERATOR_LINK_MAX, getOperatorLinks, type OperatorLinks } from "@nortfox/contract";
import { handlePublic, ok } from "../../api/operation.ts";
import type { Environment } from "../../db/connect.ts";

/** The settings, each with the example that its message gives. */
const SETTINGS = {
  privacyNotice: { name: "NORTFOX_PRIVACY_NOTICE_URL", example: "https://example.org/privacy" },
  terms: { name: "NORTFOX_TERMS_URL", example: "https://example.org/terms" },
} as const;

/** The start of a whole address: the scheme, two slashes and a host's first character. */
const WHOLE = /^https:\/\/[^/\\]/i;

/** A colon after the host with no port after it. An address whose scheme stands twice has one: its host is the word https. */
const NO_PORT = /^https:\/\/[^/?#]*:(?:[/?#]|$)/i;

/** What the URL parser drops or rewrites without a word: a backslash, a space of any kind, a control character, and a character that no one sees. */
const REPAIRED = /[\\\s\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;

/** The address that a setting holds, or undefined while it is unset or empty. Throws on any other text, with a message that never repeats it: it may hold a password. */
function addressOf(env: Environment, { name, example }: { readonly name: string; readonly example: string }): string | undefined {
  const text = env[name];
  if (text === undefined || text === "") {
    return undefined;
  }
  const url = WHOLE.test(text) && !NO_PORT.test(text) && !REPAIRED.test(text) && URL.canParse(text) ? new URL(text) : undefined;
  // The first of these also refuses a text that gave no URL: its user name is undefined, not empty.
  if (url?.username !== "" || url.password !== "" || url.href.length > OPERATOR_LINK_MAX) {
    throw new Error(
      `${name} must be a whole address that starts with https://, such as ${example}, of at most ${String(OPERATOR_LINK_MAX)} characters, ` +
        "with no space, invisible character, backslash, user name or password in it. Leave it unset to show no link.",
    );
  }
  return url.href;
}

/** The addresses of the operator's privacy notice and terms, from the settings: each absent while its setting is unset or empty. */
export function operatorLinksOf(env: Environment): OperatorLinks {
  const privacyNotice = addressOf(env, SETTINGS.privacyNotice);
  const terms = addressOf(env, SETTINGS.terms);
  return { ...(privacyNotice === undefined ? {} : { privacyNotice }), ...(terms === undefined ? {} : { terms }) };
}

/** Serves getOperatorLinks: the addresses that the server read at its start. */
export const getOperatorLinksHandler = handlePublic(getOperatorLinks, (_input, { services }) => Promise.resolve(ok(services.operatorLinks)));
