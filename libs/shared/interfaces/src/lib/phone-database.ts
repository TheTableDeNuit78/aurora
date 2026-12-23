import type { ElectronBridgeDbOperationEvent } from './electron-api.interface';

/**
 * What the page of the phone's app says to the worker of its database (4.12,
 * `apps/electron-backend/build-phone-worker.js`), and what it hears back: the
 * PC's own requests, by their names there, with the same arguments.
 */
export interface PhoneDatabaseQuestion {
    readonly id: number;
    readonly channel: string;
    readonly args: readonly unknown[];
}

export type PhoneDatabaseMessage =
    | { readonly id: number; readonly result: unknown }
    | {
          readonly id: number;
          readonly error: { readonly name: string; readonly message: string };
      }
    /** How a long operation goes on, for whoever listens. */
    | { readonly event: ElectronBridgeDbOperationEvent };

/**
 * `dbGetContent` asks for `DB_GET_CONTENT`: the rule of every database name of
 * the PC's bridge (`main.preload.spec.ts` holds them to it).
 */
export function databaseChannel(method: string): string {
    return method.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase();
}
