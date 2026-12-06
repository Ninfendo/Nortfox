// SPDX-License-Identifier: AGPL-3.0-only

// The login page's sign-in buttons (docs/design/screens/login.md, sections 2
// and 3; plan 2.4, D15, D51). BankID only when the install has a BankID
// provider, then Google, Microsoft and Apple for a provider set up from
// NortFox's preset for it, then the install's own providers in the order of
// its providers file. A brand's button shows its logo when the install
// serves the brand's file, and is NortFox's own with the brand's title when
// it does not. An OIDC button sends the browser to the provider's start
// through goToServer. BankID's own screen comes with its provider in slice
// 2f, so until then its button starts nothing. While the browser is offline,
// each needs a connection.

import type { LoginMethods } from "@nortfox/client";
import type { Translator } from "@nortfox/i18n";
import { SignInButton, type Brand } from "@nortfox/ui";
import { goToServer } from "../api/navigate.ts";
import { texts as swedish } from "../texts.ts";

/** One button: its brand, if it has one, its title and what it does. */
interface SignIn {
  readonly key: string;
  readonly brand?: Brand;
  readonly label: string;
  readonly start: () => void;
}

/** The order of the brands' providers, before the install's own. */
const BRAND_ORDER = ["google", "microsoft", "apple"] as const;

/** The buttons of the methods, in their order. */
function signInsOf(methods: LoginMethods, { t }: Translator): SignIn[] {
  const titles = { google: t("login.with-google"), microsoft: t("login.with-microsoft"), apple: t("login.with-apple") };
  const providers = methods.oidcProviders.map((provider) => ({
    key: `oidc:${provider.id}`,
    order: provider.kind === "oidc" ? BRAND_ORDER.length : BRAND_ORDER.indexOf(provider.kind),
    ...(provider.kind === "oidc" ? { label: t("login.with-provider", { name: provider.name }) } : { brand: provider.kind, label: titles[provider.kind] }),
    start: () => {
      goToServer("startOidcLogin", { provider: provider.id });
    },
  }));
  const bankId: SignIn[] = methods.bankId ? [{ key: "bankid", brand: "bankid", label: t("login.with-bankid"), start: () => undefined }] : [];
  // A copy, sorted in place: Array.prototype.toSorted came only in Firefox 115, and the build's target takes Firefox 114.
  return [...bankId, ...[...providers].sort((a, b) => a.order - b.order)];
}

export interface SignInButtonsProps {
  readonly methods: LoginMethods;
  readonly online: boolean;
  /** The screen's texts: Swedish before sign-in (D8). */
  readonly texts?: Translator;
}

export function SignInButtons({ methods, online, texts = swedish }: SignInButtonsProps) {
  const reason = online ? undefined : texts.t("outside.needs-connection");
  return (
    <div className="flex flex-col gap-3">
      {signInsOf(methods, texts).map((signIn) => (
        <SignInButton
          key={signIn.key}
          brand={signIn.brand}
          logo={signIn.brand !== undefined && methods.logos.includes(signIn.brand)}
          label={signIn.label}
          disabledReason={reason}
          onClick={signIn.start}
        />
      ))}
    </div>
  );
}

/** Whether the methods give any button. */
export function hasSignInButtons(methods: LoginMethods): boolean {
  return methods.bankId || methods.oidcProviders.length > 0;
}
