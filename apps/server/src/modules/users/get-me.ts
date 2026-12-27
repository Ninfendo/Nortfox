// SPDX-License-Identifier: AGPL-3.0-only

// getMe: the signed-in person and their own login data; and, when the
// request works in a company (company source current), that company, the
// person's membership there and the permissions the request holds there,
// in alphabetical order (issue 12, "Roles, admin levels, programs and
// permissions" 11). The membership is as it is now: its admin level, its
// roles at the server's time, its program grants and the programs it
// administers. A session's permissions are its snapshot of when it chose the
// company, less a right whose grant has ended since (auth/resolver.ts), so
// a change of the grants reaches them when the session chooses the company
// again. A token's are its person's in its company now (auth/api-token.ts).
//
// A browser session gets two things more (2g's needs 1 and 5): the new
// personal e-mail address that waits for its code, while one does, as
// updateMe answers it, and the accounts of OIDC providers linked to the
// NortFox ID, each with its provider's id, name and kind from the install's
// providers file (modules/auth/oidc.ts), its label and when it was made. A
// link of a provider that the file no longer names has its id as its name,
// and the kind oidc. Through a token, getMe gives the token's company, and
// no personnummer, no mobile number, no e-mail change and no links (issue
// 12, "Who acts" 4): a program gets only what it needs to know whom it acts
// for.
//
// A service account of a compatible client is nobody's person (issue 14,
// "The compatible endpoints"; plan 2.17, D39): getMe gives the account as the
// user, with its own number and its client's name as the name, its company and
// the permissions that its token's scopes give. It has no e-mail address, no
// language of its own, no two-step choice and no membership. Its token works
// on the compatible API alone.

import { getMe, type Me, type OidcLink } from "@nortfox/contract";
import { isToken } from "../../api/context.ts";
import { handlePerson, ok, type Answer, type ServiceAccountCall } from "../../api/operation.ts";
import type { Queryable } from "../../db/database.ts";
import type { OidcProviders } from "../auth/oidc.ts";
import { readCompany } from "../companies/get-company.ts";
import { readMembership } from "../memberships/membership.ts";
import { readMe, type MyIdentity } from "./identity.ts";
import { readProfile } from "./profile.ts";

/** The identity as a token's call gives it: without the personnummer and the mobile number. */
function forToken(identity: MyIdentity): MyIdentity {
  return { user: identity.user, twoStep: identity.twoStep };
}

/** The person's own OIDC links, by provider, each named as the providers file names its provider. */
async function readLinks(tx: Queryable, oidc: OidcProviders): Promise<OidcLink[]> {
  const found = await tx.query<{ provider: string; account_label: string; linked_at: Date }>(
    "SELECT provider, account_label, linked_at FROM access.oidc_links ORDER BY provider",
  );
  return found.rows.map((link) => {
    const info = oidc.info(link.provider);
    return {
      provider: link.provider,
      name: info?.name ?? link.provider,
      kind: info?.kind ?? "oidc",
      accountLabel: link.account_label,
      linkedAt: link.linked_at.toISOString(),
    };
  });
}

/** What getMe answers a service account. The name comes with the token: another company may have registered the client, whose row this company never reads. */
async function meOfServiceAccount({ context, tx }: ServiceAccountCall): Promise<Answer<Me>> {
  const { serviceAccountId, serviceAccountNumber, credential, company, language } = context;
  const user = { id: serviceAccountId, name: credential.clientName, email: "", number: serviceAccountNumber, language };
  return ok({ user, company: await readCompany(tx), permissions: [...company.permissions] });
}

export const getMeHandler = handlePerson(
  getMe,
  async ({ context, tx, company, now, services }) => {
    const at = now();
    const me = isToken(context.credential) ? forToken(await readMe(tx, context.personId)) : { ...(await readProfile(tx, context.personId, at)), oidcLinks: await readLinks(tx, services.oidc) };
    if (company.kind !== "current") {
      return ok({ ...me, permissions: [] });
    }
    const { access } = company;
    return ok({ ...me, company: await readCompany(tx), membership: await readMembership(tx, access.membershipId, at), permissions: [...access.permissions] });
  },
  { serviceAccount: meOfServiceAccount },
);
