// SPDX-License-Identifier: AGPL-3.0-only

// What the pages of /me tell the person of a change that they made, such as
// "Namnet är sparat." (docs/design/rules.md, section 8; plan G25; issue
// #148): one polite status that stays on the page (profile-layout.tsx), so a
// screen reader reads the text that comes into it, also when the same text
// comes again. An open dialog hides the page behind it from a screen reader,
// but not what has aria-live, whose value a status has without saying it: so
// the status says it, and a notice is read also when it comes while a dialog
// is open or closes. A notice goes when the next one comes, and when the
// person moves to another section after it has shown. One that is said while
// no section shows waits for the section that shows next. The link page has no
// status, but what became of its link waits elsewhere, since Kopplade konton
// says it (oidc/way-back.tsx). A notice waits in the page's memory alone,
// never in the history's state, and goes with the person and when they leave
// /me. One that comes after that is said nowhere, and who says it hears so: a
// card of Säkerhet then says it at the next visit (security/card.tsx). The
// language's own confirmation is LanguageLooks' (app/language-looks.tsx).

import type { AnyTextKey, Message } from "@nortfox/i18n";
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { useMeTexts } from "../texts.ts";
import { useClosed } from "../verification/use-change.ts";

/** What was told last: its words, in no language yet, its number, and the section where it has shown. */
interface Notice {
  readonly words: Message<AnyTextKey>;
  readonly number: number;
  readonly at: string | undefined;
}

interface Notices {
  readonly notice: Notice | undefined;
  /** Says it, and whether a page of /me is there to say it: the person may have left them all. */
  readonly say: (words: Message<AnyTextKey>) => boolean;
  /** A section shows, with its status: a notice that another section has shown goes. */
  readonly shownAt: (section: string) => void;
}

const NoticesContext = createContext<Notices | undefined>(undefined);

function useAll(): Notices {
  const notices = useContext(NoticesContext);
  if (notices === undefined) {
    throw new Error("useNotices needs a NoticesProvider.");
  }
  return notices;
}

/** Holds the notice of the pages that it stands around. */
export function NoticesProvider({ children }: { readonly children: ReactNode }) {
  const [notice, setNotice] = useState<Notice | undefined>(undefined);
  const closed = useClosed();
  const say = useCallback(
    (words: Message<AnyTextKey>) => {
      if (closed()) {
        return false;
      }
      setNotice((before) => ({ words, number: (before?.number ?? 0) + 1, at: undefined }));
      return true;
    },
    [closed],
  );
  const shownAt = useCallback((section: string) => {
    setNotice((before) => (before === undefined || before.at === section ? before : before.at === undefined ? { ...before, at: section } : undefined));
  }, []);
  const notices = useMemo(() => ({ notice, say, shownAt }), [notice, say, shownAt]);
  return <NoticesContext value={notices}>{children}</NoticesContext>;
}

/** Tells the person what a change did. */
export function useNotices(): Pick<Notices, "say"> {
  return useAll();
}

/** The one status of the page's notices, in the section that shows. */
export function NoticeRegion({ section }: { readonly section: string }) {
  const texts = useMeTexts();
  const { notice, shownAt } = useAll();
  // Before the page paints: a notice that another section has shown goes.
  useLayoutEffect(() => {
    shownAt(section);
  }, [shownAt, section, notice]);
  return (
    <p role="status" aria-live="polite" className="text-sm empty:sr-only">
      {notice !== undefined && (notice.at ?? section) === section && <span key={notice.number}>{texts.text(notice.words)}</span>}
    </p>
  );
}
