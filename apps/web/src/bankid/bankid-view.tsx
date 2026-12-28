// SPDX-License-Identifier: AGPL-3.0-only

// The BankID view of the login page (issue #153, section 9;
// docs/design/screens/login.md, section 4), under the heading that
// bankid-login.tsx shows: a file of its own, with its words, which loads as
// the person chooses BankID, and ahead of that on a phone or a tablet. It
// draws what the order says (use-order.ts):
//
// - while the order waits, on the way of another device the QR code with its
//   time, also in full screen (qr-way.tsx), the status line and the help to
//   scan (scan-help.tsx), and once the code is scanned a phone in their
//   place; on the way of this device a phone, the status line and under it
//   the link that opens the BankID app (app-link.tsx);
// - under them the switch to the other way, until the code is scanned or the
//   order goes on or ends: it cancels the order and starts one of the other
//   kind. It comes with the first answer, since the wait for the view's file
//   and for that answer is one, in which nothing moves;
// - once the order is complete, a phone and the status line alone;
// - over them, a refusal that asked the page to wait, in the warning look,
//   until the next answer: the view's own words for a 429, since the page
//   asks again by itself and the server's name a header, and else the
//   server's;
// - at a person's first sign-in with BankID, the password step
//   (password-step.tsx), with a heading of its own;
// - when the order has ended, its message and "Försök igen" (order-ended.tsx).
//
// "Avbryt" under all of these is bankid-login.tsx's, which shows it before
// the view has come too. It asks the view to cancel the order.
//
// A phone or a tablet starts with the way of this device, a computer with the
// QR code (device.ts). The app opens as the start of an order for this device
// answers, while the browser still holds the person's press on "Logga in med
// BankID", the switch or "Försök igen", which each of these comes from, and
// else at their press on the link (app-link.tsx), never from the page alone.
//
// The focus goes to the main message of each state: the heading as the view
// opens, at the switch, and when a new order follows one that has ended, the
// status line at the scan and when the order is complete, and the message of
// an ended order. On this device nothing goes as the person signs, so the
// focus stays then. At the password step it goes to "Lösenord", to the message
// of a refused password, and to the field again when it was left empty.
// "Förläng tiden" puts it on the QR code's button, and the QR code in full
// screen takes it as it opens and gives it back as it closes (qr-way.tsx). No
// other change here moves it, such as a new code or a new text in the status
// line; bankid-login.tsx moves it when this file does not load, and when a new
// try then does. Esc closes the full screen, and does nothing else, since the
// view is no dialog.

import { Button } from "@nortfox/ui";
import { Smartphone } from "lucide-react";
import { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import { useClient } from "../api/client.ts";
import { Loading } from "../app/loading.tsx";
import { Look } from "../shared/page-message.tsx";
import { refusalSaid } from "../shared/said.ts";
import { AppLink } from "./app-link.tsx";
import type { BankIdViewProps } from "./bankid-login.tsx";
import { isPhoneOrTablet } from "./device.ts";
import { loginOrder } from "./login-order.ts";
import { OrderEnded } from "./order-ended.tsx";
import { PasswordStep } from "./password-step.tsx";
import { QrWay } from "./qr-way.tsx";
import { ScanHelp } from "./scan-help.tsx";
import { StatusLine } from "./status-line.tsx";
import type { Way } from "./status-texts.ts";
import { useBankIdTexts } from "./texts.ts";
import { TimeSpoken } from "./time-left.tsx";
import { useOrder, type OrderKind, type OrderState } from "./use-order.ts";

/** What a state holds of an order that waits, or that was complete a moment ago; nothing before the first answer and once the order has ended. */
function waitingOf(state: OrderState) {
  if (state.phase === "completing") {
    return { hintCode: state.hintCode, scanned: true };
  }
  return state.phase === "pending" ? state : undefined;
}

export function BankIdView({ ref, since, online, onOffline, onSignedIn, onPress, onAnew, onTitle }: BankIdViewProps) {
  const { t } = useBankIdTexts();
  const client = useClient();
  const { pathname, search } = useLocation();
  const path = `${pathname}${search}`;
  const use = useMemo(() => loginOrder(client, onSignedIn, path), [client, onSignedIn, path]);
  const [phone] = useState(isPhoneOrTablet);
  const [kind, setKind] = useState<OrderKind>(phone ? "this-device" : "other-device");
  const isHere = kind === "this-device";
  const way: Way = !isHere ? "other-device" : phone ? "this-phone" : "this-computer";
  const { state, extend, retry, cancel } = useOrder({ use, kind, online, onOffline });
  useImperativeHandle(ref, () => ({ cancel }), [cancel]);
  const extended = () => {
    onPress();
    extend();
  };
  const retried = () => {
    onPress();
    retry();
  };
  const switched = () => {
    onPress();
    cancel();
    setKind(isHere ? "other-device" : "this-device");
    onAnew();
  };
  const status = useRef<HTMLParagraphElement>(null);
  const ended = state.phase === "ended" ? state : undefined;
  const step = state.phase === "password-step" ? state : undefined;
  const waiting = waitingOf(state);
  const code = state.phase === "pending" && state.qrData !== undefined && state.secondsLeft !== undefined ? { qrData: state.qrData, secondsLeft: state.secondsLeft } : undefined;
  const token = state.phase === "pending" ? state.autoStartToken : undefined;
  // The QR code, or the link to the app, has given way to the phone and the status line alone.
  const goesOn = waiting?.scanned === true && token === undefined;
  const warning = state.phase === "starting" || state.phase === "pending" ? state.warning : undefined;
  // The page waits: for the first code or the app's token, or for the session of a complete order.
  const loads = state.phase === "completing" || (!goesOn && code === undefined && token === undefined);
  const switches = state.phase === "pending" && !goesOn;

  // An order that has ended takes the focus to its message itself, and what follows it takes the focus on. The password step does so by itself, also when it follows the time-out.
  const hadEnded = useRef(false);
  const hasEnded = ended !== undefined;
  const atStep = step !== undefined;
  useEffect(() => {
    if (goesOn) {
      status.current?.focus();
    } else if (hadEnded.current && !hasEnded && !atStep) {
      onAnew();
    }
    hadEnded.current = hasEnded;
  }, [goesOn, hasEnded, atStep, onAnew]);

  return (
    <>
      {warning !== undefined && <Look look="warning" text={warning.status === 429 ? t("bankid-view.too-many-requests") : refusalSaid(warning.problem)} />}
      {step !== undefined ? (
        <PasswordStep confirm={step.confirm} online={online} onOffline={onOffline} onPress={onPress} onTitle={onTitle} />
      ) : ended === undefined ? (
        <div aria-busy={loads || undefined} className="flex flex-col gap-3">
          {code !== undefined && <QrWay {...code} online={online} onPress={onPress} onExtend={extended} />}
          {(goesOn || token !== undefined) && <Smartphone aria-hidden className="size-8 self-center" />}
          {loads && <Loading since={state.phase === "starting" ? since : undefined} />}
        </div>
      ) : (
        <OrderEnded end={ended.end} way={way} retrying={ended.retrying} online={online} onRetry={retried} />
      )}
      <StatusLine ref={status} way={way} waits={waiting !== undefined} hintCode={waiting?.hintCode} />
      {code !== undefined && <ScanHelp onPress={onPress} />}
      {token !== undefined && <AppLink token={token} phone={phone} />}
      {switches && (
        <Button type="button" variant="link" className="h-auto min-h-8 max-w-full self-center whitespace-normal" disabledReason={online ? undefined : t("outside.needs-connection")} onClick={switched}>
          {isHere ? t("bankid-view.use-other-device") : t("bankid-view.use-this-device")}
        </Button>
      )}
      <TimeSpoken secondsLeft={code?.secondsLeft} />
    </>
  );
}
