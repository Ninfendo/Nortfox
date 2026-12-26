// SPDX-License-Identifier: AGPL-3.0-only

// BankID on the login page (issue #153, section 9; docs/design/screens/
// login.md, section 4), which takes the place of the sign-in buttons and the
// form when the person chooses it: the heading, and under it the BankID view
// (bankid-view.tsx). That view, with its words and the drawing of QR codes,
// is a file of its own, since the web app's first file has a budget; it loads
// here, and not before. The heading has the focus from the press on, and
// stays the same when the view comes; the view gives it other words while
// its password step shows. Until the view comes a skeleton shows.
//
// When the file does not load, the page stays: the failure shows in the card,
// with "Försök igen" and "Avbryt", so the person can sign in another way.
// "Försök igen" loads the file once more. After an upgrade the old file is
// gone for good, and some browsers keep what an import failed with, so when
// the second try fails too the page reloads, once (app/chunk-reload.tsx), and
// the look stays when it may not.

import { Button } from "@nortfox/ui";
import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { loadQuietly, reloadsForLook } from "../app/chunk-reload.tsx";
import { ServerFailed } from "../app/failure.tsx";
import { Loading } from "../app/loading.tsx";
import { useTexts } from "../app/texts.tsx";
import { FocusedHeading } from "../shared/focused-heading.tsx";

export interface BankIdLoginProps {
  readonly online: boolean;
  /** A call failed while the browser says it is offline. */
  readonly onOffline: () => void;
  /** The browser has its session: the page reads it, and goes on. */
  readonly onSignedIn: () => Promise<void>;
  /** "Avbryt": the login page takes the card back. */
  readonly onLeave: () => void;
}

export interface BankIdViewProps extends BankIdLoginProps {
  /** A new order has taken the place of a message that had the focus: the heading takes it. */
  readonly onAnew: () => void;
  /** The card's heading, while the view shows a step that has one of its own; none gives the view's. */
  readonly onTitle: (title: string | undefined) => void;
}

/** What the view's file gives. */
interface BankIdFile {
  readonly BankIdView: ComponentType<BankIdViewProps>;
}

/** Where the view comes from: a code-split file. A test replaces `load`. */
export const bankIdFile: { load: () => Promise<BankIdFile> } = {
  load: () => import("./bankid-view.tsx"),
};

export function BankIdLogin(props: BankIdLoginProps) {
  const { t } = useTexts();
  const [file, setFile] = useState<BankIdFile | undefined>(undefined);
  // How many times the file has been asked for after the first, and the last of these that failed, if any did.
  const [asked, setAsked] = useState(0);
  const [failed, setFailed] = useState<number | undefined>(undefined);
  // Another number each time that the heading takes the focus anew.
  const [entry, setEntry] = useState(0);
  const [title, setTitle] = useState<string | undefined>(undefined);
  const look = useRef<HTMLDivElement>(null);
  const anew = useCallback(() => {
    setEntry((times) => times + 1);
  }, []);
  useEffect(() => {
    let gone = false;
    const again = () => {
      setAsked((times) => times + 1);
    };
    void loadQuietly(() => bankIdFile.load()).then((loaded) => {
      if (gone) {
        return;
      }
      if (loaded !== undefined) {
        setFile(loaded);
        // The failure's "Försök igen" had the focus, and has gone.
        if (asked > 0) {
          anew();
        }
      } else if (asked === 0 || !navigator.onLine || !reloadsForLook(again)) {
        setFailed(asked);
      }
    });
    return () => {
      gone = true;
    };
  }, [asked, anew]);
  useEffect(() => {
    look.current?.focus();
  }, [failed]);
  return (
    <>
      <FocusedHeading key={entry} level={1} text={title ?? t("login.with-bankid")} />
      {file !== undefined ? (
        <file.BankIdView {...props} onAnew={anew} onTitle={setTitle} />
      ) : failed === undefined ? (
        <div aria-busy>
          <Loading />
        </div>
      ) : (
        <>
          <ServerFailed
            ref={look}
            text={t("app.page-failed")}
            busy={failed !== asked}
            onRetry={() => {
              setAsked(asked + 1);
            }}
          />
          <Button type="button" variant="outline" className="h-10 w-full" onClick={props.onLeave}>
            {t("outside.cancel")}
          </Button>
        </>
      )}
    </>
  );
}
