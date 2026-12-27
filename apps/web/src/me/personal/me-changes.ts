// SPDX-License-Identifier: AGPL-3.0-only

// What the page does with the profile that a change of the person's own data
// answers (plan 2.5, G9; issue #148): updateMe, confirmPersonalEmail and
// addPersonalIdentityNumber. The session takes the person, with no call, so
// the user menu and the greeting show a new name at once. It keeps its
// language, which "Språk" may have changed since. getMe's answer in
// the cache takes exactly the profile: a field that the profile lacks, such
// as a mobile number that was taken away or a change of the e-mail address
// that has ended, goes from it too, and what the profile does not hold, the
// linked accounts, the company, the membership and the permissions, stays. A
// read of getMe that runs began before the change, and may hold the person
// as they were, so it is cancelled. When the cache then holds no answer to
// change, since another tab's news has just emptied it, getMe is read again:
// else the section would wait for ever for the read that was cancelled.
// Until it answers, the page shows the profile over what it showed last
// (shared/read-place.tsx), so the saved value stands beside its notice. The
// cache itself gets nothing: what the page showed last may be another
// company's, with that company's permissions.

import type { Me, Profile } from "@nortfox/client";
import { useCallback } from "react";
import { ME_QUERY_KEY, useSession } from "../../app/session.tsx";
import { useMeCache } from "../shared/me-cache.ts";
import type { ShowMeanwhile } from "../shared/read-place.tsx";

/** Every field of a profile. The type check fails on one that the contract adds, until it stands here. */
const PROFILE_FIELDS: Readonly<Record<keyof Profile, true>> = { user: true, personalIdentityNumber: true, mobile: true, twoStep: true, emailChange: true };

/** getMe's answer after a change that answered `profile`. */
function withProfile(me: Me, profile: Profile): Me {
  const others = Object.fromEntries(Object.entries(me).filter(([field]) => !(field in PROFILE_FIELDS))) as Omit<Me, keyof Profile>;
  return { ...others, ...profile };
}

/** Takes the profile that a change answered into the page. */
export type TakeProfile = (profile: Profile) => void;

/** Takes a profile into the session and the cache; `showMeanwhile` changes what the page shows while the cache holds no answer. */
export function useTakeProfile(showMeanwhile: ShowMeanwhile<Me>): TakeProfile {
  const { userChanged } = useSession();
  const { now, readAgain } = useMeCache();
  return useCallback(
    (profile: Profile) => {
      userChanged(profile.user);
      const cache = now();
      // Before the promise that it gives, the read is cancelled and the answer that it was to replace is back.
      void cache.cancelQueries({ queryKey: ME_QUERY_KEY });
      const me = cache.getQueryData<Me>(ME_QUERY_KEY);
      if (me === undefined) {
        showMeanwhile((shown) => withProfile(shown, profile));
        readAgain();
      } else {
        cache.setQueryData<Me>(ME_QUERY_KEY, withProfile(me, profile));
      }
    },
    [userChanged, now, readAgain, showMeanwhile],
  );
}
