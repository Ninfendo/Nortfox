// SPDX-License-Identifier: AGPL-3.0-only

// The link that opens the BankID app on this device (issue #153, section 2,
// item 6, and section 9; docs/design/screens/login.md, section 4). It shows
// for an order for this device alone, and only in that order's answer is the
// token that its address holds.
//
// The page presses it once by itself, as the start of an order answers: each
// such order comes from the person's own press, on "Logga in med BankID",
// "Öppna BankID på den här enheten" or "Försök igen". It does so only while
// the browser still holds that press, which it forgets after a few seconds
// (navigator.userActivation), and while the page is in sight: the person may
// have gone to the app by themselves before the start had its answer. Else a
// phone's or a tablet's browser gives the address to no app: it would leave
// this page, with the order, for BankID's own. So when the start was slow, or
// had to wait, the app opens at the person's press on the link, which stays
// for as long as the order waits.
//
// Its address has two forms: https://app.bankid.com on a phone or a tablet,
// where the system gives it to the app, and BankID's own scheme on a computer.
// The first is a page of BankID's, and learns this install's origin alone and
// never the path (referrerPolicy), as BankID asks. The link opens in this tab,
// as the app needs, and has no redirect, which BankID has deprecated: the
// server gave BankID the address to come back to.
//
// This is the only module that opens the BankID app, and beside
// shared/operator-link.tsx and me/security/code-file.tsx the only one that
// gives a link an address that is not written as it stands
// (eslint.config.js). The address stays in memory, as the link's.

import { useLayoutEffect, useRef } from "react";
import { ownPress } from "../shared/second-click.ts";
import { useBankIdTexts } from "./texts.ts";

/** The way out of the page to the BankID app: a press on the link, which goes through in the half second after a person's press too. */
export const opening: { by: (link: HTMLAnchorElement | null) => void } = {
  by: (link) => {
    ownPress(() => {
      link?.click();
    });
  },
};

export interface AppLinkProps {
  /** The order's autoStartToken. */
  readonly token: string;
  /** Whether this is a phone or a tablet, and no computer (device.ts). */
  readonly phone: boolean;
}

export function AppLink({ token, phone }: AppLinkProps) {
  const { t } = useBankIdTexts();
  const link = useRef<HTMLAnchorElement>(null);
  // The order that the app was opened for last: React's development mode runs the effect twice.
  const last = useRef<string | undefined>(undefined);
  // With the link on the screen, not after it: a browser opens the app only soon after the person's press. Once for the order, so a later press on something else of the page does not open it.
  useLayoutEffect(() => {
    if (last.current !== token) {
      last.current = token;
      if (navigator.userActivation.isActive && document.visibilityState === "visible") {
        opening.by(link.current);
      }
    }
  }, [token]);
  const query = `?autostarttoken=${encodeURIComponent(token)}`;
  return (
    <a
      ref={link}
      href={phone ? `https://app.bankid.com/${query}` : `bankid:///${query}`}
      referrerPolicy={phone ? "origin" : undefined}
      className="self-center rounded-sm py-1 text-link underline-offset-4 hover:underline"
    >
      {t("bankid-view.start-app")}
    </a>
  );
}
