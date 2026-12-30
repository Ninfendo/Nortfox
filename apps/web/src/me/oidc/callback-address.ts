// SPDX-License-Identifier: AGPL-3.0-only

// What a provider's answer to a link brings in the link page's address
// (issue #148, The link page, items 2, 3 and 9): the code, the state that
// NortFox's server gave the link, and iss, which names the issuer, when the
// provider sends it. Anyone can make such an address. So it is read here
// alone, in the form that linkOidc takes (packages/contract), and anything
// else in it is nothing: an answer that says that the link failed, a value
// that is missing, stands there twice or has another form. What the provider
// adds of its own counts for nothing. The page shows no value of it, and says
// nothing of what was wrong with it.

/** What linkOidc takes of the provider's answer. */
export interface CallbackValues {
  readonly code: string;
  readonly state: string;
  readonly iss?: string;
}

/** The state of a link, as startOidcLink makes it. */
const STATE = /^nff_[A-Za-z0-9_-]{43}$/u;

/** The most characters of the other two. */
const CODE_MAX = 4096;
const ISS_MAX = 2048;

/** The values of a link in an address's query, or undefined when they can link nothing. */
export function readCallback(search: string): CallbackValues | undefined {
  const query = new URLSearchParams(search);
  const [code = "", ...codes] = query.getAll("code");
  const [state = "", ...states] = query.getAll("state");
  const [iss, ...issuers] = query.getAll("iss");
  const once = codes.length + states.length + issuers.length === 0;
  const formed = code !== "" && code.length <= CODE_MAX && STATE.test(state) && iss !== "" && (iss ?? "").length <= ISS_MAX;
  if (!once || !formed || query.has("error")) {
    return undefined;
  }
  return iss === undefined ? { code, state } : { code, state, iss };
}
