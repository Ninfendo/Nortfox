// SPDX-License-Identifier: AGPL-3.0-only

// A secret that a page shows once as text: the key of an authenticator app,
// on the invitation page and in the card "Autentiseringsapp", and the
// recovery code (docs/design/rules.md, section 3). A browser that translates
// the page sends its texts to a translation service, also one that comes
// later. It leaves out an element that says translate="no", and one with the
// class notranslate, which is the older way to say it.

export function SecretText({ children }: { readonly children: string }) {
  return (
    <p translate="no" className="notranslate font-num tabular-nums tracking-wider">
      {children}
    </p>
  );
}
