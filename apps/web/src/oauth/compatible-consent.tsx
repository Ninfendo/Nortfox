// SPDX-License-Identifier: AGPL-3.0-only

// The consent page for a client of the compatible API, once the page has
// signed the person in and read the request (issue #14, the authorization
// step, item 2; docs/design/screens/login.md, section 6). consent-page.tsx
// shows it for a request of that kind. It copies the established page: its
// words, their order, and the company list before them.
//
// Every consent starts with the list, also in a session with a current
// company and for a person with one company alone: the picker without the
// frame (companies/picker.tsx), with no menu on its rows and no way to
// Hantera NortFox ID. A pick only carries the company to the step
// Aktivering. It calls no selectCompany, so the session keeps its own
// company, and a choice of a company in another tab changes nothing but the
// list, which is then read anew. Who is signed in, with the way to log out,
// stands on the list.
//
// Aktivering shows the client's name, in italics and in a box of its own,
// so nothing in it reaches the page's words, with room at its right for the
// slant of its last letter, and the scopes in the order asked. The person takes them as they are, so none has a tick box. The
// page names no host, no company and no service account, as the established
// one. The buttons act only once the gate has opened (gate.ts), whose
// second counts from the step, so the second half of a double click on a
// company's row answers nothing. The approval sends the company picked.
//
// The answer's redirectTo is a secret shown once: the browser goes there at
// once through leaveFor, and the page keeps it nowhere. A failure shows
// above the buttons, and its "Försök igen" sends the same key. A company
// that is gone at the approval brings the list back with that said, since
// the request is still open. A person with no company gets the reason in
// the list's place, with "Avbryt" alone; when the company that is gone was
// their only one, that reason takes the place and the focus of the text
// that asks for another company.

import type { AuthorizationRequest, CompanySummary, Session } from "@nortfox/client";
import { message } from "@nortfox/i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { failureOf, keyedWrite, type KeyedWrite } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { leaveFor } from "../api/navigate.ts";
import { OfflineBar as Bar } from "../app/offline-bar.tsx";
import { useOnline } from "../app/online.ts";
import { OutsidePage } from "../app/outside.tsx";
import { useTexts } from "../app/texts.tsx";
import { CompanyPicker } from "../companies/picker.tsx";
import type { FormMessage } from "../login/login-form.tsx";
import { Isolated, VALUE } from "../me/shared/isolated.tsx";
import { OfflineBar, PageMessage, PageRefusal, actionMessage } from "../shared/page-message.tsx";
import { SignedInAs } from "../shared/signed-in-as.tsx";
import { useGate } from "./gate.ts";
import { BankIdOffer, ConsentButtons, Heading, RequestGone, SentBack, WORDS, isGone } from "./parts.tsx";
import { SCOPE_LABELS } from "./scope-labels.ts";

/** An answer that the person gives, with its write, whose key "Försök igen" sends again. */
interface Answer {
  readonly what: "approve" | "deny";
  readonly sending: KeyedWrite<{ readonly redirectTo: string }>;
}

/** An answer that failed, and what the page says of it. */
interface FailedAnswer extends Answer {
  readonly message: FormMessage;
}

export interface CompatibleConsentProps {
  readonly session: Session;
  readonly requestId: string;
  readonly request: AuthorizationRequest;
}

export function CompatibleConsent({ session, requestId, request }: CompatibleConsentProps) {
  const texts = useTexts();
  const client = useClient();
  const { online, recheck } = useOnline();
  const [picked, setPicked] = useState<CompanySummary | undefined>(undefined);
  const [companyGone, setCompanyGone] = useState(false);
  const [running, setRunning] = useState<Answer["what"] | undefined>(undefined);
  const [failure, setFailure] = useState<FailedAnswer | undefined>(undefined);
  const [outcome, setOutcome] = useState<"gone" | "bankid" | "sent-back" | undefined>(undefined);

  /** Sends an answer: `again` from "Försök igen", whose message and focus stay while it runs, and after a try that fails offline. */
  const send = async (answer: Answer, again: boolean) => {
    setRunning(answer.what);
    if (!again) {
      setFailure(undefined);
    }
    try {
      const { redirectTo } = await answer.sending.run();
      leaveFor(redirectTo);
      setOutcome("sent-back");
    } catch (error) {
      const failed = failureOf(error);
      const code = failed.kind === "refused" ? failed.problem.code : undefined;
      if (isGone(failed)) {
        setOutcome("gone");
      } else if (code === "bankid-session-not-allowed") {
        setOutcome("bankid");
      } else if (code === "company-not-available") {
        setFailure(undefined);
        setPicked(undefined);
        setCompanyGone(true);
      } else {
        if (failed.kind === "offline") {
          recheck();
        }
        const said = actionMessage(failed, answer.what === "approve" ? message("consent.not-approved") : message("consent.not-denied"));
        // A try that gives no message, one that failed offline, leaves the one that shows, whose "Försök igen" then sends this try's write again.
        setFailure((now) => (said !== undefined ? { ...answer, message: said } : now && { ...answer, message: now.message }));
      }
    } finally {
      setRunning(undefined);
    }
  };
  const approve = (companyId: string) => {
    void send({ what: "approve", sending: keyedWrite((options) => client.approveAuthorizationRequest({ requestId, companyId, scopes: [...request.scopes] }, options)) }, false);
  };
  const answers = {
    running,
    failure,
    online,
    onRetry: (failed: Answer) => void send(failed, true),
    onDeny: () => void send({ what: "deny", sending: keyedWrite((options) => client.denyAuthorizationRequest({ requestId }, options)) }, false),
  };

  if (outcome === "gone") {
    return <RequestGone kind="compatible" takesFocus />;
  }
  if (outcome === "sent-back") {
    return <SentBack kind="compatible" text={message("consent.leaving-program")} />;
  }
  if (picked === undefined) {
    return (
      <CompanyStep
        // The lists stand in the session's cache, which goes with its company: the step then starts anew and reads them.
        key={session.company?.id ?? ""}
        session={session}
        companyGone={companyGone}
        onPick={(company) => {
          setPicked(company);
          setCompanyGone(false);
          setFailure(undefined);
        }}
        none={
          <>
            <NoCompany takesFocus={companyGone} />
            <Answers {...answers} />
          </>
        }
      />
    );
  }
  return (
    <OutsidePage consent>
      <OfflineBar online={online} />
      <Heading text={WORDS.compatible.title} />
      <p>
        <Isolated text={texts.t("consent.activation-intro", { client: VALUE })}>
          <i className="pr-1">{request.clientName}</i>
        </Isolated>
      </p>
      <ul className="flex flex-col gap-1">
        {request.scopes.map((scope) => (
          <li key={scope}>{texts.text(SCOPE_LABELS[scope])}</li>
        ))}
      </ul>
      {outcome === "bankid" ? (
        <BankIdOffer takesFocus online={online} onOffline={recheck} />
      ) : (
        <Answers
          {...answers}
          onApprove={() => {
            approve(picked.id);
          }}
        />
      )}
    </OutsidePage>
  );
}

/** The company list, the picker without the frame, before every consent. */
function CompanyStep({
  session,
  companyGone,
  onPick,
  none,
}: {
  readonly session: Session;
  /** Whether the company picked before was gone at the approval: the step says so, and focus moves there. */
  readonly companyGone: boolean;
  readonly onPick: (company: CompanySummary) => void;
  /** What stands in the list's place for a person with no company, who can only deny. */
  readonly none: ReactNode;
}) {
  const { t } = useTexts();
  const { online, recheck } = useOnline();
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <OutsidePage wide>
      {!online && <Bar text={t("companies.offline")} />}
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
        {t("companies.title")}
      </h1>
      <SignedInAs user={session.user} online={online} onOffline={recheck} />
      <CompanyPicker
        heading={heading}
        above={companyGone && <PageRefusal text={message("consent.company-not-available")} />}
        autoFocus={!companyGone}
        onPick={({ choice }) => {
          onPick(choice.company);
        }}
        none={none}
      />
    </OutsidePage>
  );
}

/**
 * Why a person with no company cannot let the program in. The page's heading
 * has the focus as the page loads. When the company picked was gone, and the
 * list then has no other, the text takes the focus of the message that asked
 * for another one, unless the person has put it elsewhere meanwhile.
 */
function NoCompany({ takesFocus }: { readonly takesFocus: boolean }) {
  const { t } = useTexts();
  const own = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (takesFocus && document.activeElement === document.body) {
      own.current?.focus();
    }
  }, [takesFocus]);
  return (
    <p ref={own} tabIndex={-1} className="outline-none">
      {t("consent.no-company")}
    </p>
  );
}

/** What failed, and the buttons, behind a gate whose second counts from when they show (D42). data-gated marks what the gate guards. */
function Answers({
  running,
  failure,
  online,
  onRetry,
  onDeny,
  onApprove,
}: {
  readonly running: Answer["what"] | undefined;
  readonly failure: FailedAnswer | undefined;
  readonly online: boolean;
  readonly onRetry: (failed: Answer) => void;
  readonly onDeny: () => void;
  /** None when the person has no company: "Avbryt" alone. */
  readonly onApprove?: (() => void) | undefined;
}) {
  const { t } = useTexts();
  const gateOpen = useGate();
  /** One answer at a time, and none before the gate opens. */
  const guarded = (act: () => void) => () => {
    if (running === undefined && gateOpen()) {
      act();
    }
  };
  return (
    <div data-gated className="flex flex-col gap-4">
      {failure !== undefined && (
        <PageMessage
          message={failure.message}
          busy={running !== undefined}
          disabledReason={online ? undefined : t("outside.needs-connection")}
          onRetry={guarded(() => {
            onRetry(failure);
          })}
        />
      )}
      <ConsentButtons kind="compatible" running={running} online={online} onDeny={guarded(onDeny)} onApprove={onApprove === undefined ? undefined : guarded(onApprove)} />
    </div>
  );
}
