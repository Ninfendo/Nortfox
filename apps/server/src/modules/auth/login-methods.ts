// SPDX-License-Identifier: AGPL-3.0-only

// getLoginMethods (issue #13, the login; plan D15): the sign-in methods the
// install has beside the password, which every install has. BankID shows
// only when the install has a BankID provider, which it has once its three
// BankID settings set one up (bankid/settings.ts). Each OIDC provider of the
// providers file comes in the file's order with its id, its name and its
// kind, so the login page knows which brand's button to show; OidcProviders.list gives nothing more, so no issuer, client
// id, secret, key or tenant reaches the answer. Beside them come the brands
// whose logo file the install serves, which the server checked at start
// (brand-logos.ts), so the page asks for no file that is not there. It reads
// no data.

import { getLoginMethods } from "@nortfox/contract";
import { handlePublic, ok } from "../../api/operation.ts";

export const getLoginMethodsHandler = handlePublic(getLoginMethods, (_input, { services }) =>
  Promise.resolve(ok({ bankId: services.bankId !== undefined, oidcProviders: services.oidc.list(), logos: [...services.brandLogos] })),
);
