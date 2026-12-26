// SPDX-License-Identifier: AGPL-3.0-only

// The parts that both kinds of consent page show (docs/design/screens/
// login.md, section 6): an AI client's (consent-page.tsx) and a client's of
// the compatible API (compatible-consent.tsx). They are the heading, the
// start-again text of a request that no longer works, the page once the
// browser goes back to the client, the two buttons, and a BankID session's
// refusal. The words that the two pages do not share stand in WORDS, by the
// request's kind.

import type { AuthorizationRequest } from "@nortfox/client";
import { message, type Message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { useEffect, useRef, useState } from "react";
import type { Failure } from "../api/call.ts";
import { LogoutFailure } from "../app/logout.tsx";
import { NotAllowed } from "../app/not-allowed.tsx";
import { useOnline } from "../app/online.ts";
import { OutsidePage } from "../app/outside.tsx";
import { useTexts } from "../app/texts.tsx";
import { useFocusAfterFailure, useOutsideLogout } from "../shared/outside-logout.tsx";
import { OfflineBar, PageRefusal } from "../shared/page-message.tsx";

/** The kind of a request: an AI client's, or a client's of the compatible API. */
export type RequestKind = AuthorizationRequest["kind"];

/** The heading and the two buttons of each kind's page. */
export const WORDS = {
  mcp: { title: message("consent.title"), deny: message("consent.deny"), approve: message("consent.approve") },
  compatible: { title: message("consent.activation-title"), deny: message("consent.cancel"), approve: message("consent.activate") },
} as const satisfies Record<RequestKind, { readonly title: Message; readonly deny: Message; readonly approve: Message }>;

/** Whether a failure says that the request no longer works: start again from the program. */
export function isGone(failure: Failure): boolean {
  return failure.kind === "refused" && (failure.problem.code === "authorization-request-invalid" || failure.problem.code === "answer-shown-once");
}

/** The heading of the page, which takes focus when the page shows, never the approving button (login.md, section 6), unless a refusal that an action brought takes it. */
export function Heading({ text, takesFocus = true }: { readonly text: Message; readonly takesFocus?: boolean }) {
  const texts = useTexts();
  const own = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takesFocus) {
      own.current?.focus();
    }
  }, [takesFocus]);
  return (
    <h1 ref={own} tabIndex={-1} className="text-2xl font-semibold outline-none">
      {texts.text(text)}
    </h1>
  );
}

export interface RequestGoneProps {
  readonly kind: RequestKind;
  /** Whether an action brought it, approve, deny or "Försök igen" of the read: then focus moves to the text; as the page loads, the heading has it. */
  readonly takesFocus?: boolean | undefined;
}

/** The start-again text, in the refusal's look: the request does not work, or the address holds none (login.md, sections 1 and 6). */
export function RequestGone({ kind, takesFocus = false }: RequestGoneProps) {
  const { online } = useOnline();
  return (
    <OutsidePage consent>
      <OfflineBar online={online} />
      <Heading text={WORDS[kind].title} takesFocus={!takesFocus} />
      <PageRefusal text={message("consent.request-invalid")} takesFocus={takesFocus} />
    </OutsidePage>
  );
}

/**
 * Approved or denied: the page says that the browser goes back to the
 * client, in the words of `text`. The line takes the place of the page and
 * of the button that had focus, so focus moves to it: it never falls to the
 * body, and a screen reader reads the line, though it is a status that is
 * new on the page. A browser may keep the page as it left it, and show it
 * again when the person comes back (its back-forward cache): the answer is
 * given by then and the request is used up, so the page shows the
 * start-again text, as a new page load would.
 */
export function SentBack({ kind, text }: { readonly kind: RequestKind; readonly text: Message }) {
  const texts = useTexts();
  const { online } = useOnline();
  const [restored, setRestored] = useState(false);
  const own = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    own.current?.focus();
  }, []);
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setRestored(true);
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);
  return restored ? (
    <RequestGone kind={kind} />
  ) : (
    <OutsidePage consent>
      <OfflineBar online={online} />
      <p ref={own} role="status" tabIndex={-1} className="outline-none">
        {texts.text(text)}
      </p>
    </OutsidePage>
  );
}

/** The denying button (outline) and the approving one (primary), side by side and right-aligned from 600 px, stacked under it (login.md, section 1). data-gated tells the gate which buttons it guards (gate.ts). */
export function ConsentButtons({
  kind,
  running,
  online,
  onDeny,
  onApprove,
}: {
  readonly kind: RequestKind;
  readonly running: "approve" | "deny" | undefined;
  readonly online: boolean;
  readonly onDeny: () => void;
  /** None when the person has no company: the denying button alone. */
  readonly onApprove?: (() => void) | undefined;
}) {
  const texts = useTexts();
  const reason = online ? undefined : texts.t("outside.needs-connection");
  return (
    <div data-gated className="flex flex-col gap-3 min-[600px]:flex-row min-[600px]:justify-end">
      <Button type="button" variant="outline" className="h-10" busy={running === "deny"} disabledReason={reason} onClick={onDeny}>
        {texts.text(WORDS[kind].deny)}
      </Button>
      {onApprove !== undefined && (
        <Button type="button" className="h-10" busy={running === "approve"} disabledReason={reason} onClick={onApprove}>
          {texts.text(WORDS[kind].approve)}
        </Button>
      )}
    </div>
  );
}

export interface BankIdOfferProps {
  /** Whether focus moves to the refusal as it shows: when approve's refusal brought it in place of the buttons, not when the page loads with it. */
  readonly takesFocus?: boolean | undefined;
  /** Whether the browser is online, as the page's bar reads it: offline, the logout needs a connection. */
  readonly online: boolean;
  /** The logout failed while the browser says it is offline: the page reads it again, and shows its bar. */
  readonly onOffline: () => void;
}

/**
 * "Logga in med lösenord": a session from a BankID login approves no
 * request, and a logout shows the page's form for the same request. A
 * failed logout shows above the refusal, and its "Försök igen" sends the
 * same key; offline, the logout needs a connection, and one that failed
 * offline shows the page's bar. When the failure goes and takes focus with
 * it, focus goes to the button (shared/outside-logout.tsx).
 */
export function BankIdOffer({ takesFocus = false, online, onOffline }: BankIdOfferProps) {
  const { t } = useTexts();
  const { logout, disabledReason } = useOutsideLogout(online, onOffline);
  const own = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useFocusAfterFailure(logout.failure !== undefined, button);
  useEffect(() => {
    if (takesFocus) {
      own.current?.focus();
    }
  }, [takesFocus]);
  return (
    <>
      <LogoutFailure logout={logout} disabledReason={disabledReason} />
      <NotAllowed ref={own} alert>
        <p>{t("consent.bankid-session")}</p>
        <Button ref={button} type="button" variant="outline" className="mt-2 h-10 self-start" busy={logout.busy} disabledReason={disabledReason} onClick={() => void logout.run()}>
          {t("consent.sign-in-with-password")}
        </Button>
      </NotAllowed>
    </>
  );
}
