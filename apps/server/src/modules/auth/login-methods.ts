// SPDX-License-Identifier: AGPL-3.0-only

// getLoginMethods (issue #13, the login; plan D15): the sign-in methods the
// install has beside the password, which every install has. BankID shows
// only when the install has a BankID provider, which none has until slice
// 2f. Each OIDC provider of the providers file comes in the file's order
// with its id, its name and its kind, so the login page knows which brand's
// button to show; OidcProviders.list gives nothing more, so no issuer, client
// id, secret, key or tenant reaches the answer. It reads no data.

import { getLoginMethods } from "@nortfox/contract";
import { handlePublic, ok } from "../../api/operation.ts";

export const getLoginMethodsHandler = handlePublic(getLoginMethods, (_input, { services }) =>
  Promise.resolve(ok({ bankId: services.bankId !== undefined, oidcProviders: services.oidc.list() })),
);
