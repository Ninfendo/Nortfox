// SPDX-License-Identifier: AGPL-3.0-only

// The login page's sign-in buttons (docs/design/screens/login.md, sections 2
// and 3; plan 2.4, D15, D51). BankID only when the install has a BankID
// provider, then Google, Microsoft and Apple for a provider set up from
// NortFox's preset for it, then the install's own providers in the order of
// its providers file. A brand's button shows its logo when the install
// serves the brand's file, and is NortFox's own with the brand's title when
// it does not. An OIDC button sends the browser to the provider's start
// through goToServer, and tells first that a sign-in leaves, for the logout
// of an idle end that still runs in another tab (app/idle.tsx). BankID's
// opens the BankID view in the login page's card (bankid/bankid-login.tsx),
// and has the focus again once that has closed. A button takes no Enter that
// repeats, since a key held down on the view's "Avbryt" goes on in BankID's
// button and would open the view again. While the browser is offline,
// each needs a connection. On the consent page each OIDC start carries the
// authorization request's id in startOidcLogin's query (plan D3), and BankID
// is left out, since a session from a BankID login approves no request (the
// owner's choice G). hasSignInButtons counts the same buttons.

import type { LoginMethods } from "@nortfox/client";
import type { Translator } from "@nortfox/i18n";
import { SignInButton, type Brand } from "@nortfox/ui";
import type { Ref } from "react";
import { signInLeaves } from "../api/call.ts";
import { goToServer } from "../api/navigate.ts";
import { useTexts } from "../app/texts.tsx";

/** One button: its brand, if it has one, its title and what it does. */
interface SignIn {
  readonly key: string;
  readonly brand?: Brand;
  readonly label: string;
  readonly start: (() => void) | undefined;
  readonly ref?: Ref<HTMLButtonElement> | undefined;
}

/** The order of the brands' providers, before the install's own. */
const BRAND_ORDER = ["google", "microsoft", "apple"] as const;

/** Which buttons a page offers beside the methods': BankID's or not, and the authorization request's id that each OIDC start carries. */
export interface SignInOptions {
  /** Whether BankID's button shows when the install has BankID: not on the consent page. */
  readonly withBankId?: boolean | undefined;
  /** What BankID's button does: it opens the BankID view. */
  readonly onBankId?: (() => void) | undefined;
  /** BankID's button, which takes the focus when the view has closed. */
  readonly bankIdRef?: Ref<HTMLButtonElement> | undefined;
  /** The id of the client's authorization request, on the consent page. */
  readonly requestId?: string | undefined;
}

/** The buttons of the methods, in their order. */
function signInsOf(methods: LoginMethods, { t }: Translator, { withBankId = true, onBankId, bankIdRef, requestId }: SignInOptions): SignIn[] {
  const titles = { google: t("login.with-google"), microsoft: t("login.with-microsoft"), apple: t("login.with-apple") };
  const providers = methods.oidcProviders.map((provider) => ({
    key: `oidc:${provider.id}`,
    order: provider.kind === "oidc" ? BRAND_ORDER.length : BRAND_ORDER.indexOf(provider.kind),
    ...(provider.kind === "oidc" ? { label: t("login.with-provider", { name: provider.name }) } : { brand: provider.kind, label: titles[provider.kind] }),
    start: () => {
      signInLeaves();
      goToServer("startOidcLogin", { provider: provider.id }, { authorizationRequestId: requestId });
    },
  }));
  const bankId: SignIn[] = methods.bankId && withBankId ? [{ key: "bankid", brand: "bankid", label: t("login.with-bankid"), start: onBankId, ref: bankIdRef }] : [];
  // A copy, sorted in place. It is kept from before #169, when the build's target lacked Array.prototype.toSorted.
  return [...bankId, ...[...providers].sort((a, b) => a.order - b.order)];
}

export interface SignInButtonsProps extends SignInOptions {
  readonly methods: LoginMethods;
  readonly online: boolean;
}

export function SignInButtons({ methods, online, ...options }: SignInButtonsProps) {
  const texts = useTexts();
  const reason = online ? undefined : texts.t("outside.needs-connection");
  return (
    <div className="flex flex-col gap-3">
      {signInsOf(methods, texts, options).map((signIn) => (
        <SignInButton
          key={signIn.key}
          ref={signIn.ref}
          brand={signIn.brand}
          logo={signIn.brand !== undefined && methods.logos.includes(signIn.brand)}
          label={signIn.label}
          disabledReason={reason}
          onClick={signIn.start}
          onKeyDown={(event) => {
            if (event.repeat && event.key === "Enter") {
              event.preventDefault();
            }
          }}
        />
      ))}
    </div>
  );
}

/** Whether the methods give any button, with the same options as SignInButtons: BankID alone gives none where it is left out. */
export function hasSignInButtons(methods: LoginMethods, { withBankId = true }: Pick<SignInOptions, "withBankId"> = {}): boolean {
  return (methods.bankId && withBankId) || methods.oidcProviders.length > 0;
}
