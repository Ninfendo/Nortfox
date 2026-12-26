// SPDX-License-Identifier: AGPL-3.0-only

// The BankID view of the login page (issue #153, section 9;
// docs/design/screens/login.md, section 4), under the heading that
// bankid-login.tsx shows: a file of its own, with its words, which loads when
// the person chooses BankID. It draws what the order says (use-order.ts):
//
// - while the order waits, the QR code with its time (qr-way.tsx) and the
//   status line; once the code is scanned, a phone in its place;
// - over them, a refusal that asked the page to wait, in the warning look,
//   until the next answer;
// - at a person's first sign-in with BankID, the password step
//   (password-step.tsx), with a heading of its own;
// - when the order has ended, its message and "Försök igen" (order-ended.tsx);
// - "Avbryt" under all of these, one button in the page for as long as the
//   view shows, a link at the password step, which cancels the order and
//   gives the login page back.
//
// The focus goes to the main message of each state: the heading as the view
// opens and when a new order follows one that has ended, the status line at
// the scan, and the message of an ended order; at the password step it goes
// to "Lösenord". Nothing else moves it, but "Förläng tiden". Esc does
// nothing, since the view is no dialog.
//
// Slice 2f builds on: the app on this device comes with part 6.

import { Button } from "@nortfox/ui";
import { Smartphone } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { useClient } from "../api/client.ts";
import { Loading } from "../app/loading.tsx";
import { Look } from "../shared/page-message.tsx";
import { refusalSaid } from "../shared/said.ts";
import type { BankIdViewProps } from "./bankid-login.tsx";
import { loginOrder } from "./login-order.ts";
import { OrderEnded } from "./order-ended.tsx";
import { PasswordStep } from "./password-step.tsx";
import { QrWay } from "./qr-way.tsx";
import { StatusLine } from "./status-line.tsx";
import { TimeSpoken } from "./time-left.tsx";
import { useBankIdTexts } from "./texts.ts";
import { useOrder, type OrderState } from "./use-order.ts";

/** What a state holds of an order that waits, or that was complete a moment ago; nothing before the first answer and once the order has ended. */
function waitingOf(state: OrderState) {
  if (state.phase === "completing") {
    return { hintCode: state.hintCode, scanned: true };
  }
  return state.phase === "pending" ? state : undefined;
}

export function BankIdView({ online, onOffline, onSignedIn, onLeave, onAnew, onTitle }: BankIdViewProps) {
  const { t } = useBankIdTexts();
  const client = useClient();
  const use = useMemo(() => loginOrder(client, onSignedIn), [client, onSignedIn]);
  const { state, extend, retry, cancel } = useOrder({ use, kind: "other-device", online, onOffline });
  const status = useRef<HTMLParagraphElement>(null);
  const ended = state.phase === "ended" ? state : undefined;
  const step = state.phase === "password-step" ? state : undefined;
  const waiting = waitingOf(state);
  const code = state.phase === "pending" && state.qrData !== undefined && state.secondsLeft !== undefined ? { qrData: state.qrData, secondsLeft: state.secondsLeft } : undefined;
  const scanned = waiting?.scanned === true;
  const warning = state.phase === "starting" || state.phase === "pending" ? state.warning : undefined;
  // The page waits: for the first code, or for the session of a complete order.
  const loads = state.phase === "completing" || (!scanned && code === undefined);

  // An order that has ended takes the focus to its message itself, and what follows it takes the focus on.
  const hadEnded = useRef(false);
  const hasEnded = ended !== undefined;
  useEffect(() => {
    if (scanned) {
      status.current?.focus();
    } else if (hadEnded.current && !hasEnded) {
      onAnew();
    }
    hadEnded.current = hasEnded;
  }, [scanned, hasEnded, onAnew]);
  const leave = () => {
    cancel();
    onLeave();
  };

  return (
    <>
      {warning !== undefined && <Look look="warning" text={refusalSaid(warning.problem)} />}
      {step !== undefined ? (
        <PasswordStep confirm={step.confirm} online={online} onOffline={onOffline} onTitle={onTitle} />
      ) : ended === undefined ? (
        <div aria-busy={loads || undefined} className="flex flex-col items-center gap-3">
          {code !== undefined && <QrWay {...code} online={online} onExtend={extend} />}
          {scanned && <Smartphone aria-hidden className="size-8" />}
          {loads && <Loading />}
        </div>
      ) : (
        <OrderEnded end={ended.end} way="other-device" retrying={ended.retrying} online={online} onRetry={retry} />
      )}
      <StatusLine ref={status} way="other-device" waits={waiting !== undefined} hintCode={waiting?.hintCode} />
      <TimeSpoken secondsLeft={code?.secondsLeft} />
      {step === undefined ? (
        <Button type="button" variant="outline" className="h-10 w-full" onClick={leave}>
          {t("outside.cancel")}
        </Button>
      ) : (
        <Button type="button" variant="link" onClick={leave}>
          {t("outside.cancel")}
        </Button>
      )}
    </>
  );
}
