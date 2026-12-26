// SPDX-License-Identifier: AGPL-3.0-only

// The consent page for an MCP client, /oauth/authorize?request=<id> (issue
// #13, W1 and W2; plan 2.17, D3 and D42; docs/design/screens/login.md,
// section 6). The page reads the request's id from its address into
// memory each time it shows, so after a sign-in, a logout, and an OIDC
// sign-in that comes back to the page, it reads it again; the id goes to no
// storage, no history state and no log. An id of another form, and none,
// get the start-again text at once and go to no call. The page starts anew
// with another person's session, and stays as it is, with the choice made
// and the action that runs, when the session's company alone changes, such
// as by a choice in another tab (router.tsx). Only a request that came with
// no company, whose page then says that the person has none, is read again
// in place for the session's new company, and not while an answer runs or
// the message of one that failed shows.
//
// Signed out, the page signs the person in on its own form, the login
// page's, with every sign-in button but BankID's: a session from a BankID
// login approves no request (the owner's choice G). Each sign-in carries
// the id: the password in loginWithPassword's body, each OIDC start in
// startOidcLogin's query (D3). A refused OIDC sign-in comes back here with
// its code in error, and the form shows that code's text; the request still
// works. The text shows once in a page load: the router keeps in memory
// that it showed (refusalShown), so a logout on the page shows the form
// with none, and the address keeps its query.
//
// Signed in, the page reads the request with getAuthorizationRequest and
// shows who is signed in with the way to log out, the client's name, the
// host it sends the browser back to, the scopes it asks for, each with its
// label and all kept, and the person's companies, none chosen, even when
// there is one. The client's name stays in its own box, whatever marks it
// stacks on its letters, so it never covers the page's own words. A filter
// never hides the chosen company. Approve and Deny act only once the gate
// of D42 is open (gate.ts). Each takes a key, and "Försök igen" of their
// failure sends the same key, also only once the gate is open. It is busy
// while it runs and keeps its message and its focus, and a try that fails
// offline leaves both. An approve always sends the choice that the page
// shows: a change of the company or the scopes takes a failed approve's
// message away, and "Försök igen" after a change made while the approve ran
// sends the new choice, with a new key. A refused or missing choice shows at
// its place and takes focus: the refused company, the first company, or the
// first scope. When the person chose another company while the approve of
// the refused one ran, the page says that the program has no access, and
// marks no company. The answer's redirectTo is a secret shown once: the
// browser goes there at once through leaveFor, and the page keeps it
// nowhere. The line that says so takes the place of the page and of the
// button that had focus, so focus moves to it. When the browser shows the
// page again from its back-forward cache, the request is used up, so the
// page shows the start-again text. A
// request that no longer works, 422 authorization-request-invalid and 409
// answer-shown-once, gets that text in the refusal's look; focus moves to
// it when an action brought it, approve, deny or "Försök igen" of the read,
// and stays on the heading as the page loads. A session from a
// BankID login gets its refusal in the page's own words, before any click
// when the session says that it is one, with "Logga in med lösenord", which
// logs out and shows the page's form for the same request; the logout keeps
// the login cookie, so the password sign-in that follows still approves.
// When approve's refusal brings it, it takes the buttons' place and focus
// moves to it; a failed logout shows above it. A request that cannot be
// read offline shows the page's bar, and is read again once the browser is
// back. Offline, every logout of the page needs a connection, "Försök igen"
// of a failed one too, and one that failed offline shows the bar. The bar
// stands over the start-again text and the line of a page that leaves too.
// A failed approve's or deny's message stands right above the buttons,
// below the choice that it is about, and takes focus.
//
// For slice 2e's part 4a, which composes its compatible consent from these
// parts: the page's default export and its props (ConsentPageProps),
// isRequestId (request-id.ts), SignedInAs (shared/signed-in-as.tsx),
// SCOPE_LABELS (scope-labels.ts), useGate (gate.ts), and the parts below,
// ConsentClient, ScopeChoice with focusScopeChoice, CompanyChoice with
// focusCompanyChoice, ConsentButtons, BankIdOffer (BankIdOfferProps),
// RequestGone (RequestGoneProps), the start-again text, and SentBack, the
// page once the browser goes back to the client.

import type { AuthorizationRequest, CompanySummary, LoginMethods, Scope, Session } from "@nortfox/client";
import { message, type Message } from "@nortfox/i18n";
import { Button, Checkbox, FieldError, FieldLabel, Input, RadioGroup, RadioGroupItem } from "@nortfox/ui";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useSearchParams } from "react-router";
import { call, failureOf, keyedWrite, type Failure, type KeyedWrite } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { leaveFor } from "../api/navigate.ts";
import { PageLoading } from "../app/loading.tsx";
import { LogoutFailure } from "../app/logout.tsx";
import { NotAllowed } from "../app/not-allowed.tsx";
import { useOnline } from "../app/online.ts";
import { OutsidePage } from "../app/outside.tsx";
import { useSession } from "../app/session.tsx";
import { useTexts } from "../app/texts.tsx";
import { LoginForm, type FormMessage } from "../login/login-form.tsx";
import { oidcRefusalText } from "../login/login-page.tsx";
import { SignInButtons, hasSignInButtons } from "../login/sign-in-buttons.tsx";
import { useFocusAfterFailure, useOutsideLogout } from "../shared/outside-logout.tsx";
import { OfflineBar, PageMessage, PageRefusal, actionMessage } from "../shared/page-message.tsx";
import { wordsOf, type Said } from "../shared/said.ts";
import { SignedInAs } from "../shared/signed-in-as.tsx";
import { useGate } from "./gate.ts";
import { isRequestId } from "./request-id.ts";
import { SCOPE_LABELS } from "./scope-labels.ts";

/** From this many companies on, so with more than eight, a filter stands above the list (login.md, section 6). */
export const FILTER_FROM = 9;

export interface ConsentPageProps {
  /** The browser's session, or none: signed out, the page signs the person in on its own form. */
  readonly session?: Session | undefined;
  /** Whether the form has shown the OIDC refusal of this address already, in this page load: then it shows none. */
  readonly refusalShown?: boolean | undefined;
  /** The form shows the OIDC refusal of its address: the router keeps that in memory (router.tsx). */
  readonly onRefusalShown?: (() => void) | undefined;
}

export default function ConsentPage({ session, refusalShown = false, onRefusalShown }: ConsentPageProps) {
  const [params] = useSearchParams();
  // Read once as the page shows, into memory: the address keeps them, so the page reads them again when it shows again.
  const [requestId] = useState(() => {
    const id = params.get("request");
    return isRequestId(id) ? id : undefined;
  });
  // The refusal of an OIDC return shows once: a logout on the page shows the form with none, though the address keeps its code.
  const [refusal] = useState(() => (refusalShown ? undefined : oidcRefusalText(params.get("error"))));
  const shows = session === undefined && requestId !== undefined && refusal !== undefined;
  useEffect(() => {
    if (shows) {
      onRefusalShown?.();
    }
  }, [shows, onRefusalShown]);
  if (requestId === undefined) {
    return <RequestGone />;
  }
  return session === undefined ? <SignInForRequest requestId={requestId} refusal={refusal} /> : <RequestOfSession session={session} requestId={requestId} />;
}

/** The heading of the page, which takes focus when the page shows, never "Godkänn" (login.md, section 6), unless a refusal that an action brought takes it. */
function Heading({ text, takesFocus = true }: { readonly text: string; readonly takesFocus?: boolean }) {
  const own = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takesFocus) {
      own.current?.focus();
    }
  }, [takesFocus]);
  return (
    <h1 ref={own} tabIndex={-1} className="text-2xl font-semibold outline-none">
      {text}
    </h1>
  );
}

export interface RequestGoneProps {
  /** Whether an action brought it, approve, deny or "Försök igen" of the read: then focus moves to the text; as the page loads, the heading has it. */
  readonly takesFocus?: boolean | undefined;
}

/** The start-again text, in the refusal's look: the request does not work, or the address holds none (login.md, sections 1 and 6). */
export function RequestGone({ takesFocus = false }: RequestGoneProps) {
  const { t } = useTexts();
  const { online } = useOnline();
  return (
    <OutsidePage consent>
      <OfflineBar online={online} />
      <Heading text={t("consent.title")} takesFocus={!takesFocus} />
      <PageRefusal text={message("consent.request-invalid")} takesFocus={takesFocus} />
    </OutsidePage>
  );
}

/**
 * Approved or denied: the page says that the browser goes back to the
 * client. The line takes the place of the page and of the button that had
 * focus, so focus moves to it: it never falls to the body, and a screen
 * reader reads the line, though it is a status that is new on the page. A
 * browser may keep the page as it left it, and show it again when
 * the person comes back (its back-forward cache): the answer is given by
 * then and the request is used up, so the page shows the start-again text,
 * as a new page load would.
 */
export function SentBack({ host }: { readonly host: string }) {
  const { t } = useTexts();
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
    <RequestGone />
  ) : (
    <OutsidePage consent>
      <OfflineBar online={online} />
      <p ref={own} role="status" tabIndex={-1} className="outline-none">
        {t("consent.leaving", { host })}
      </p>
    </OutsidePage>
  );
}

/** Signed out: the page's own login form, with every sign-in button but BankID's, each carrying the request's id (D3). */
function SignInForRequest({ requestId, refusal }: { readonly requestId: string; readonly refusal: Message | undefined }) {
  const { t } = useTexts();
  const client = useClient();
  const { signedIn } = useSession();
  const { online, recheck } = useOnline();
  const [methods, setMethods] = useState<LoginMethods | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    call((options) => client.getLoginMethods(options), { signal: controller.signal, counts: false }).then(setMethods, () => undefined);
    return () => {
      controller.abort();
    };
  }, [client]);
  return (
    <OutsidePage consent>
      <OfflineBar online={online} />
      <h1 className="text-2xl font-semibold">{t("consent.sign-in-title")}</h1>
      <p>{t("consent.sign-in-intro")}</p>
      {methods !== undefined && hasSignInButtons(methods, { withBankId: false }) && (
        <>
          <SignInButtons methods={methods} online={online} withBankId={false} requestId={requestId} />
          <p className="flex items-center gap-3 text-sm text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
            {t("login.or")}
          </p>
        </>
      )}
      <LoginForm refusal={refusal} online={online} onSignedIn={signedIn} onOffline={recheck} requestId={requestId} links />
    </OutsidePage>
  );
}

/** The request as the page reads it; once it shows, also the session's company as its read started. */
type Read =
  | { readonly status: "loading" }
  | { readonly status: "shown"; readonly request: AuthorizationRequest; readonly company: string | undefined }
  | { readonly status: "failed"; readonly failure: Failure }
  | { readonly status: "gone" };

/** Whether a failure says that the request no longer works: start again from the program. */
function isGone(failure: Failure): boolean {
  return failure.kind === "refused" && (failure.problem.code === "authorization-request-invalid" || failure.problem.code === "answer-shown-once");
}

/** Signed in: the request, or the BankID session's refusal before any click. */
function RequestOfSession({ session, requestId }: { readonly session: Session; readonly requestId: string }) {
  const { t } = useTexts();
  const client = useClient();
  const { online, recheck } = useOnline();
  const [read, setRead] = useState<Read>({ status: "loading" });
  const [tries, setTries] = useState(0);
  // Whether the read runs again by the person's "Försök igen": a request gone then takes focus to its text.
  const [retried, setRetried] = useState(false);
  const bankId = session.method === "bankid";
  const company = session.company?.id;
  const companyNow = useRef(company);
  useLayoutEffect(() => {
    companyNow.current = company;
  }, [company]);
  // One message for each failure, which takes focus once.
  const notRead = useMemo(() => (read.status === "failed" ? actionMessage(read.failure, message("consent.not-read")) : undefined), [read]);
  /** Reads the request; the page that shows stays until the answer comes. Gives the way to give the read up. */
  const start = useCallback(() => {
    const controller = new AbortController();
    const readFor = companyNow.current;
    call((options) => client.getAuthorizationRequest({ requestId }, options), { signal: controller.signal }).then(
      (request) => {
        setRead({ status: "shown", request, company: readFor });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          const failure = failureOf(error);
          if (failure.kind === "offline") {
            recheck();
          }
          setRead(isGone(failure) ? { status: "gone" } : { status: "failed", failure });
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [client, requestId, recheck]);
  useEffect(() => (bankId ? undefined : start()), [start, tries, bankId]);
  // A read that failed offline runs again once the browser is back: the bar goes by itself (rules.md, section 5).
  if (online && read.status === "failed" && read.failure.kind === "offline") {
    setRead({ status: "loading" });
    setTries(tries + 1);
    setRetried(false);
  }
  if (bankId) {
    return (
      <OutsidePage consent>
        <OfflineBar online={online} />
        <Heading text={t("consent.title")} />
        <SignedInAs user={session.user} online={online} onOffline={recheck} failureElsewhere />
        <BankIdOffer online={online} onOffline={recheck} />
      </OutsidePage>
    );
  }
  switch (read.status) {
    case "loading":
      return <PageLoading />;
    case "gone":
      return <RequestGone takesFocus={retried} />;
    case "failed":
      return (
        <OutsidePage consent>
          <OfflineBar online={online} />
          <Heading text={t("consent.title")} />
          <SignedInAs user={session.user} online={online} onOffline={recheck} />
          {notRead !== undefined && (
            <PageMessage
              message={notRead}
              alone
              disabledReason={online ? undefined : t("outside.needs-connection")}
              onRetry={() => {
                setRead({ status: "loading" });
                setTries(tries + 1);
                setRetried(true);
              }}
            />
          )}
        </OutsidePage>
      );
    case "shown":
      return <Consent session={session} requestId={requestId} request={read.request} onReadAgain={read.company === company ? undefined : start} />;
  }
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

/**
 * The client: its name as it registered itself, the host it sends the
 * browser back to, in bold, and that its name is its own. The name's box
 * clips what it paints, so marks stacked on its letters never cover the
 * page's own words; bdi keeps its direction to itself, and it breaks onto
 * more lines rather than run out at the side.
 */
export function ConsentClient({ request }: { readonly request: Pick<AuthorizationRequest, "clientName" | "redirectHost"> }) {
  const { t } = useTexts();
  return (
    <div className="flex flex-col gap-1">
      <p className="overflow-hidden text-lg font-semibold break-words">
        <bdi>{request.clientName}</bdi>
      </p>
      <p>
        {t("consent.sends-back-to")} <strong className="break-all">{request.redirectHost}</strong>
      </p>
      <p className="text-sm text-muted-foreground">{t("consent.client-named-itself")}</p>
    </div>
  );
}

/** The scopes asked, each a checkbox with its label, and what is wrong with the choice. */
export function ScopeChoice({
  scopes,
  kept,
  onKeptChange,
  error,
  group,
}: {
  readonly scopes: readonly Scope[];
  readonly kept: readonly Scope[];
  readonly onKeptChange: (kept: readonly Scope[]) => void;
  readonly error: Said | undefined;
  /** The choice's element: when it is refused or no scope is kept, focus goes to its first scope (focusScopeChoice). */
  readonly group?: RefObject<HTMLFieldSetElement | null> | undefined;
}) {
  const texts = useTexts();
  const { t } = texts;
  const errorId = useId();
  return (
    <fieldset ref={group} className="flex flex-col gap-2" aria-describedby={error === undefined ? undefined : errorId}>
      <legend className="mb-2 font-medium">{t("consent.scopes")}</legend>
      {scopes.map((scope) => (
        <label key={scope} className="flex items-center gap-3">
          <Checkbox
            checked={kept.includes(scope)}
            onCheckedChange={(checked) => {
              onKeptChange(scopes.filter((one) => (one === scope ? checked : kept.includes(one))));
            }}
          />
          {texts.text(SCOPE_LABELS[scope])}
        </label>
      ))}
      <FieldError id={errorId}>{error === undefined ? undefined : wordsOf(error, texts)}</FieldError>
    </fieldset>
  );
}

/** Focus where the scopes are refused, or none is kept: the choice's first scope (rules.md, section 3). */
export function focusScopeChoice(choice: HTMLElement | null): void {
  choice?.querySelector<HTMLElement>("[role=checkbox]")?.focus();
}

/**
 * The person's companies, a radio list with none chosen; with more than
 * eight, a filter above a list that scrolls in its box. The filter never
 * hides the chosen company, so what "Godkänn" sends is always in view, and
 * checked. When no company matches, a status says so: it stands there from
 * the first, empty, so a screen reader reads its text when it comes. A
 * company's name shows whole, on more lines when it is long, so two that
 * begin alike are told apart.
 */
export function CompanyChoice({
  companies,
  chosen,
  onChoose,
  error,
  list,
}: {
  readonly companies: readonly CompanySummary[];
  readonly chosen: string | undefined;
  readonly onChoose: (companyId: string) => void;
  readonly error: Said | undefined;
  /** The choice's element: when a company is missing or refused, focus goes there (focusCompanyChoice). */
  readonly list: RefObject<HTMLDivElement | null>;
}) {
  const texts = useTexts();
  const { t } = texts;
  const legendId = useId();
  const filterId = useId();
  const errorId = useId();
  const [filter, setFilter] = useState("");
  // The name in any letter case, or the organisation number with or without its hyphen.
  const query = filter.trim().toLocaleLowerCase("sv");
  const number = query.replace(/-/gu, "");
  const matches = ({ name, organizationNumber }: CompanySummary) => name.toLocaleLowerCase("sv").includes(query) || (number !== "" && organizationNumber.replace(/-/gu, "").includes(number));
  const shown = companies.filter((company) => company.id === chosen || matches(company));
  return (
    <div ref={list} className="flex flex-col gap-2">
      <p id={legendId} className="font-medium">
        {t("consent.companies")}
      </p>
      {companies.length >= FILTER_FROM && (
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor={filterId}>{t("consent.filter")}</FieldLabel>
          <Input
            id={filterId}
            type="search"
            className="h-10"
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
            }}
          />
        </div>
      )}
      {companies.length >= FILTER_FROM && (
        <p role="status" className="text-muted-foreground empty:sr-only">
          {companies.some(matches) ? undefined : t("consent.no-filter-match")}
        </p>
      )}
      <RadioGroup
        aria-labelledby={legendId}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={error === undefined ? undefined : errorId}
        className="flex max-h-[264px] flex-col gap-1 overflow-y-auto"
        value={chosen ?? null}
        onValueChange={(value) => {
          onChoose(String(value));
        }}
      >
        {shown.map((company) => (
          <label key={company.id} className="flex min-h-10 shrink-0 items-center gap-3 rounded-md px-1">
            <RadioGroupItem value={company.id} />
            <span className="flex min-w-0 flex-col">
              <span>{company.name}</span>
              <span className="text-sm text-muted-foreground tabular-nums">{company.organizationNumber}</span>
            </span>
          </label>
        ))}
      </RadioGroup>
      <FieldError id={errorId}>{error === undefined ? undefined : wordsOf(error, texts)}</FieldError>
    </div>
  );
}

/** Focus where a company is refused, the chosen one, or missing, the first one, or the filter when it shows none (login.md, section 6). */
export function focusCompanyChoice(choice: HTMLElement | null): void {
  const find = (what: string) => choice?.querySelector<HTMLElement>(what);
  (find("[role=radio][aria-checked=true]") ?? find("[role=radio]") ?? find("input[type=search]"))?.focus();
}

/** "Avböj" (outline) and "Godkänn" (primary), side by side and right-aligned from 600 px, stacked under it (login.md, section 1). data-gated tells the gate which buttons it guards (gate.ts). */
export function ConsentButtons({
  running,
  online,
  onDeny,
  onApprove,
}: {
  readonly running: "approve" | "deny" | undefined;
  readonly online: boolean;
  readonly onDeny: () => void;
  /** None when the person has no company: "Avböj" alone. */
  readonly onApprove?: (() => void) | undefined;
}) {
  const { t } = useTexts();
  const reason = online ? undefined : t("outside.needs-connection");
  return (
    <div data-gated className="flex flex-col gap-3 min-[600px]:flex-row min-[600px]:justify-end">
      <Button type="button" variant="outline" className="h-10" busy={running === "deny"} disabledReason={reason} onClick={onDeny}>
        {t("consent.deny")}
      </Button>
      {onApprove !== undefined && (
        <Button type="button" className="h-10" busy={running === "approve"} disabledReason={reason} onClick={onApprove}>
          {t("consent.approve")}
        </Button>
      )}
    </div>
  );
}

/** What went wrong with the person's choice, at its place. */
interface ChoiceErrors {
  readonly scopes?: Said | undefined;
  readonly company?: Said | undefined;
}

/** What the person chose: the company, if any, and the scopes kept. */
interface Choice {
  readonly companyId: string | undefined;
  readonly scopes: readonly Scope[];
}

/** An action's write: an approve with the choice that it sends, or a deny, which carries none. */
interface Action {
  readonly choice: Choice | undefined;
  readonly sending: KeyedWrite<{ readonly redirectTo: string }>;
}

/** The last action's failure, with the write that "Försök igen" sends again. */
interface ActionFailure extends Action {
  readonly message: FormMessage;
}

/** The request read: who is signed in, the client, the scopes, the companies and the buttons. */
function Consent({
  session,
  requestId,
  request,
  onReadAgain,
}: {
  readonly session: Session;
  readonly requestId: string;
  readonly request: AuthorizationRequest;
  /** Reads the request again, and gives the way to give that read up; none while the session has the company that it was read for. */
  readonly onReadAgain: (() => () => void) | undefined;
}) {
  const { t } = useTexts();
  const client = useClient();
  const { online, recheck } = useOnline();
  const gateOpen = useGate();
  const scopeGroup = useRef<HTMLFieldSetElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [choice, setChoice] = useState<Choice>({ companyId: undefined, scopes: request.scopes });
  // The company that the page shows as chosen, for an answer that comes after the person chose another.
  const shownCompany = useRef(choice.companyId);
  useEffect(() => {
    shownCompany.current = choice.companyId;
  }, [choice.companyId]);
  const [errors, setErrors] = useState<ChoiceErrors>({});
  const [running, setRunning] = useState<"approve" | "deny" | undefined>(undefined);
  const [failure, setFailure] = useState<ActionFailure | undefined>(undefined);
  const [outcome, setOutcome] = useState<"gone" | "bankid" | "sent-back" | undefined>(undefined);
  const noCompany = request.companies.length === 0;
  // That the person has no company may be untrue once the session has another one. An answer uses the request up, so nothing is read
  // beside or after one; nor while a failed one's message shows, which a read that fails too would take away with its "Försök igen".
  const readAgain = noCompany && running === undefined && outcome === undefined && failure === undefined ? onReadAgain : undefined;
  useEffect(() => readAgain?.(), [readAgain]);

  /** Takes a changed choice: what was wrong with the part that changed goes, and so does a failed approve's message, whose "Försök igen" would send the old choice. */
  const choose = (changed: Partial<Choice>, part: keyof ChoiceErrors) => {
    setChoice((now) => ({ ...now, ...changed }));
    setErrors((now) => ({ ...now, [part]: undefined }));
    setFailure((now) => (now?.choice === undefined ? now : undefined));
  };

  /** Sends an action: `again` from "Försök igen", whose message and focus stay while it runs, and after a try that fails offline. */
  const send = async (action: Action, again: boolean) => {
    setRunning(action.choice === undefined ? "deny" : "approve");
    if (!again) {
      setFailure(undefined);
    }
    setErrors({});
    try {
      const { redirectTo } = await action.sending.run();
      // The answer is a secret shown once: the browser goes there at once, and the page keeps it nowhere.
      leaveFor(redirectTo);
      setOutcome("sent-back");
    } catch (error) {
      const failed = failureOf(error);
      const code = failed.kind === "refused" ? failed.problem.code : undefined;
      if (isGone(failed)) {
        setOutcome("gone");
      } else if (code === "bankid-session-not-allowed") {
        setOutcome("bankid");
      } else if (code === "company-not-available" && action.choice?.companyId === shownCompany.current) {
        setFailure(undefined);
        setErrors({ company: message("consent.company-not-available") });
        focusCompanyChoice(list.current);
      } else if (code === "company-not-available") {
        // The person chose another company while the approve ran: at the list, the refusal would speak of that one.
        setFailure({ ...action, message: { look: "refusal", text: message("consent.not-approved") } });
      } else if (code === "scope-not-requested") {
        setFailure(undefined);
        setErrors({ scopes: message("consent.scope-not-requested") });
        focusScopeChoice(scopeGroup.current);
      } else {
        if (failed.kind === "offline") {
          recheck();
        }
        const failedWith = actionMessage(failed, action.choice === undefined ? message("consent.not-denied") : message("consent.not-approved"));
        // A try that gives no message, one that failed offline, leaves the one that shows, whose "Försök igen" then sends this try's write again.
        setFailure((now) => (failedWith !== undefined ? { ...action, message: failedWith } : now && { ...action, message: now.message }));
      }
    } finally {
      setRunning(undefined);
    }
  };

  const approve = (again: boolean) => {
    if (running !== undefined || !gateOpen()) {
      return;
    }
    const { companyId, scopes } = choice;
    if (companyId === undefined || scopes.length === 0) {
      setErrors({
        company: companyId === undefined ? message("consent.choose-company") : undefined,
        scopes: scopes.length === 0 ? message("consent.keep-one-scope") : undefined,
      });
      setFailure(undefined);
      if (companyId === undefined) {
        focusCompanyChoice(list.current);
      } else {
        focusScopeChoice(scopeGroup.current);
      }
      return;
    }
    void send({ choice, sending: keyedWrite((options) => client.approveAuthorizationRequest({ requestId, companyId, scopes: [...scopes] }, options)) }, again);
  };

  const deny = () => {
    if (running !== undefined || !gateOpen()) {
      return;
    }
    void send({ choice: undefined, sending: keyedWrite((options) => client.denyAuthorizationRequest({ requestId }, options)) }, false);
  };

  if (outcome === "gone") {
    return <RequestGone takesFocus />;
  }
  if (outcome === "sent-back") {
    return <SentBack host={request.redirectHost} />;
  }
  return (
    <OutsidePage consent>
      <OfflineBar online={online} />
      <Heading text={t("consent.title")} />
      <SignedInAs user={session.user} online={online} onOffline={recheck} failureElsewhere={outcome === "bankid"} />
      <ConsentClient request={request} />
      {outcome === "bankid" ? (
        <BankIdOffer takesFocus online={online} onOffline={recheck} />
      ) : (
        <>
          {noCompany ? (
            <p>{t("consent.no-company")}</p>
          ) : (
            <>
              <ScopeChoice
                scopes={request.scopes}
                kept={choice.scopes}
                onKeptChange={(scopes) => {
                  choose({ scopes }, "scopes");
                }}
                error={errors.scopes}
                group={scopeGroup}
              />
              <CompanyChoice
                companies={request.companies}
                chosen={choice.companyId}
                onChoose={(companyId) => {
                  choose({ companyId }, "company");
                }}
                error={errors.company}
                list={list}
              />
            </>
          )}
          {failure !== undefined && (
            <div data-gated className="contents">
              <PageMessage
                message={failure.message}
                busy={running !== undefined}
                disabledReason={online ? undefined : t("outside.needs-connection")}
                onRetry={() => {
                  // The gate holds for a retry too: after the page was hidden or lost focus, a click meant for another site sends nothing (D42).
                  if (running !== undefined || !gateOpen()) {
                    return;
                  }
                  // The person changed the choice while the approve ran: the choice that the page shows goes, never the one that failed.
                  if (failure.choice !== undefined && failure.choice !== choice) {
                    approve(true);
                    return;
                  }
                  void send(failure, true);
                }}
              />
            </div>
          )}
          <ConsentButtons
            running={running}
            online={online}
            onDeny={deny}
            onApprove={
              noCompany
                ? undefined
                : () => {
                    approve(false);
                  }
            }
          />
        </>
      )}
    </OutsidePage>
  );
}
