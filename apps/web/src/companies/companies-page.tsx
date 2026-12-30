// SPDX-License-Identifier: AGPL-3.0-only

// The company picker's page, /companies (issue #13, I15 to I18 and I21;
// plan 2.5; docs/design/screens/login.md, section 5): a page of its own,
// without the frame, after every login and from the switcher's "Alla
// företag". Its heading, who is signed in and "Logga ut från NortFox" show
// in every state, and so does "Hantera NortFox ID" beside who is signed in,
// so a person with no company reaches that page too (slice 2g; me/). The
// search and the two lists, with their keyboard and their focus, are
// picker.tsx's. Choosing a row lands on Startsida, in one move with the new
// session, so the picker does not render again in the new company. A choice
// that ends after the person has left the page, as for Hantera NortFox ID,
// still chooses the company, and moves the person nowhere: they stay on the
// page that they went to. What went wrong with a row's action shows under
// the row the person used alone, though the company may stand in both
// lists, and it is the failure of the last action the person took there: a
// leave from the row where a choice's failure stands takes its place, so no
// search and no move brings that failure back.
// The page that a move to an earlier choice's company brings shows the
// later choice's failure too (choose.tsx). The move changes Senaste, so the
// row that the person used may have gone: the failure of a choice then shows
// under the company's row in the other list, or above the lists when the
// page shows no row of the company (picker.tsx), and its "Försök igen" sends
// the same choice from there. It goes with a company that the person leaves
// (choose.tsx). The confirmation of a leave goes when the next choice starts.
// A second choice while
// one runs starts nothing and hides no failure, and so does a second leave;
// a choice and a leave may run at once, each failure under its own row.
// While one runs, its row, or the row's menu button, is busy with a
// spinner. After a leave the session is read (leave.tsx), so the login page
// follows only when the leave ended the session. While the browser is
// offline, a bar at the top says so, as on the login page, and the rows,
// the leave and the logout say "Kräver anslutning". A logout or a change of
// the language that the person started in the frame, and that runs when the
// tab comes here, ends here (person-actions.tsx): its failure, or the
// change's confirmation, shows above the lists. After "Koppla ihop med
// befintligt NortFox ID" on the invitation page, a notice under the heading
// says that the person is now in the company (login.md, section 7); the
// router gives it (router.tsx).

import type { CompanySummary, Session } from "@nortfox/client";
import type { Message } from "@nortfox/i18n";
import { useQueryClient } from "@tanstack/react-query";
import { CircleCheck } from "lucide-react";
import { startTransition, useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Link } from "react-router";
import { useGo } from "../app/go.tsx";
import { LanguageLooks } from "../app/language-looks.tsx";
import { LogoutButton } from "../app/logout.tsx";
import { OfflineBar } from "../app/offline-bar.tsx";
import { useOnline } from "../app/online.ts";
import { OutsidePage } from "../app/outside.tsx";
import { usePersonActions } from "../app/person-actions.tsx";
import { useSession } from "../app/session.tsx";
import { useTexts } from "../app/texts.tsx";
import { refusalTextOf, useChoose } from "./choose.tsx";
import { RowMenu, useLeave } from "./leave.tsx";
import { CompanyPicker, type LeftCompany, type PickerRow, type RowParts, type UsedRow } from "./picker.tsx";
import { RowFailure } from "./row-failure.tsx";

/**
 * The row whose leave started last, and which started last, a choice or a
 * leave. The row whose choice started last is the choice's own (choose.tsx).
 * A click that starts nothing, while another choice or leave runs, moves
 * neither.
 */
interface Acted {
  readonly leave?: string;
  readonly last: "choose" | "leave";
}

export default function CompaniesPage({ session, notice }: { readonly session: Session; readonly notice?: Message | undefined }) {
  const { user } = session;
  const texts = useTexts();
  const { t } = texts;
  const { online } = useOnline();
  // "Språk" is in the frame's user menu, but a change that runs when the tab comes here ends here.
  const { language } = usePersonActions();
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <OutsidePage wide>
      {!online && <OfflineBar text={t("companies.offline")} />}
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
        {t("companies.title")}
      </h1>
      {notice !== undefined && (
        <p role="status" className="flex items-start gap-2 rounded-lg bg-ok-tint p-3 text-ok-ink">
          <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0">{texts.text(notice)}</span>
        </p>
      )}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="min-w-0 text-muted-foreground wrap-anywhere">
          {user.name}, {user.email}
        </p>
        <Link to="/me" className="text-link underline-offset-4 hover:underline">
          {t("user-menu.nortfox-id")}
        </Link>
      </div>
      <LanguageLooks language={language} place="picker" />
      <LogoutButton />
      <Picker heading={heading} />
    </OutsidePage>
  );
}

/** The picker, whose rows choose a company and hold the menu that leaves it. */
function Picker({ heading }: { readonly heading: RefObject<HTMLHeadingElement | null> }) {
  const texts = useTexts();
  const { t } = texts;
  const go = useGo();
  const cache = useQueryClient();
  const { chose } = useSession();
  // Whether the page still shows: a choice that runs may end after the person has gone on to another page.
  const shows = useRef(false);
  useLayoutEffect(() => {
    shows.current = true;
    return () => {
      shows.current = false;
    };
  }, []);
  // The move to Startsida and the new session are one update: the router
  // moves in a transition, so the session alone would first render this
  // page again in the new company.
  const onChosen = useCallback(
    (chosen: Session) => {
      startTransition(() => {
        if (shows.current) {
          go("/");
        }
        chose(chosen);
      });
    },
    [go, chose],
  );
  const { choice, choose, change, owner } = useChoose("picker", onChosen);
  /** The person is not in the company any more: the tab keeps no choice of it, of any kind of list. */
  const forget = useCallback(
    (companyId: string) => {
      change(
        (one) => one.choice.companyId === companyId,
        () => undefined,
      );
    },
    [change],
  );
  const [left, setLeft] = useState<readonly LeftCompany[]>([]);
  // Whether the page confirms the last leave: no choice has started since.
  const [confirms, setConfirms] = useState(false);
  // How many leaves have started on the page; and the row whose leave the person chose last, where focus goes once that
  // leave has taken it away, with its place among them.
  const [leaves, setLeaves] = useState(0);
  const leftFrom = useRef<Pick<LeftCompany, "from" | "leave">>({ from: undefined, leave: 0 });
  // The session is read after each leave (leave.tsx): when the leave ended it, the login page follows.
  const onLeft = useCallback(
    (company: CompanySummary) => {
      const from = leftFrom.current;
      setLeft((was) => [...was, { company, ...from }]);
      setConfirms(true);
      forget(company.id);
      void cache.invalidateQueries({ queryKey: ["companies"] });
    },
    [cache, forget],
  );
  const { departure, leave } = useLeave(onLeft);
  // The row the person left from: a company can stand in both lists, and the failure of an action shows under its row alone.
  const [acted, setActed] = useState<Acted | undefined>(undefined);
  const startChoice = (companyId: string, at: string | undefined): boolean => {
    const started = choose(companyId, undefined, at);
    if (started) {
      setConfirms(false);
      setActed((was) => ({ ...was, last: "choose" }));
    }
    return started;
  };
  // How many choices started from a row, and not from "Försök igen": the picker shows each at its own row.
  const [picks, setPicks] = useState(0);
  const pick = (row: PickerRow) => {
    if (startChoice(row.choice.company.id, row.key)) {
      setPicks((was) => was + 1);
    }
  };
  const chooseFailure = choice?.failure !== undefined && (
    <RowFailure
      failure={choice.failure}
      busy={choice.running}
      failedText={t("companies.choose-failed")}
      refusalText={(code) => refusalTextOf(code, texts)}
      onRetry={() => {
        // The same choice as it was made, wherever its failure stands now, so the look stays while it runs.
        startChoice(choice.companyId, choice.at);
      }}
    />
  );
  const used: UsedRow | undefined =
    choice?.at === undefined
      ? undefined
      : {
          key: choice.at,
          companyId: choice.companyId,
          picks,
          failure: chooseFailure,
          onGone:
            !choice.running && choice.failure?.kind === "refused" && choice.failure.problem.code === "company-not-available"
              ? () => {
                  forget(choice.companyId);
                }
              : undefined,
          leaves,
        };
  const startLeave = (row: PickerRow, choseHere: boolean) => {
    if (leave(row.choice.company, row.key)) {
      leftFrom.current = { from: row, leave: leaves + 1 };
      setLeaves(leaves + 1);
      setActed((was) => ({ ...was, leave: row.key, last: "leave" }));
      if (choseHere) {
        // The leave takes the place of the choice's failure, also of one that is still to come.
        change(
          (one) => one.owner === owner,
          (one) => ({ ...one, replaced: true, choice: { ...one.choice, failure: undefined } }),
        );
      }
    }
  };
  const partsOf = (row: PickerRow, choseHere: boolean): RowParts => {
    const leftHere = acted?.leave === row.key;
    const departed = departure?.at === row.key ? departure : undefined;
    return {
      busy: choseHere && choice?.running === true,
      menu: (tabIndex) => (
        <RowMenu
          company={row.choice.company}
          running={departed?.running === true}
          tabIndex={tabIndex}
          onLeave={() => {
            startLeave(row, choseHere);
          }}
        />
      ),
      // The row's last action: a choice and a leave of the same row show the failure of the one that started last.
      under:
        choseHere && !(leftHere && acted.last === "leave")
          ? chooseFailure
          : departed?.failure !== undefined && (
              <RowFailure
                failure={departed.failure}
                busy={departed.running}
                failedText={t("companies.leave-failed")}
                refusalText={(code) => refusalTextOf(code, texts)}
                onRetry={() => {
                  startLeave(row, choseHere);
                }}
              />
            ),
    };
  };
  return <CompanyPicker heading={heading} onPick={pick} partsOf={partsOf} used={used} left={left} confirms={confirms} none={<p>{t("companies.none")}</p>} />;
}
