// SPDX-License-Identifier: AGPL-3.0-only

// Whether an invitation's link works, by what a call with its token
// answered (docs/design/screens/login.md, section 7).

import type { Failure } from "../api/call.ts";

/**
 * Whether a failure says that the link does not work, whatever the cause:
 * invitation-link-invalid, or a token of another form, which the server
 * refuses as a field problem at /token, which no field of the page holds.
 */
export function isGone(failure: Failure): boolean {
  return failure.kind === "refused" && (failure.problem.code === "invitation-link-invalid" || (failure.problem.errors ?? []).some((problem) => problem.pointer === "/token"));
}
