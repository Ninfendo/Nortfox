// SPDX-License-Identifier: AGPL-3.0-only

import type { Handler } from "../../api/operation.ts";
import { createClientHandler, deleteClientHandler, getClientHandler, listClientsHandler, rotateClientSecretHandler, updateClientHandler } from "./clients.ts";

/** The handlers of the compatible API's clients. */
export const clientHandlers: readonly Handler[] = [createClientHandler, listClientsHandler, getClientHandler, updateClientHandler, rotateClientSecretHandler, deleteClientHandler];
