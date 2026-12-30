// SPDX-License-Identifier: AGPL-3.0-only

// The start of a link of an account at a provider (docs/design/screens/
// profile.md, section 2; plan 2.13; issue #148): "Koppla" asks the server
// for the provider's address, and sends the browser there at once. It is the
// one module that takes the way to a provider (leaveForProvider,
// api/navigate.ts; eslint.config.js). Its one export takes the provider's id
// alone, makes the call itself and gives nothing of the answer back, so no
// file can send the browser to an address of its own through it. The address
// has a value that belongs to this one link, so it lives in the call alone:
// nothing keeps it, and it is in no state of the page's.
//
// The views that hold a secret or a typed password close before the browser
// leaves, since it may keep the page as it stands (shared/secret-views.ts).
//
// An answer that comes once the person has left the section, or while the
// session cannot be read, sends nobody away: the person has gone from it.
//
// A page has one start on its way at a time. The answer ends the call, but
// the browser is still on its way then, and another start would take over.
// So the start lasts until the page has gone. A page that the browser kept
// and shows again is free, and so is one whose person stopped the browser,
// which nothing tells: after the time that a call may take.
//
// The server gives an address once. When its answer got lost, "Försök igen"
// sends the same key and gets answer-shown-once. That is no failure to try
// again, and the next press starts anew, with a new key
// (verification/use-change.ts).

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CALL_TIMEOUT_MS, type Failure } from "../../api/call.ts";
import { useClient } from "../../api/client.ts";
import { leaveForProvider } from "../../api/navigate.ts";
import { useCovered } from "../../app/kept-page.tsx";
import { closeAll } from "../shared/secret-views.ts";
import { useChange, useClosed } from "../verification/use-change.ts";

export interface StartLink {
  /** Starts a link of an account at the provider with this id, and sends the browser there. While one starts, or the browser leaves, it does nothing. */
  readonly run: (provider: string) => Promise<void>;
  /** The same from "Försök igen", whose failure stays shown while it runs. */
  readonly again: (provider: string) => Promise<void>;
  /** The provider whose start came last: what is said here is of that one. */
  readonly provider: string | undefined;
  /** Whether that start runs, or the browser leaves for the provider. */
  readonly busy: boolean;
  /** Whether the server still works on an earlier try. */
  readonly waits: boolean;
  readonly failure: Failure | undefined;
  /** Whether the server has given the address in an answer that never came, and gives it no more. */
  readonly lost: boolean;
  readonly online: boolean;
}

export function useStartLink(): StartLink {
  const client = useClient();
  const closed = useClosed();
  const isCovered = useCovered();
  const covered = useRef(isCovered);
  useLayoutEffect(() => {
    covered.current = isCovered;
  }, [isCovered]);
  const [provider, setProvider] = useState<string | undefined>(undefined);
  const [leaves, setLeaves] = useState(false);
  // From the press until the start has failed or the page is free again: two presses in one moment see the same state.
  const underWay = useRef(false);
  const change = useChange(async (input: { readonly provider: string }, options) => {
    const { location: address } = await client.startOidcLink(input, options);
    const left = !closed() && !covered.current;
    if (left) {
      closeAll();
      leaveForProvider(address);
      setLeaves(true);
    }
    return left;
  });
  useEffect(() => {
    if (!leaves) {
      return undefined;
    }
    const free = () => {
      underWay.current = false;
      setLeaves(false);
    };
    const comesBack = ({ persisted }: PageTransitionEvent) => {
      if (persisted) {
        free();
      }
    };
    window.addEventListener("pageshow", comesBack);
    const stopped = setTimeout(free, CALL_TIMEOUT_MS);
    return () => {
      window.removeEventListener("pageshow", comesBack);
      clearTimeout(stopped);
    };
  }, [leaves]);

  const start = async (at: string, again: boolean) => {
    if (underWay.current) {
      return;
    }
    underWay.current = true;
    setProvider(at);
    const outcome = await change.run({ provider: at }, again);
    underWay.current = outcome.done && outcome.answer;
  };
  const { failure, waits, online } = change;
  const lost = failure?.kind === "refused" && failure.problem.code === "answer-shown-once";
  return {
    run: (at) => start(at, false),
    again: (at) => start(at, true),
    provider,
    busy: change.busy || leaves,
    waits,
    failure: lost ? undefined : failure,
    lost,
    online,
  };
}
