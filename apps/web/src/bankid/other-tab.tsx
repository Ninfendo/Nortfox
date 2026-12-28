// SPDX-License-Identifier: AGPL-3.0-only

// What the login page says in place of its buttons and its form when the
// sign-in with the BankID app on this device goes on in another tab
// (docs/design/screens/login.md, section 4): the app has come back to this
// tab, and the tab where the person began has taken the nonce
// (nonce-return.tsx). Most often that tab signs the person in a moment later,
// and this page goes on by itself. But it may need the person first, as at
// the password step of each first sign-in with BankID, or have a refusal to
// show, and it stands behind this one. So the line says where to go, and
// stays until the browser is signed in. For as long as it shows, this page
// reminds that tab each second, whose own waits the browser may hold back
// (nonce-tabs.ts). "Logga in med BankID" does not show here: until the server
// has taken the nonce, another order would cancel the one that goes on there,
// whose signature BankID has already. A tab that is at the password step keeps
// its step beside another order, for the rest of its 10 minutes. "Logga in här
// i stället" gives the login form, for when the other tab is gone or the person
// wants another way.
//
// It is in the web app's first file, as the login page is, and so are its
// words.

import { Button } from "@nortfox/ui";
import { useEffect, useRef } from "react";
import { useTexts } from "../app/texts.tsx";
import { ignoreSecondClick } from "../shared/second-click.ts";
import { remindOrders } from "./nonce-tabs.ts";

export function OtherTab({ onHere }: { /** "Logga in här i stället": the login page shows its buttons and its form. */ readonly onHere: () => void }) {
  const { t } = useTexts();
  const line = useRef<HTMLParagraphElement>(null);
  // The page's main message, as the status line is at the scan (bankid-view.tsx).
  useEffect(() => {
    line.current?.focus();
  }, []);
  useEffect(() => remindOrders("login"), []);
  return (
    <>
      <h1 className="text-2xl font-semibold">{t("login.with-bankid")}</h1>
      <p ref={line} tabIndex={-1} className="outline-none">
        {t("login.in-other-tab")}
      </p>
      <Button
        type="button"
        variant="outline"
        className="h-10 w-full"
        onClick={() => {
          // The buttons and the form come under the pointer. The form has the focus then, and takes no Enter that repeats.
          ignoreSecondClick();
          onHere();
        }}
      >
        {t("login.here-instead")}
      </Button>
    </>
  );
}
