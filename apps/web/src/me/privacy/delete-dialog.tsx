// SPDX-License-Identifier: AGPL-3.0-only

// The one dialog that deletes the person's NortFox ID (docs/design/screens/
// profile.md, section 4; issue #148): the verification dialog, with the
// deletion's own words and the page's only destructive button. That button is
// the confirmation. With the password it sends deleteMe, and with BankID it
// starts the order, whose id deleteMe goes with once it is complete. "Avbryt",
// Esc and a press outside close it and send nothing.
//
// - A deletion that is made ends every session of the person's. The page then
//   does what a logout does: it drops its cache, tells the other tabs and
//   shows the login page, with no notice. So does a 401, which a try gets
//   once another tab, or a try whose answer was lost, has deleted it. Both
//   also when the answer comes after the dialog has closed, or the person has
//   gone to another section: the deletion went all the same. But a late
//   answer speaks of the session that sent it. When somebody has signed in
//   since, on a page of this tab or in another one, it changes nothing.
// - A try that got no answer may have deleted it, which no read tells but the
//   session's: the dialog says that it is not certain, and once the person
//   gives up the session is read. When it has ended, the other tabs hear it.
// - The server first leaves the person's companies, one after another. When
//   one cannot be left, or a new membership came meanwhile, the companies
//   before it may be left all the same, and with them the session, if it had
//   chosen one of them. So after either refusal the page reads the session,
//   getMe and the companies again, and a 401 shows the login page.
// - The refusal of the last system administrator names the company by its id
//   alone, so its name is read (shared/company-names.ts) before the text
//   shows: a text that changes once it is read out would be said twice. A
//   read that is slow holds it back for five seconds at most. With no name,
//   as when the company has been left since, the text names no company.

import { ApiError, type Operations, type Problem, type Session } from "@nortfox/client";
import { useEffect, useRef, useState } from "react";
import { call, sessionOfNow } from "../../api/call.ts";
import { useClient } from "../../api/client.ts";
import { NotAllowed } from "../../app/not-allowed.tsx";
import { ME_QUERY_KEY, useSession } from "../../app/session.tsx";
import { readCompanyName } from "../shared/company-names.ts";
import { Isolated, VALUE } from "../shared/isolated.tsx";
import { useMeCache } from "../shared/me-cache.ts";
import { useMeTexts } from "../texts.ts";
import type { ChangeOptions } from "../verification/use-change.ts";
import { VerifyDialog } from "../verification/verify-dialog.tsx";

/** What the deletion sends, and what a BankID order for it verifies. */
const CONFIRMED = { confirmation: true } as const;

/** The password, or a BankID order. */
type Proof = Parameters<Operations["deleteMe"]>[0]["verification"];

const LAST_ADMINISTRATOR = "last-system-administrator";

/** The refusals before which companies may have been left. */
const LEFT_COMPANIES: ReadonlySet<string> = new Set([LAST_ADMINISTRATOR, "identity-has-memberships"]);

/** How long the company's name may hold back the text that names it. */
const NAME_WAIT_MS = 5_000;

export interface DeleteDialogProps {
  readonly session: Session;
  readonly open: boolean;
  readonly onClose: () => void;
  /** The button that opened it. */
  readonly finalFocus: () => HTMLElement | null;
}

export function DeleteDialog({ session, open, onClose, finalFocus }: DeleteDialogProps) {
  const { t } = useMeTexts();
  const client = useClient();
  const { now } = useMeCache();
  const { loggedOut, left, personKey } = useSession();
  // The company that the refusal names, once its name is read.
  const [company, setCompany] = useState<string | undefined>(undefined);
  const reading = useRef<AbortController | undefined>(undefined);
  // The dialog closes, or goes with its page: nobody waits for the name.
  useEffect(() => () => reading.current?.abort(), [open]);

  /** For a call that begins now: whether its answer still speaks of the person signed in. */
  const ofThisPerson = () => {
    const ofSession = sessionOfNow();
    const person = personKey();
    return () => ofSession() && personKey() === person;
  };

  const send = async (change: typeof CONFIRMED, verification: Proof, options: ChangeOptions) => {
    const still = ofThisPerson();
    try {
      await client.deleteMe({ ...change, verification }, options);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401 && still()) {
        loggedOut();
      }
      throw error;
    }
  };

  /** Reads again what a refused deletion may have changed, and first the name of the company that it could not leave, when the dialog is there to show it. */
  const readsAgain = ({ code, data }: Problem, gone: boolean): Promise<void> | undefined => {
    if (!LEFT_COMPANIES.has(code)) {
      return undefined;
    }
    left();
    const cache = now();
    // Nothing here shows what getMe gives. A 401 signs the page out, and any other failure is its next reader's.
    cache.fetchQuery({ queryKey: ME_QUERY_KEY, queryFn: ({ signal }) => call((options) => client.getMe(options), { signal }) }).catch(() => undefined);
    void cache.invalidateQueries({ queryKey: ["companies"] });
    const reads = new AbortController();
    const id = data?.["companyId"];
    if (gone || typeof id !== "string") {
      setCompany(undefined);
      void readCompanyName(client, undefined, reads.signal);
      return undefined;
    }
    reading.current = reads;
    const timer = setTimeout(() => {
      reads.abort();
    }, NAME_WAIT_MS);
    return readCompanyName(client, id, reads.signal).then((name) => {
      clearTimeout(timer);
      setCompany(name);
    });
  };

  return (
    <VerifyDialog
      session={session}
      open={open}
      change={CONFIRMED}
      send={send}
      bankId={{ operation: "deleteMe", change: () => CONFIRMED, send }}
      title={t("me.privacy.delete")}
      text={t("me.privacy.delete-text")}
      primary={{ label: t("me.privacy.delete"), destructive: true }}
      notDone={t("me.privacy.delete-unsure")}
      mayBeMade
      had={ofThisPerson}
      onDone={(_, still) => {
        if (still()) {
          loggedOut();
        }
      }}
      beforeRefusal={readsAgain}
      draw={({ code }) =>
        code === LAST_ADMINISTRATOR ? (
          <NotAllowed alert>
            <p>{company === undefined ? t("me.privacy.last-administrator-unnamed") : <Isolated text={t("me.privacy.last-administrator", { company: VALUE })}>{company}</Isolated>}</p>
          </NotAllowed>
        ) : undefined
      }
      onUnsure={left}
      onClose={onClose}
      closesOutside
      finalFocus={finalFocus}
    />
  );
}
