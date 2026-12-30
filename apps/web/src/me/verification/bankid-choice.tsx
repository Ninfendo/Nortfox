// SPDX-License-Identifier: AGPL-3.0-only

// BankID as the proof of a change, in the verification dialog
// (verify-dialog.tsx) of a session from a BankID login (issue #148, The
// verification, item 5; docs/design/screens/profile.md, The verification
// dialog). The person chooses it in place of the password, which sends
// nothing. The dialog's primary button then starts an order for exactly the
// change, its QR code stands under the choice until BankID says how it
// ended, and the dialog sends the change with the id of an order that is
// complete.
//
// - The order is use-order.ts's, which starts as it is mounted: OrderRuns
//   has it, with another key for each press of the primary. A new one takes
//   the place of a code that nobody has scanned, without a word, for five
//   minutes. After them the last collects may still tell of a scan in the
//   last second, so what shows follows the order's own word, also after it
//   has said that the time is out.
// - An order that is complete goes on only while the dialog shows it. A
//   closed dialog, the password in its place and a new order each take
//   OrderRuns from the page, and its answer then sends nothing: a sign-in is
//   made at the server by then, but a change is not.
// - The order holds the change as it was when it started, which is what the
//   person reads in the app. The change can alter under it: a field that
//   nobody typed in follows what another tab saves. The order has then
//   failed, at once, and nothing goes.
// - The session may stop being one from a BankID login under an open dialog,
//   as when the same person signs in with the password in another tab. Only
//   the password is left then, and the order goes.
//
// The dialog shows an order's failure where it shows the change's own
// (change-failure.tsx), and most of them have one text. BankID's own
// messages, the time left, the code in full screen and BankID on this device
// are slice 2f's last part: they take the place of what BankIdPlace draws,
// and the order's end takes theirs in `failure` below.
//
// The order's id stays with its order, and the code in what draws it: both go
// with the choice's state.

import { Button } from "@nortfox/ui";
import { useEffect, useLayoutEffect, useRef, useState, type Ref } from "react";
import { useClient } from "../../api/client.ts";
import type { Failure } from "../../api/call.ts";
import { Loading } from "../../app/loading.tsx";
import { useOnline } from "../../app/online.ts";
import { useOrder, type OrderState } from "../../bankid/use-order.ts";
import { QrCode } from "../../shared/qr-code.tsx";
import { bringIntoView } from "../shared/in-view.ts";
import { useMeTexts } from "../texts.ts";
import { useClosed, type ChangeOptions } from "./use-change.ts";
import { verificationOrder, type OrderedChange } from "./verification-order.ts";

/** How BankID may verify a dialog's change too. */
export interface BankIdChange<B, T> {
  /** The change's operation, as startBankIdVerification names it. */
  readonly operation: OrderedChange["operation"];
  /** What the order verifies: the body that the change sends, without its verification. */
  readonly change: (change: B) => OrderedChange["change"];
  /** Sends the change with the order's id, in the field that its operation takes the verification in. */
  readonly send: (change: B, verification: { readonly bankIdOrderId: string }, options: ChangeOptions) => Promise<T>;
}

/** An order of the dialog's. */
export interface AskedOrder<B, T> {
  /** Which one of the dialog's it is. */
  readonly number: number;
  /** The dialog's change, as it was when the order started, and what sends it. */
  readonly change: B;
  readonly send: BankIdChange<B, T>["send"];
  /** What the order verifies, and the same as text. */
  readonly ordered: OrderedChange;
  readonly what: string;
}

/** What the dialog holds of the choice. */
interface Held<B, T> {
  readonly chosen: boolean;
  /** The order that OrderRuns has. */
  readonly order?: AskedOrder<B, T> | undefined;
  /** What the last order said last, also once OrderRuns has gone. */
  readonly said?: OrderState | undefined;
}

export interface BankIdChoice<B, T> {
  /** Whether BankID may verify the change in this session. */
  readonly offered: boolean;
  /** Starts an order for the change as it is now; none while the password is chosen. */
  readonly start: (() => void) | undefined;
  readonly order: AskedOrder<B, T> | undefined;
  /** Whether an order runs. */
  readonly runs: boolean;
  /** What the order's QR code holds now, from its first code on. */
  readonly code: string | undefined;
  /** Why the last order gave no proof. */
  readonly failure: Failure | undefined;
  /** What the order verifies now, as text, to compare with an order's. */
  readonly what: string | undefined;
  /** Chooses BankID, or the password again. */
  readonly choose: (bankId: boolean) => void;
  /** The order says something. */
  readonly hears: (said: OrderState) => void;
  /** The order is complete, and its change goes. */
  readonly takes: () => void;
}

/** The password alone, as each dialog starts. */
const PASSWORD = { chosen: false } as const;

/** The failure of every order that failed with no more to say: the one that the server answers when BankID failed. */
export const ORDER_FAILED: Failure = { kind: "refused", status: 502, problem: { type: "about:blank", title: "", status: 502, detail: "", code: "bankid-failed" } };

/** An order that has failed by itself. */
const FAILED: OrderState = { phase: "ended", end: { why: "failed" }, retrying: false };

/** What an order that starts now verifies, and what goes once it has. */
function asked<B, T>({ operation, change: orderedOf, send }: BankIdChange<B, T>, change: B): Omit<AskedOrder<B, T>, "number"> {
  const ordered = { operation, change: orderedOf(change) };
  return { change, send, ordered, what: JSON.stringify(ordered) };
}

/** The choice of a dialog whose change is `change`; `bankId` is undefined where only the password may verify it. */
export function useBankIdChoice<B, T>(bankId: BankIdChange<B, T> | undefined, change: B): BankIdChoice<B, T> {
  const [held, setHeld] = useState<Held<B, T>>(PASSWORD);
  const started = useRef(0);
  const { chosen, order, said } = held;
  const runs = order !== undefined && said?.phase !== "ended";
  const now = bankId === undefined ? undefined : asked(bankId, change);
  const what = now?.what;
  // React renders again at once with the new state, and OrderRuns goes before the page shows anything.
  if (chosen && what === undefined) {
    setHeld(PASSWORD);
  } else if (order !== undefined && order.what !== what) {
    setHeld({ chosen, said: runs ? FAILED : said });
  }
  return {
    offered: now !== undefined,
    start:
      chosen && now !== undefined
        ? () => {
            started.current += 1;
            setHeld({ chosen, order: { number: started.current, ...now } });
          }
        : undefined,
    order,
    runs,
    code: said?.phase === "pending" ? said.qrData : undefined,
    failure: said?.phase === "ended" ? (said.end.why === "call" ? said.end.failure : ORDER_FAILED) : undefined,
    what,
    choose: (withBankId) => {
      setHeld({ chosen: withBankId });
    },
    hears: (word) => {
      setHeld((before) => ({ ...before, said: word }));
    },
    takes: () => {
      setHeld({ chosen });
    },
  };
}

interface OrderRunsProps<B, T> {
  readonly order: AskedOrder<B, T>;
  readonly onSaid: (said: OrderState) => void;
  /** The order is complete, while the dialog shows it. Never rejects. */
  readonly onComplete: (orderId: string, order: AskedOrder<B, T>) => Promise<void>;
}

/** An order while it runs: it starts as this is mounted, and is left as this goes. It draws nothing. */
function OrderRuns<B, T>({ order, onSaid, onComplete }: OrderRunsProps<B, T>) {
  const client = useClient();
  const { online, recheck } = useOnline();
  const closed = useClosed();
  const use = verificationOrder(client, order.ordered, async (orderId) => {
    if (!closed()) {
      await onComplete(orderId, order);
    }
  });
  // What else the hook gives has no place here yet: no call of these asks the page to wait but BankID's maintenance, which the hook takes by itself.
  const { state } = useOrder({ use, kind: "other-device", online, onOffline: recheck });
  // Before the browser paints, so that the dialog never shows an old word of the order's.
  useLayoutEffect(() => {
    onSaid(state);
  }, [state]);
  return null;
}

export interface BankIdPlaceProps<B, T> extends Pick<BankIdChoice<B, T>, "order" | "runs" | "code"> {
  /** The name of the dialog's primary button. */
  readonly button: string;
  /** The way back to the password, and what holds it. */
  readonly onPassword: () => void;
  readonly link: Ref<HTMLButtonElement>;
  readonly onSaid: OrderRunsProps<B, T>["onSaid"];
  readonly onComplete: OrderRunsProps<B, T>["onComplete"];
}

/** What stands in the password's place while BankID is chosen: what the primary button does, the way back, and the QR code while an order runs. */
export function BankIdPlace<B, T>({ button, order, runs, code, onPassword, link, onSaid, onComplete }: BankIdPlaceProps<B, T>) {
  const { t } = useMeTexts();
  const picture = useRef<HTMLDivElement>(null);
  const shows = code !== undefined;
  useEffect(() => {
    // Once: a code under the edge of a low window cannot be scanned.
    if (shows) {
      bringIntoView(picture.current);
    }
  }, [shows]);
  return (
    <div className="flex flex-col gap-2">
      <p>{t("me.verify.bankid-chosen", { button })}</p>
      <Button ref={link} type="button" variant="link" className="h-auto min-h-8 max-w-full self-start p-0 whitespace-normal" onClick={onPassword}>
        {t("me.verify.use-password")}
      </Button>
      {runs && !shows && <Loading rows={5} />}
      {shows && (
        <div ref={picture} className="self-center">
          <QrCode text={code} label={t("me.verify.bankid-code")} />
        </div>
      )}
      {order !== undefined && <OrderRuns key={order.number} order={order} onSaid={onSaid} onComplete={onComplete} />}
    </div>
  );
}
