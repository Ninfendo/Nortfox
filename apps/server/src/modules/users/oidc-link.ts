// SPDX-License-Identifier: AGPL-3.0-only

// The person's OIDC links (issue 12, The login identity 2 and 9; plan 2.17
// and 2.18; I15, I22, I24, I25): startOidcLink, linkOidc and unlinkOidc.
// Each needs a browser session, as every operation of the person's login
// data does, acts on the signed-in person alone, and refuses a provider that
// the install does not set up with 422 oidc-not-configured, but unlinkOidc,
// which unlinks an account of a provider that the providers file no longer
// names too.
//
// - startOidcLink keeps a link request in access.oidc_requests for 10
//   minutes, with its state (nff_, kept as its hash), its nonce and its PKCE
//   verifier, sealed, bound to the person's identity and to the session that
//   started it, and answers the provider's address, whose redirect URI is the
//   web app's page /me/oidc/<provider>/callback (Apple's, which comes back
//   by form POST, is the server's /v1/me/oidc/apple/callback, which sends the
//   browser on to that page). The address is a secret answer, shown once.
//   The provider is asked in the check, before the call's transaction, so no
//   connection waits for it.
// - linkOidc takes the provider's code and state, and the password: a new way
//   to sign in needs the password (the owner's choice F of 2026-12-01). Its
//   check verifies the password first (verification.ts): without one the
//   call gets 400 missing-field at /verification, and a wrong one 422
//   verification-failed, counted; neither reads the link request or asks the
//   provider anything. Then it reads the link request, which it does not use:
//   the person's own, of this provider, started by this session, before its
//   end and not used. Any other, a login request among them, gets 422
//   oidc-link-failed (RFC 6749 10.12; RFC 9700 4.7). Then, still with no
//   transaction open, the code is exchanged at the provider and the ID token
//   checked (modules/auth/oidc.ts): a code the provider refuses gets
//   oidc-link-failed too. The call's transaction then links the account and
//   uses the request in one call (access.link_oidc), once it holds the
//   identity. A request that a call at the same time used gets
//   oidc-link-failed. A link of a provider that the person has an account of
//   linked already, the same account too, gets 422 oidc-provider-linked,
//   and an account that another identity has linked 422 oidc-account-taken,
//   from the unique keys: the request stays unused. Only the call that links
//   uses the request. The link keeps the account's label, from the ID token
//   or else from the provider's UserInfo (modules/auth/oidc.ts), and
//   Kontoaktivitet records oidc-linked with the provider, the label and the
//   address.
// - unlinkOidc takes a verification of either kind: the password, or, in a
//   session from a BankID login, a BankID order for this unlink, whose change
//   names the provider, so an order for one provider's unlink approves no
//   other's. It unlinks the person's account of the provider, and
//   Kontoaktivitet records oidc-unlinked with the provider, the label and
//   the address. A provider with no account linked gets 422
//   oidc-link-not-found.

import { linkOidc, startOidcLink, unlinkOidc, type OidcLinkStart } from "@nortfox/contract";
import { sessionOf } from "../../api/context.ts";
import { credentialEnded, handlePerson, ok, refused, type Answer, type RuleRefusal } from "../../api/operation.ts";
import { tokenHash } from "../../auth/tokens.ts";
import { commit } from "../../db/database.ts";
import { addAccountEvent, asPerson, changeDetails } from "../auth/account-events.ts";
import { OIDC_NOT_CONFIGURED, OIDC_REQUEST_MS, newRequestChecks, openForRequest, sealForRequest } from "../auth/oidc-login.ts";
import { redirectUriOf, type OidcAccount } from "../auth/oidc.ts";
import { checkPassword, checkVerification, passwordOf, useVerification, whileActive, type PasswordChecked, type Verified } from "./verification.ts";

/** The one answer of a link whose state, code or request does not work. */
const LINK_FAILED: RuleRefusal = {
  code: "oidc-link-failed",
  detail:
    "The link failed: the provider's answer fits no link that this session started for this provider within 10 minutes and has not used, or the provider refused its code. Start the link again.",
};

/** An unlink of a provider with no account linked. */
const LINK_NOT_FOUND: RuleRefusal = {
  code: "oidc-link-not-found",
  detail: "No account of this provider is linked to your NortFox ID.",
};

/** What startOidcLink's check made: the request's state, nonce and verifier, and the provider's address. */
interface LinkStart {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  readonly location: string;
}

export const startOidcLinkHandler = handlePerson<typeof startOidcLink, LinkStart>(
  startOidcLink,
  async ({ context, tx, now, services, checked }, { params }): Promise<Answer<OidcLinkStart>> => {
    const at = now();
    const { sessionId } = sessionOf(startOidcLink.operationId, context.credential);
    const stateHash = tokenHash(checked.state);
    const made = await tx.query<{ id: string | null }>("SELECT access.open_oidc_link($1, $2, $3, $4, $5, $6, $7) AS id", [
      stateHash,
      checked.nonce,
      sealForRequest(services.installKey, stateHash, "verifier", checked.codeVerifier),
      params.provider,
      sessionId,
      at,
      new Date(at.getTime() + OIDC_REQUEST_MS),
    ]);
    // A SELECT of one function call gives one row: the request's id, or NULL for an identity or a session that is live no more.
    if ((made.rows as [{ readonly id: string | null }])[0].id === null) {
      return credentialEnded();
    }
    return ok({ location: checked.location });
  },
  {
    check: async (call, { params }): Promise<Answer<LinkStart>> => {
      const { oidc, publicOrigin } = call.services;
      if (oidc.info(params.provider) === undefined) {
        return refused(OIDC_NOT_CONFIGURED);
      }
      const { state, nonce, codeVerifier, codeChallenge } = await newRequestChecks();
      const location = await oidc.authorizationUrl(params.provider, "link", { redirectUri: redirectUriOf(publicOrigin, params.provider, "link"), state, nonce, codeChallenge });
      return ok({ state, nonce, codeVerifier, location });
    },
  },
);

/** What linkOidc's check gave: the password it verified, and the provider's account. */
interface LinkChecked {
  readonly password: PasswordChecked;
  readonly account: OidcAccount;
}

export const linkOidcHandler = handlePerson<typeof linkOidc, LinkChecked>(
  linkOidc,
  whileActive(
    async ({ context, tx, now, request, checked }, { params, body }) => {
      const { sessionId } = sessionOf(linkOidc.operationId, context.credential);
      const { account } = checked;
      const linked = await tx.query<{ id: string | null }>("SELECT access.link_oidc($1, $2, $3, $4, $5, $6, $7) AS id", [
        tokenHash(body.state),
        params.provider,
        sessionId,
        account.tid,
        account.subject,
        account.accountLabel,
        now(),
      ]);
      // A SELECT of one function call gives one row: the link's id, or NULL for a request that a call at the same time used, or that ended since its check.
      if ((linked.rows as [{ readonly id: string | null }])[0].id === null) {
        return refused(LINK_FAILED);
      }
      await addAccountEvent(tx, context.personId, { kind: "oidc-linked", details: changeDetails(request, { provider: params.provider, accountLabel: account.accountLabel }) });
      return ok({});
    },
    (checked) => checked.password,
  ),
  {
    check: async (call, { params, body }): Promise<Answer<LinkChecked>> => {
      const { oidc, publicOrigin, installKey } = call.services;
      if (oidc.info(params.provider) === undefined) {
        return refused(OIDC_NOT_CONFIGURED);
      }
      const password = await checkPassword(call, body.verification.password, "/verification");
      if (!password.ok) {
        return password;
      }
      const { context } = call;
      const { sessionId } = sessionOf(linkOidc.operationId, context.credential);
      const stateHash = tokenHash(body.state);
      const at = call.now();
      // The link request, read and not used: only the call that links uses it.
      const linkRequest = await call.database.person("read", asPerson(context.personId, context.channel), async (tx) => {
        const found = await tx.query<{ nonce: string; code_verifier: Buffer }>("SELECT nonce, code_verifier FROM access.oidc_link_request($1, $2, $3, $4)", [
          stateHash,
          params.provider,
          sessionId,
          at,
        ]);
        return commit(found.rows[0]);
      });
      if (linkRequest === undefined) {
        return refused(LINK_FAILED);
      }
      const account = await oidc.exchange(
        params.provider,
        "link",
        redirectUriOf(publicOrigin, params.provider, "link"),
        { code: body.code, state: body.state, iss: body.iss },
        { state: body.state, nonce: linkRequest.nonce, codeVerifier: openForRequest(installKey, stateHash, "verifier", linkRequest.code_verifier) },
      );
      return account === undefined ? refused(LINK_FAILED) : ok({ password: password.output, account });
    },
  },
);

export const unlinkOidcHandler = handlePerson<typeof unlinkOidc, Verified>(
  unlinkOidc,
  whileActive(async ({ context, tx, now, request, checked }, { params }) => {
    const used = await useVerification(tx, checked, now());
    if (used !== undefined) {
      return used;
    }
    const unlinked = await tx.query<{ label: string | null }>("SELECT access.unlink_oidc($1) AS label", [params.provider]);
    // A SELECT of one function call gives one row: the link's label, or NULL when the provider has no account linked.
    const label = (unlinked.rows as [{ readonly label: string | null }])[0].label;
    if (label === null) {
      return refused(LINK_NOT_FOUND);
    }
    await addAccountEvent(tx, context.personId, { kind: "oidc-unlinked", details: changeDetails(request, { provider: params.provider, accountLabel: label }) });
    return ok({});
  }, passwordOf),
  {
    check: (call, { params, body }) => checkVerification(call, "unlinkOidc", { provider: params.provider }, body.verification),
  },
);
