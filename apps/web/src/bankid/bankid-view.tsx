// SPDX-License-Identifier: AGPL-3.0-only

// The BankID view of the login page (issue #153, section 9;
// docs/design/screens/login.md, section 4), under the heading that
// bankid-login.tsx shows: a file of its own, with its words, which loads when
// the person chooses BankID. It draws what the order says (use-order.ts):
//
// - while the order waits, the QR code with its time (qr-way.tsx) and the
//   status line; once the code is scanned, or the order is complete before
//   the page has seen the scan, a phone in its place;
// - over them, a refusal that asked the page to wait, in the warning look,
//   until the next answer;
// - at a person's first sign-in with BankID, the password step
//   (password-step.tsx), with a heading of its own;
// - when the order has ended, its message and "Försök igen" (order-ended.tsx).
//
// "Avbryt" under all of these is bankid-login.tsx's, which shows it before
// the view has come too. It asks the view to cancel the order.
//
// The focus goes to the main message of each state: the heading as the view
// opens and when a new order follows one that has ended, the status line at
// the scan, and the message of an ended order. At the password step it goes
// to "Lösenord", to the message of a refused password, and to the field again
// when it was left empty. "Förläng tiden" puts it on the QR code's button. No
// other change here moves it, such as a new code or a new text in the status
// line; bankid-login.tsx moves it when this file does not load, and when a
// new try then does. Esc does nothing, since the view is no dialog.
//
// Slice 2f builds on: the app on this device comes with part 6.

import { Smartphone } from "lucide-react";
import { useEffect, useImperativeHandle, useMemo, useRef } from "react";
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
import { useOrder, type OrderState } from "./use-order.ts";

/** What a state holds of an order that waits, or that was complete a moment ago; nothing before the first answer and once the order has ended. */
function waitingOf(state: OrderState) {
  if (state.phase === "completing") {
    return { hintCode: state.hintCode, scanned: true };
  }
  return state.phase === "pending" ? state : undefined;
}

export function BankIdView({ ref, since, online, onOffline, onSignedIn, onPress, onAnew, onTitle }: BankIdViewProps) {
  const client = useClient();
  const use = useMemo(() => loginOrder(client, onSignedIn), [client, onSignedIn]);
  const { state, extend, retry, cancel } = useOrder({ use, kind: "other-device", online, onOffline });
  useImperativeHandle(ref, () => ({ cancel }), [cancel]);
  const extended = () => {
    onPress();
    extend();
  };
  const retried = () => {
    onPress();
    retry();
  };
  const status = useRef<HTMLParagraphElement>(null);
  const ended = state.phase === "ended" ? state : undefined;
  const step = state.phase === "password-step" ? state : undefined;
  const waiting = waitingOf(state);
  const code = state.phase === "pending" && state.qrData !== undefined && state.secondsLeft !== undefined ? { qrData: state.qrData, secondsLeft: state.secondsLeft } : undefined;
  const scanned = waiting?.scanned === true;
  const warning = state.phase === "starting" || state.phase === "pending" ? state.warning : undefined;
  // The page waits: for the first code, or for the session of a complete order.
  const loads = state.phase === "completing" || (!scanned && code === undefined);

  // An order that has ended takes the focus to its message itself, and what follows it takes the focus on. The password step does so by itself, also when it follows the time-out.
  const hadEnded = useRef(false);
  const hasEnded = ended !== undefined;
  const atStep = step !== undefined;
  useEffect(() => {
    if (scanned) {
      status.current?.focus();
    } else if (hadEnded.current && !hasEnded && !atStep) {
      onAnew();
    }
    hadEnded.current = hasEnded;
  }, [scanned, hasEnded, atStep, onAnew]);

  return (
    <>
      {warning !== undefined && <Look look="warning" text={refusalSaid(warning.problem)} />}
      {step !== undefined ? (
        <PasswordStep confirm={step.confirm} online={online} onOffline={onOffline} onPress={onPress} onTitle={onTitle} />
      ) : ended === undefined ? (
        <div aria-busy={loads || undefined} className="flex flex-col gap-3">
          {code !== undefined && <QrWay {...code} online={online} onExtend={extended} />}
          {scanned && <Smartphone aria-hidden className="size-8 self-center" />}
          {loads && <Loading since={state.phase === "starting" ? since : undefined} />}
        </div>
      ) : (
        <OrderEnded end={ended.end} way="other-device" retrying={ended.retrying} online={online} onRetry={retried} />
      )}
      <StatusLine ref={status} way="other-device" waits={waiting !== undefined} hintCode={waiting?.hintCode} />
      <TimeSpoken secondsLeft={code?.secondsLeft} />
    </>
  );
}
