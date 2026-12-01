// SPDX-License-Identifier: AGPL-3.0-only

import type { Handler } from "../../api/operation.ts";
import { approveAuthorizationRequestHandler, denyAuthorizationRequestHandler, getAuthorizationRequestHandler } from "./authorization-step.ts";

/** The handlers of the person's step of the MCP login. */
export const oauthHandlers: readonly Handler[] = [getAuthorizationRequestHandler, approveAuthorizationRequestHandler, denyAuthorizationRequestHandler];
