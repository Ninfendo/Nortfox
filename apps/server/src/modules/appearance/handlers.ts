// SPDX-License-Identifier: AGPL-3.0-only

import type { Handler } from "../../api/operation.ts";
import { getAppearanceCatalogueHandler } from "./catalogue.ts";
import { getMyAppearanceHandler, resetMyAppearanceHandler, updateMyAppearanceHandler } from "./my-appearance.ts";

/** The handlers of a person's appearance and of its catalogue. */
export const appearanceHandlers: readonly Handler[] = [getMyAppearanceHandler, updateMyAppearanceHandler, resetMyAppearanceHandler, getAppearanceCatalogueHandler];
