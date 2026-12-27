// SPDX-License-Identifier: AGPL-3.0-only

// What the page does with the profile that a change of the person's own data
// answers (plan 2.5, G9; issue #148): updateMe, confirmPersonalEmail and
// addPersonalIdentityNumber. The session takes the person, with no call, so
// the user menu and the greeting show a new name at once. It keeps its
// language, which "Språk" may have changed since. getMe's answer in the cache
// takes exactly the profile: a field that the profile lacks, such as a mobile
// number that was taken away or a change of the e-mail address that has
// ended, goes from it too, and what the profile does not hold, the linked
// accounts, the company, the membership and the permissions, stays.
//
// The profile is the whole person, as the server had them when it made the
// change, and the answer may come late. So what the page has got since the
// change was sent stays: another row's new value, a change of the address
// that has begun, or what another tab saved. `now` gives what the page has,
// useChange keeps it from before the change (verification/use-change.ts), and
// `takeProfile` takes from the profile only what the page still has as it was
// then. The page cannot tell which of two values is the later one, so it then
// asks the server, which useChange sees to.
//
// A read of getMe that runs may hold the person as they were, so it is
// cancelled, and made again: it may have been about to tell what another tab
// changed, and a section that waits for it would else wait for ever. The
// cache holds no answer to change when another tab's news has just emptied
// it: the page then shows the profile over what it showed last
// (shared/read-place.tsx) until the read answers, so the saved value stands
// beside its notice. The cache itself gets nothing: what the page showed last
// may be another company's, with that company's permissions.

import type { Me, Profile, Session, User } from "@nortfox/client";
import { hashKey } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef } from "react";
import { ME_QUERY_KEY, useSession } from "../../app/session.tsx";
import { useMeCache } from "../shared/me-cache.ts";
import type { ShowMeanwhile } from "../shared/read-place.tsx";

/** Every field of what a change answers, by the thing that it is a part of: the fields of one thing change together. */
type Things<T> = Readonly<Record<keyof T, string>>;

/** The type check fails on a field that the contract adds, until it stands here. The person has things of their own. */
const OF_PROFILE: Things<Omit<Profile, "user">> = { personalIdentityNumber: "pin", mobile: "mobile", twoStep: "two-step", emailChange: "e-mail change" };
/** A first name never stands with another change's last name. */
const OF_USER: Things<User> = { id: "id", number: "number", name: "name", firstName: "name", lastName: "name", email: "e-mail", language: "language" };

/** What the page has of the person: getMe's answer as it shows, and the session's person. */
export interface PersonHad {
  readonly me: Me;
  readonly user: User;
}

/** The person on the page, for the rows that change them. */
export interface PersonOnPage {
  /** What the page has now: useChange asks as it sends a change. */
  readonly now: () => PersonHad;
  /** Takes the profile that a change answered into the page, which had `had` before the change. */
  readonly takeProfile: (profile: Profile, had: PersonHad) => void;
}

/** The fields of `things`, each as `answer` has it, or as `now` has it when it is not what `had` has. */
function newest<T extends object>(things: Things<T>, now: T, had: T, answer: T): T {
  const of = (one: T, thing: string) => Object.fromEntries(Object.entries(one).filter(([field]) => (things as Readonly<Record<string, string>>)[field] === thing));
  const names = [...new Set(Object.values<string>(things))];
  return Object.assign({}, ...names.map((thing) => of(hashKey([of(now, thing)]) === hashKey([of(had, thing)]) ? answer : now, thing))) as T;
}

/** getMe's answer after a change that answered `profile`. */
function withProfile(me: Me, had: Me, profile: Profile): Me {
  const others = Object.fromEntries(Object.entries(me).filter(([field]) => !(field in OF_PROFILE))) as Omit<Me, keyof typeof OF_PROFILE>;
  return { ...others, ...newest<Omit<Profile, "user">>(OF_PROFILE, me, had, profile), user: newest(OF_USER, me.user, had.user, profile.user) };
}

/** The person on the page that shows `me` in `session`; `showMeanwhile` changes what it shows while the cache holds no answer. */
export function usePersonOnPage({ user }: Session, me: Me, showMeanwhile: ShowMeanwhile<Me>): PersonOnPage {
  const { userChanged } = useSession();
  const { now, readAgain } = useMeCache();
  const shown = useRef({ me, user });
  useLayoutEffect(() => {
    shown.current = { me, user };
  }, [me, user]);
  return useMemo(
    () => ({
      now: () => ({ me: now().getQueryData<Me>(ME_QUERY_KEY) ?? shown.current.me, user: shown.current.user }),
      takeProfile: (profile, had) => {
        userChanged(profile.user, (has) => newest(OF_USER, has, had.user, profile.user));
        const cache = now();
        const reads = cache.isFetching({ queryKey: ME_QUERY_KEY }) > 0;
        // Before the promise that it gives, the read is cancelled and the answer that it was to replace is back.
        void cache.cancelQueries({ queryKey: ME_QUERY_KEY });
        const known = cache.getQueryData<Me>(ME_QUERY_KEY);
        if (known === undefined) {
          showMeanwhile((shows) => withProfile(shows, had.me, profile));
        } else {
          cache.setQueryData<Me>(ME_QUERY_KEY, withProfile(known, had.me, profile));
        }
        if (reads) {
          void readAgain();
        }
      },
    }),
    [userChanged, now, readAgain, showMeanwhile],
  );
}
