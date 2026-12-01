// SPDX-License-Identifier: AGPL-3.0-only

import type { Handler } from "../../api/operation.ts";
import { createApiTokenHandler, listApiTokensHandler, revokeApiTokenHandler } from "./api-tokens.ts";
import { listConsentsHandler, revokeConsentHandler } from "./consents.ts";

/** The handlers of the API tokens and of the MCP clients' consents. */
export const tokenHandlers: readonly Handler[] = [createApiTokenHandler, listApiTokensHandler, revokeApiTokenHandler, listConsentsHandler, revokeConsentHandler];
