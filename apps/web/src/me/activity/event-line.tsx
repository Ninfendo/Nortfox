// SPDX-License-Identifier: AGPL-3.0-only

// The line of an event of Kontoaktivitet (docs/design/screens/profile.md,
// section 3; issue #148's table): what happened, and at its end the one
// thing that the event is about, after " - ", as on the established page.
// An event about nothing else, and one that lacks its thing, has the words
// alone. An MCP client's name, which the client gave itself, stands in
// quotes, so a client named "Webb" never reads as the page's own words.
// What a person, a client or a provider's account is named is isolated, in
// a box of its own, so no character in it reorders the text around it or
// paints over it (shared/isolated.tsx).

import type { AccountEvent, AccountEventDetails } from "@nortfox/client";
import type { AnyTextKey, Translator } from "@nortfox/i18n";
import type { ReactNode } from "react";
import { Isolated, OwnWords, Placed, VALUE, Written } from "../shared/isolated.tsx";
import { useMeTexts } from "../texts.ts";
import { APPLICATION_WORDS, TWO_STEP_WORDS, eventWords, wordOf } from "./event-words.ts";

interface Context {
  readonly texts: Translator<AnyTextKey>;
  /** The provider's name, or its id while no call has given its name. */
  readonly providerName: (id: string) => string;
}

/** The one thing that an event is about, or undefined when the event lacks it. */
type ThingOf = (details: AccountEventDetails, context: Context) => ReactNode;

const nothing: ThingOf = () => undefined;

/** A client's name, in quotes. */
const client: ThingOf = ({ clientName }, { texts }) =>
  clientName === undefined ? undefined : (
    <Isolated text={texts.t("me.activity.client-name", { name: VALUE })} inBox>
      {clientName}
    </Isolated>
  );

/** Where a sign-in was made, when it was not on the web: the server knows no name of a device. */
const application: ThingOf = (details, context) => {
  if (details.application === undefined || details.application === "web") {
    return undefined;
  }
  const name = client(details, context);
  return (
    <>
      <OwnWords>{wordOf(context.texts, APPLICATION_WORDS, details.application)}</OwnWords>
      {name !== undefined && " "}
      {name}
    </>
  );
};

/** The name of a key or of a company, which the event holds itself. */
const ownName: ThingOf = ({ name }) => (name === undefined ? undefined : <Written>{name}</Written>);

/** The provider's name with the account's label, as "Google, elin@example.com". */
const account: ThingOf = ({ provider, accountLabel }, { texts, providerName }) => {
  if (provider === undefined) {
    return undefined;
  }
  const name = providerName(provider);
  return accountLabel === undefined ? name : <Isolated text={texts.t("me.activity.account", { provider: name, label: VALUE })}>{accountLabel}</Isolated>;
};

/** The two-step choice, in Säkerhet's words. */
const twoStepChoice: ThingOf = ({ twoStep }, { texts }) => (twoStep === undefined ? undefined : wordOf(texts, TWO_STEP_WORDS, twoStep));

/** What each kind is about, by the issue's table. */
const THINGS = {
  "sign-in": application,
  "sign-in-locked": nothing,
  "verification-locked": nothing,
  "recovery-locked": nothing,
  logout: nothing,
  "password-changed": nothing,
  "password-reset": nothing,
  "email-changed": nothing,
  "mobile-changed": nothing,
  "personal-identity-number-added": nothing,
  "totp-changed": nothing,
  "two-step-changed": twoStepChoice,
  "recovery-code-made": nothing,
  "recovery-code-used": nothing,
  "api-token-created": ownName,
  "api-token-revoked": ownName,
  "consent-given": client,
  "consent-revoked": client,
  "mcp-token-revoked": client,
  "refresh-token-reused": client,
  "company-created": ownName,
  "company-left": ownName,
  "oidc-linked": account,
  "oidc-unlinked": account,
} as const satisfies Record<AccountEvent["kind"], ThingOf>;

/** What the event's kind is about; nothing for a kind that this page does not know. */
const thingOf = (kind: AccountEvent["kind"]): ThingOf => (Object.hasOwn(THINGS, kind) ? THINGS[kind] : nothing);

/** The id of the provider that the event's line names. */
export const providerOf = ({ kind, details }: AccountEvent): string | undefined => (thingOf(kind) === account ? details.provider : undefined);

export interface EventLineProps {
  readonly event: AccountEvent;
  /** The provider's name, or its id while no call has given its name. */
  readonly providerName: (id: string) => string;
}

export function EventLine({ event, providerName }: EventLineProps) {
  const texts = useMeTexts();
  const words = eventWords(texts, event);
  const thing = thingOf(event.kind)(event.details, { texts, providerName });
  return thing === undefined ? words : <Placed text={texts.t("me.activity.line", { event: words, thing: VALUE })}>{thing}</Placed>;
}
