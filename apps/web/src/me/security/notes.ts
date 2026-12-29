// SPDX-License-Identifier: AGPL-3.0-only

// What a card of Säkerhet keeps of a person that must outlive it: that a call
// of theirs runs, or that a password, a code or an app of theirs may have
// stopped working (docs/design/screens/profile.md, section 2). No read of the
// server's tells the second, and the person may close the card's dialog, go to
// another section, leave /me or be signed out before the page knows. So it is
// kept by the person's user id, in the page's memory alone and with nothing of
// a secret, until the page is loaded anew. Another person who signs in in the
// tab hears nothing of it. What a change did that the person had left /me too
// early to hear is kept in the same way, by its card (card.tsx).

import { useSyncExternalStore } from "react";

/** One thing that the page keeps of each person, or nothing. */
export interface Notes<T> {
  readonly of: (person: string) => T | undefined;
  /** Keeps it of the person, or nothing more with undefined, and says whether a card that shows it is on the page. */
  readonly note: (person: string, what: T | undefined) => boolean;
  readonly subscribe: (changed: () => void) => () => void;
}

const all = new Set<Map<string, unknown>>();

export function notes<T>(): Notes<T> {
  const kept = new Map<string, T>();
  const cards = new Set<() => void>();
  all.add(kept);
  return {
    of: (person) => kept.get(person),
    note: (person, what) => {
      if (what === undefined) {
        kept.delete(person);
      } else {
        kept.set(person, what);
      }
      for (const changed of cards) {
        changed();
      }
      return cards.size > 0;
    },
    subscribe: (changed) => {
      cards.add(changed);
      return () => {
        cards.delete(changed);
      };
    },
  };
}

/** What is kept of the person now, for a card, which is drawn again as that changes. */
export function useNoted<T>({ of, subscribe }: Notes<T>, person: string): T | undefined {
  return useSyncExternalStore(subscribe, () => of(person));
}

/** The tests of a file share one load of the page: the next one starts with nothing kept. The app never calls it. */
export function forgetNotes(): void {
  for (const kept of all) {
    kept.clear();
  }
}
