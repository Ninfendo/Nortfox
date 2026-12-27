// SPDX-License-Identifier: AGPL-3.0-only

// The compatible surface's route table (plan 2.3): each established method
// and path that NortFox serves, with the registry operation it calls.
// Slice 2e has two operations that the established API also has (plan
// 2.19): the company read and the user read. Each later slice adds the rows
// of its endpoints. The table holds no test-only row: a test passes its own
// through the app's options (plan D44).

import { companyInformationRoute } from "./endpoints/company-information.ts";
import { meRoute } from "./endpoints/me.ts";
import type { CompatibleRoute } from "./route.ts";

export const COMPATIBLE_ROUTES: readonly CompatibleRoute[] = [companyInformationRoute, meRoute];
