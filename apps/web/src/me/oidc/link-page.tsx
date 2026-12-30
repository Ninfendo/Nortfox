// SPDX-License-Identifier: AGPL-3.0-only

// The link page, /me/oidc/<provider>/callback (docs/design/screens/
// profile.md, section 2; issue #148, The link page): where a provider sends
// the person back to after "Koppla", with what links the account. The page
// asks for the password, sends the two together, and goes back to Kopplade
// konton, which says what became of it (way-back.tsx). It stands outside the
// frame and outside the sections, as the login pages do, in the person's
// session, with a company or with none.
//
// Anyone can make a link to this page. So it shows no value of its address,
// names a provider only by the name that the install gives it, says who is
// signed in before anything else, and links nothing before the person has
// typed the password. An address that can link nothing (callback-address.ts),
// or a provider that the install does not list, gets one text, with no field
// and no call. With no name to say, the heading is that of the card, and so
// is the title.
//
// The code, the state and iss are values of one use. The page takes them from
// its address before it makes any call: the address is clean, in its own
// place in the history, before the browser paints, and before React Query
// starts the page's read. It goes to that address twice. React and its router
// keep what they had before the last change, and the first of the two leaves
// the values there. From then on they are in one box alone, which is emptied
// when the server has said that they link nothing, when the page goes, and
// when the browser leaves the page, which it may keep as it stands
// (shared/secret-views.ts). The password goes with the form, at the same
// times. While the page holds the values, a file of the app that fails does
// not reload it (app/chunk-reload.tsx).
//
// A wrong password, a 429, a 503 and a try with no answer leave the values
// where they are: the next try sends them again, with the same key, since the
// link is one change (verification/use-change.ts). The input that the hook
// keeps as text is the password alone, which it leaves out. Any other refusal
// ends them, with its own text and "Börja om".
//
// A try that got no answer may have linked the account all the same. The page
// says so, and never that the account is not linked. A person who leaves the
// page meanwhile, also while the first try runs, hears of it where they went:
// "Avbryt" then leads to the heading of Kopplade konton, whose text would
// else be far below the window.

import type { LoginMethods, Session } from "@nortfox/client";
import { message, type AnyTextKey, type Message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useLocation } from "react-router";
import { call, type Failure } from "../../api/call.ts";
import { useClient } from "../../api/client.ts";
import { useHoldsReload } from "../../app/chunk-reload.tsx";
import { isAppPath, useGo } from "../../app/go.tsx";
import { PageLoading } from "../../app/loading.tsx";
import { OfflineBar } from "../../app/offline-bar.tsx";
import { useOnline } from "../../app/online.ts";
import { OutsidePage } from "../../app/outside.tsx";
import { useReadFailure } from "../../app/read-failure.ts";
import { RowFailure } from "../../companies/row-failure.tsx";
import { PasswordField } from "../../shared/fields.tsx";
import { FocusedHeading } from "../../shared/focused-heading.tsx";
import { Look } from "../../shared/page-message.tsx";
import { SignedInAs } from "../../shared/signed-in-as.tsx";
import { useDocumentTitle } from "../shared/document-title.ts";
import { goneFrom } from "../shared/gone-from.ts";
import { bringIntoView, focusText, focusWrong } from "../shared/in-view.ts";
import { useSecretBox, useSecretView, type SecretBox } from "../shared/secret-views.ts";
import { useInstallQuery } from "../shared/session-query.ts";
import { useMeTexts } from "../texts.ts";
import { ChangeFailure, saysNotDone } from "../verification/change-failure.tsx";
import { fieldText, refusalText } from "../verification/refusal-texts.ts";
import { useChange, useClosed } from "../verification/use-change.ts";
import { readCallback, type CallbackValues } from "./callback-address.ts";
import { useWayBack, type Landing } from "./way-back.tsx";

/** Where the page leads back to. */
const SECURITY = "/me/security";

/** No values: an address that can link nothing, or values that are used up. */
const NONE: CallbackValues = { code: "", state: "" };

/** What the page says in the form's place. */
interface End {
  readonly words: Message<AnyTextKey>;
  readonly look: "refusal" | "warning";
}
const FAILED: End = { words: message("me.link.failed"), look: "refusal" };
const UNSURE: End = { words: message("me.link.unsure"), look: "warning" };

/** Takes everything but the path from the page's address, in its place in the history, before the browser paints; and once more, so nothing keeps the address from before. */
function useCleanAddress(): void {
  const go = useGo();
  const address = useLocation();
  const held = useRef(false);
  useLayoutEffect(() => {
    const holds = address.search !== "" || address.hash !== "";
    if (holds || held.current) {
      held.current = holds;
      go(isAppPath(address.pathname) ? address.pathname : SECURITY, { replace: true });
    }
  }, [address, go]);
}

export interface LinkPageProps {
  readonly session: Session;
  /** The provider's id, as the address has it. */
  readonly provider: string | undefined;
}

export function LinkPage({ session, provider }: LinkPageProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const client = useClient();
  const go = useGo();
  const { search } = useLocation();
  const { landing } = useWayBack();
  const { online, recheck } = useOnline();
  const [box] = useState<SecretBox<CallbackValues>>(() => ({ secret: readCallback(search) ?? NONE }));
  const [end, setEnd] = useState<End | undefined>(() => (box.secret === NONE ? FAILED : undefined));
  useCleanAddress();
  const methods = useInstallQuery<LoginMethods>({ queryKey: ["login-methods"], queryFn: ({ signal }) => call((options) => client.getLoginMethods(options), { signal, counts: false }) });
  const { failure, retrying, waits } = useReadFailure(methods);
  const listed = methods.data?.oidcProviders.find(({ id }) => id === provider);
  const isUnknown = methods.data !== undefined && listed === undefined;
  // Whether the link may be made: it runs, or a try of it got no answer.
  const doubt = useRef(false);
  /** The values are of no use any more. What the page said of them first stays. */
  const ends = useCallback(
    (why: End) => {
      box.secret = NONE;
      // Another object, so React draws the page anew each time (closeAll).
      setEnd((before) => ({ ...(before ?? why) }));
    },
    [box],
  );
  useSecretBox(box, NONE);
  useSecretView(
    useCallback(() => {
      ends(doubt.current ? UNSURE : FAILED);
    }, [ends]),
  );
  useHoldsReload(end === undefined);
  useEffect(() => {
    if (isUnknown) {
      ends(FAILED);
    }
  }, [isUnknown, ends]);
  const title = listed === undefined ? t("me.security.links") : t("me.link.title", { name: listed.name });
  useDocumentTitle(t("me.title.section", { section: title }));
  const goBack = (to: Landing) => {
    landing.current = to;
    go(SECURITY, { replace: true });
  };
  if (methods.data === undefined && failure === undefined) {
    return <PageLoading waitsFor={waits ? t("outside.needs-connection") : undefined} />;
  }
  const shown = end ?? (isUnknown ? FAILED : undefined);
  return (
    <OutsidePage>
      {!online && <OfflineBar text={t("me.page.offline")} />}
      <SignedInAs user={session.user} online={online} onOffline={recheck} />
      {/* The person stays the same here. The heading changes as "Försök igen" has worked and goes, and takes its focus. */}
      <FocusedHeading level={1} text={title} person={title} />
      {shown !== undefined ? (
        <Ended
          end={shown}
          onAgain={() => {
            goBack("card");
          }}
        />
      ) : listed === undefined ? (
        <>
          {failure !== undefined && <RowFailure failure={failure} failedText={t("me.link.not-shown")} busy={retrying} onRetry={() => void methods.refetch()} />}
          <BackButton
            onPress={() => {
              goBack("section");
            }}
          />
        </>
      ) : (
        <LinkForm provider={listed.id} name={listed.name} box={box} doubt={doubt} onEnd={ends} goBack={goBack} />
      )}
    </OutsidePage>
  );
}

/** "Avbryt", back to Säkerhet. */
function BackButton({ onPress }: { readonly onPress: () => void }) {
  const { t } = useMeTexts();
  return (
    <Button type="button" variant="outline" className="h-10" onClick={onPress}>
      {t("me.verify.cancel")}
    </Button>
  );
}

/** The one text of a page that links nothing any more, and "Börja om". The text takes the focus of the form that it takes the place of, but not from where the person has gone. */
function Ended({ end, onAgain }: { readonly end: End; readonly onAgain: () => void }) {
  const texts = useMeTexts();
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) {
      focusText(place.current);
    }
  }, []);
  return (
    <>
      <Look ref={place} look={end.look} text={texts.text(end.words)} />
      <Button type="button" className="h-10 w-full" onClick={onAgain}>
        {texts.t("me.link.again")}
      </Button>
    </>
  );
}

interface LinkFormProps {
  readonly provider: string;
  readonly name: string;
  readonly box: SecretBox<CallbackValues>;
  /** Whether the link may be made. */
  readonly doubt: RefObject<boolean>;
  /** The server has said that the values link nothing. */
  readonly onEnd: (why: End) => void;
  readonly goBack: (to: Landing) => void;
}

/** Why the values link nothing, or undefined for a failure after which the same ones may still. */
function endOf(failure: Failure | undefined): End | undefined {
  if (failure?.kind !== "refused" || failure.status === 429 || failure.status === 503 || fieldText(failure.problem, "/verification") !== undefined) {
    return undefined;
  }
  return { words: refusalText(failure.problem) ?? FAILED.words, look: "refusal" };
}

/** The line, "Lösenord", "Avbryt" and "Koppla", with the password in its state. */
function LinkForm({ provider, name, box, doubt, onEnd, goBack }: LinkFormProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const client = useClient();
  const { tell } = useWayBack();
  const closed = useClosed();
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState("");
  const [missing, setMissing] = useState(false);
  const { run, busy, waits, failure, unsure, online, clear } = useChange(
    (typed: { readonly password: string }, options) => client.linkOidc({ provider, ...box.secret, verification: typed }, options),
    undefined,
    () => {
      tell({ how: "unsure", provider, name });
    },
  );
  useLayoutEffect(() => {
    doubt.current = busy || unsure;
  }, [doubt, busy, unsure]);
  const saysUnsure = unsure && !busy && !saysNotDone(failure);
  useEffect(() => {
    if (saysUnsure) {
      // The text pushes the buttons down.
      bringIntoView(document.activeElement);
    }
  }, [saysUnsure]);
  const wrong = failure?.kind === "refused" ? fieldText(failure.problem, "/verification") : undefined;
  useEffect(() => {
    if (wrong !== undefined && !goneFrom(form.current)) {
      focusWrong(field.current);
    }
  }, [failure]);

  const submit = async (again: boolean) => {
    // The link is made, and the page is on its way: the second half of a double press.
    if (box.secret === NONE) {
      return;
    }
    // What is missing shows before its field gets the focus.
    flushSync(() => {
      setMissing(password === "");
      if (password === "") {
        clear();
      }
    });
    if (password === "") {
      focusWrong(field.current);
      return;
    }
    const outcome = await run({ password }, again);
    if (outcome.done) {
      box.secret = NONE;
      tell({ how: "linked", provider, name });
      if (!closed()) {
        goBack("row");
      }
      return;
    }
    const end = endOf(outcome.failure);
    if (end !== undefined) {
      onEnd(end);
    }
  };

  return (
    <form
      ref={form}
      noValidate
      className="flex min-w-0 flex-col gap-4 wrap-anywhere **:scroll-my-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(false);
      }}
    >
      <p>{t("me.link.intro", { name })}</p>
      <ChangeFailure failure={wrong === undefined && endOf(failure) === undefined ? failure : undefined} notDone={t("me.link.unsure")} busy={busy} onRetry={() => void submit(true)} />
      <PasswordField
        label={t("login.password")}
        autoComplete="current-password"
        inputRef={field}
        value={password}
        readOnly={busy}
        onChange={setPassword}
        error={missing ? t("me.verify.password-missing") : wrong && texts.text(wrong)}
      />
      <p role="status" className="text-sm empty:sr-only">
        {waits ? t("me.refusal.idempotency-key-in-use") : saysUnsure && t("me.link.unsure")}
      </p>
      {/* Under one another below 600 px, in the order that Tab takes them. */}
      <div className="flex flex-col gap-3 min-[600px]:flex-row min-[600px]:justify-end">
        <BackButton
          onPress={() => {
            goBack(doubt.current ? "card" : "section");
          }}
        />
        <Button type="submit" className="h-10" busy={busy} disabledReason={online ? undefined : t("outside.needs-connection")}>
          {t("me.security.link")}
        </Button>
      </div>
    </form>
  );
}
