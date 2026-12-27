// SPDX-License-Identifier: AGPL-3.0-only

// What shows in the place of a BankID order that has ended (issue #153,
// section 9; docs/design/screens/login.md, section 4): its message
// (refusal-texts.ts), which takes the focus as it comes, and "Försök igen",
// the view's primary. While that runs, the message and the busy button stay,
// so the focus stays on it; a try that fails gives a new message, which takes
// the focus, also when its words are the same.

import { useMemo } from "react";
import { PageMessage } from "../shared/page-message.tsx";
import { endedMessage } from "./refusal-texts.ts";
import type { Way } from "./status-texts.ts";
import { useBankIdTexts } from "./texts.ts";
import type { OrderEnd } from "./use-order.ts";

export interface OrderEndedProps {
  readonly end: OrderEnd;
  readonly way: Way;
  /** Whether "Försök igen" runs. */
  readonly retrying: boolean;
  readonly online: boolean;
  readonly onRetry: () => void;
}

export function OrderEnded({ end, way, retrying, online, onRetry }: OrderEndedProps) {
  const texts = useBankIdTexts();
  // The same message until the order ends anew: PageMessage takes the focus for each new one.
  const message = useMemo(() => endedMessage(end, way, texts), [end, way, texts]);
  return <PageMessage message={message} alone busy={retrying} disabledReason={online ? undefined : texts.t("outside.needs-connection")} onRetry={onRetry} />;
}
