// SPDX-License-Identifier: AGPL-3.0-only

// The login page, /login (docs/design/screens/login.md, section 3; plan
// 2.4): a page of its own, without the frame, in the default look and in
// Swedish (D8). It reads the methods with getLoginMethods. The password form
// shows at once; the sign-in buttons come when the answer does, before the
// form, with the divider "eller" between, and a failed answer leaves the form
// alone, with no error. A refused OIDC sign-in comes back here with its code
// alone in error, and the form shows that code's text, which names no
// provider (#132). So does a sign-in with the BankID app on this device that
// no tab waits for any more (bankid/nonce-return.tsx), which may come back to
// a page that is up already: another code gives another form, which shows its
// text and takes the focus to it. When another tab goes on with that sign-in,
// the page says so in the place of the buttons and the form, until the person
// asks for them (bankid/other-tab.tsx): the code of an earlier refusal leaves
// the address then, so the form shows a later one only. After the sign-in,
// the page reads the session, and the app shows the company picker's page.
// Under the form, "Glömt ditt lösenord?" opens the reset request and "Använd
// återställningskod" the recovery screen (login.md, section 3). "Logga in med
// BankID" puts the BankID view in the place of all of these
// (bankid/bankid-login.tsx; login.md, section 4), whose file loads ahead on a
// phone or a tablet: a browser opens the BankID app only soon after that
// press, so the press must not wait for a file. The view's "Avbryt" gives
// them back, with the focus on that button and no refusal: the page has shown
// the one of its address already, and a later one would take away what the
// person types. They stand where "Avbryt" stood, so the page takes no click
// for half a second then, which may be the second half of a double-click. The
// last line, in both steps and under that view, is the
// link to the operator's privacy notice, when one is set (issue #245;
// shared/privacy-notice.tsx). It stands here and not in the form, which the
// invitation page and the consent page show too. After a reset or a recovery,
// the notice that the router gives the page shows above the form.

import type { LoginMethods } from "@nortfox/client";
import { message, type Message } from "@nortfox/i18n";
import { CircleCheck } from "lucide-react";
import { startTransition, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { call } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { loadQuietly } from "../app/chunk-reload.tsx";
import { useGo } from "../app/go.tsx";
import { OfflineBar } from "../app/offline-bar.tsx";
import { useOnline } from "../app/online.ts";
import { OutsidePage } from "../app/outside.tsx";
import { useSession } from "../app/session.tsx";
import { useTexts } from "../app/texts.tsx";
import { BankIdLogin, bankIdFile } from "../bankid/bankid-login.tsx";
import { isPhoneOrTablet } from "../bankid/device.ts";
import { useReturnedSignIn, withoutRefusal } from "../bankid/nonce-return.tsx";
import { OtherTab } from "../bankid/other-tab.tsx";
import { PrivacyNotice } from "../shared/privacy-notice.tsx";
import { ignoreSecondClick } from "../shared/second-click.ts";
import { LoginForm } from "./login-form.tsx";
import { SignInButtons, hasSignInButtons } from "./sign-in-buttons.tsx";

/** The text of a refused OIDC sign-in's code (the contract's OIDC_LOGIN_REFUSALS), or none for any other value. */
export function oidcRefusalText(code: string | null): Message | undefined {
  switch (code) {
    case "oidc-not-configured":
      return message("oidc-login-refusal.oidc-not-configured");
    case "sign-in-failed":
      return message("oidc-login-refusal.sign-in-failed");
    case "oidc-account-not-linked":
      return message("oidc-login-refusal.oidc-account-not-linked");
    case null:
    default:
      return undefined;
  }
}

/** What the card holds: the sign-in buttons and the form, the BankID view in their place, or the first two again once it has closed. */
type Card = "form" | "bankid" | "form-again";

export interface LoginPageProps {
  /** A notice above the form, such as "Ditt lösenord är ändrat." after a reset (router.tsx). */
  readonly notice?: Message | undefined;
}

export function LoginPage({ notice }: LoginPageProps) {
  const texts = useTexts();
  const { t } = texts;
  const client = useClient();
  const { signedIn } = useSession();
  const { online, recheck } = useOnline();
  const { search } = useLocation();
  const refusedWith = new URLSearchParams(search).get("error");
  const go = useGo();
  const [methods, setMethods] = useState<LoginMethods | undefined>(undefined);
  const [card, setCard] = useState<Card>("form");
  // A sign-in that the BankID app came back with.
  const { goesOn, leave } = useReturnedSignIn();
  const bankIdButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    call((options) => client.getLoginMethods(options), { signal: controller.signal, counts: false }).then(setMethods, () => undefined);
    return () => {
      controller.abort();
    };
  }, [client]);

  // This tab's own BankID view stays, whichever tab goes on, and says itself how its order does. So what follows it is the form, also for a person who has gone back to a page before this one, and with it from the order.
  useEffect(() => {
    if (card === "bankid" && goesOn) {
      leave();
    }
  }, [card, goesOn, leave]);

  const loadsAhead = methods?.bankId === true && isPhoneOrTablet();
  useEffect(() => {
    if (loadsAhead) {
      void loadQuietly(() => bankIdFile.load());
    }
  }, [loadsAhead]);

  // With the buttons and the form on the screen, not after it: the next event may be the second half already.
  useLayoutEffect(() => {
    if (card === "form-again") {
      ignoreSecondClick();
    }
  }, [card]);

  useEffect(() => {
    if (card === "form-again") {
      bankIdButton.current?.focus();
    }
  }, [card]);

  return (
    <OutsidePage>
      {!online && <OfflineBar text={t("outside.offline")} />}
      {card === "bankid" ? (
        <BankIdLogin
          online={online}
          onOffline={recheck}
          onSignedIn={signedIn}
          onLeave={() => {
            setCard("form-again");
          }}
        />
      ) : goesOn ? (
        <OtherTab
          onHere={() => {
            // As one change, as the router's own moves are, so an old refusal does not show for a moment and take the focus.
            startTransition(() => {
              go(`/login${withoutRefusal(search)}`, { replace: true });
              leave();
              setCard("form");
            });
          }}
        />
      ) : (
        <>
          {notice !== undefined && (
            <p role="status" className="flex items-start gap-2 rounded-lg bg-ok-tint p-3 text-ok-ink">
              <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0">{texts.text(notice)}</span>
            </p>
          )}
          {methods !== undefined && hasSignInButtons(methods) && (
            <>
              <SignInButtons
                methods={methods}
                online={online}
                onBankId={() => {
                  setCard("bankid");
                }}
                bankIdRef={bankIdButton}
              />
              <p className="flex items-center gap-3 text-sm text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
                {t("login.or")}
              </p>
            </>
          )}
          <LoginForm
            key={card === "form" ? refusedWith : card}
            refusal={card === "form" ? oidcRefusalText(refusedWith) : undefined}
            takesFocus={card !== "form-again"}
            online={online}
            onSignedIn={signedIn}
            onOffline={recheck}
            links
          />
        </>
      )}
      <PrivacyNotice />
    </OutsidePage>
  );
}
