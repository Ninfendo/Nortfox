// SPDX-License-Identifier: AGPL-3.0-only

// The details of an event of Kontoaktivitet (docs/design/screens/
// profile.md, section 3; issue #148's table): a list of terms and values,
// the facts that its kind shows, in order. A fact that the event lacks has
// no line, but for a sign-in's second step, which reads "Inget". An MCP
// client's name, which the client gave itself, stands quoted after
// "MCP-klient", never in the application's place, so a client named "Webb"
// does not read as the web app. What a person, a client or a provider named
// is isolated, in a box of its own, so no character in it reorders the text
// around it or paints over it (shared/isolated.tsx).

import type { AccountEvent, AccountEventDetails } from "@nortfox/client";
import { formatInstant, message, type AnyTextKey, type Message, type Translator } from "@nortfox/i18n";
import { Fragment, type ReactNode } from "react";
import { SCOPE_LABELS } from "../../oauth/scope-labels.ts";
import { Isolated, VALUE, Written } from "../shared/isolated.tsx";
import { useMeTexts } from "../texts.ts";
import { APPLICATION_WORDS, METHOD_WORDS, SECOND_STEP_WORDS, STEP_WORDS, TOKEN_WORDS, TWO_STEP_WORDS, wordOf } from "./event-words.ts";
import { isAhead } from "./when.ts";

/** What the details need beside the event: the names that other calls give, the time zone, and when the events were read. */
export interface EventContext {
  /** The provider's name, or its id while no call has given its name. */
  readonly providerName: (id: string) => string;
  /** The company's name, or undefined when no call gives it. */
  readonly companyName: (id: string) => string | undefined;
  readonly zone: string | undefined;
  readonly readAt: number;
}

/** A line of the details: its term, whether a colon follows the term, and its value. */
interface Line {
  readonly term: Message<AnyTextKey>;
  readonly sentence?: true;
  readonly value: ReactNode;
}

type FactOf = (details: AccountEventDetails, texts: Translator<AnyTextKey>, context: EventContext) => Line | undefined;

/** A line whose value came, or none. */
const line = (term: Message<AnyTextKey>, value: ReactNode): Line | undefined => (value === undefined ? undefined : { term, value });

/** A value that the event has, in words. */
const worded = (texts: Translator<AnyTextKey>, words: Parameters<typeof wordOf>[1], value: string | undefined): string | undefined => (value === undefined ? undefined : wordOf(texts, words, value));

/** A name that somebody else wrote, isolated. */
const named = (name: string | undefined): ReactNode => (name === undefined ? undefined : <Written>{name}</Written>);

/** The provider's name with the account's label, as "Google, elin@example.com". */
function accountOf({ provider, accountLabel }: AccountEventDetails, texts: Translator<AnyTextKey>, { providerName }: EventContext): ReactNode {
  if (provider === undefined) {
    return undefined;
  }
  const name = providerName(provider);
  return accountLabel === undefined ? name : <Isolated text={texts.t("me.activity.account", { provider: name, label: VALUE })}>{accountLabel}</Isolated>;
}

/** Each fact of the issue's table. */
const FACTS = {
  method: (details, texts, context) =>
    line(message("me.activity.term.method"), details.method === "oidc" ? (accountOf(details, texts, context) ?? wordOf(texts, METHOD_WORDS, details.method)) : worded(texts, METHOD_WORDS, details.method)),
  secondStep: ({ secondStep }, texts) => line(message("me.activity.term.second-step"), worded(texts, SECOND_STEP_WORDS, secondStep) ?? texts.t("me.activity.second-step.none")),
  application: ({ application, clientName }, texts) => {
    // refresh-token-reused names its client alone.
    const where = application ?? (clientName === undefined ? undefined : "mcp-client");
    const word = worded(texts, APPLICATION_WORDS, where);
    return line(
      message("me.activity.term.application"),
      clientName === undefined ? (
        word
      ) : (
        <>
          <span data-slot="own-words">{word}</span>{" "}
          <Isolated text={texts.t("me.activity.client-name", { name: VALUE })} inBox>
            {clientName}
          </Isolated>
        </>
      ),
    );
  },
  ipAddress: ({ ipAddress }) => line(message("me.activity.term.ip-address"), ipAddress),
  step: ({ step }, texts) => line(message("me.activity.term.step"), worded(texts, STEP_WORDS, step)),
  until: ({ until }, _texts, { zone, readAt }) =>
    until === undefined
      ? undefined
      : {
          term: isAhead(until, readAt) ? message("me.activity.term.lock-ends") : message("me.activity.term.lock-ended"),
          sentence: true,
          value: <time dateTime={until} className="font-num whitespace-nowrap tabular-nums">{formatInstant(until, zone)}</time>,
        },
  twoStep: ({ twoStep }, texts) => line(message("me.security.two-step"), worded(texts, TWO_STEP_WORDS, twoStep)),
  company: ({ companyId }, _texts, { companyName }) => line(message("me.activity.term.company"), named(companyId === undefined ? undefined : companyName(companyId))),
  ownCompany: ({ name }) => line(message("me.activity.term.company"), named(name)),
  name: ({ name }) => line(message("me.activity.term.name"), named(name)),
  scopes: ({ scopes }, texts) => line(message("me.activity.term.scopes"), scopes === undefined ? undefined : <Scopes scopes={scopes} texts={texts} />),
  token: ({ token }, texts) => line(message("me.activity.term.token"), worded(texts, TOKEN_WORDS, token)),
  account: (details, texts, context) => line(message("me.activity.term.account"), accountOf(details, texts, context)),
} as const satisfies Record<string, FactOf>;

/** The scopes' labels, joined by commas; a name that has no label shows as it is. */
function Scopes({ scopes, texts }: { readonly scopes: readonly string[]; readonly texts: Translator<AnyTextKey> }) {
  return scopes.map((scope, index) => (
    <Fragment key={scope}>
      {index > 0 && ", "}
      {Object.hasOwn(SCOPE_LABELS, scope) ? wordOf(texts, SCOPE_LABELS, scope) : <Written>{scope}</Written>}
    </Fragment>
  ));
}

/** The facts that each kind shows, in the issue's order. */
const SHOWN = {
  "sign-in": ["method", "secondStep", "application", "ipAddress"],
  "sign-in-locked": ["step", "until"],
  "verification-locked": ["until"],
  "recovery-locked": ["until"],
  logout: [],
  "password-changed": ["ipAddress"],
  "password-reset": ["ipAddress"],
  "email-changed": ["ipAddress"],
  "mobile-changed": ["ipAddress"],
  "personal-identity-number-added": ["ipAddress"],
  "totp-changed": ["ipAddress"],
  "two-step-changed": ["twoStep", "ipAddress"],
  "recovery-code-made": ["ipAddress"],
  "recovery-code-used": ["ipAddress"],
  "api-token-created": ["company", "name", "scopes"],
  "api-token-revoked": ["company", "name", "scopes"],
  "consent-given": ["company", "application", "scopes"],
  "consent-revoked": ["company", "application", "scopes"],
  "mcp-token-revoked": ["company", "application", "token", "ipAddress"],
  "refresh-token-reused": ["application", "ipAddress"],
  "company-created": ["ownCompany"],
  "company-left": ["ownCompany"],
  "oidc-linked": ["account", "ipAddress"],
  "oidc-unlinked": ["account", "ipAddress"],
} as const satisfies Record<AccountEvent["kind"], readonly (keyof typeof FACTS)[]>;

/** The event's facts, as terms and values; nothing for an event with none, and for a kind that this page does not know. */
export function EventDetails({ event, context }: { readonly event: AccountEvent; readonly context: EventContext }) {
  const texts = useMeTexts();
  const facts: readonly (keyof typeof FACTS)[] = Object.hasOwn(SHOWN, event.kind) ? SHOWN[event.kind] : [];
  const lines = facts.flatMap((fact) => {
    const shown = FACTS[fact](event.details, texts, context);
    return shown === undefined ? [] : [{ fact, ...shown }];
  });
  return lines.length === 0 ? null : (
    <dl className="flex flex-col gap-0.5">
      {lines.map(({ fact, term, sentence, value }) => (
        <div key={fact}>
          <dt className={sentence === true ? "inline text-muted-foreground" : "inline text-muted-foreground after:content-[':']"}>{texts.text(term)}</dt> <dd className="inline wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
