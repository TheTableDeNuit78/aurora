import {
    databaseArguments,
    databaseChannel,
    PHONE_DATABASE_REQUESTS,
    type ElectronBridgeDbOperationEvent,
    type PhoneDatabaseMessage,
    type PhoneDatabaseQuestion,
} from '@iptvnator/shared/interfaces';
import type { PageDatabase } from './page-database';

/** What the phone has of the PC's bridge, under the same names. */
export type PhonePageDatabase = Required<
    Pick<
        PageDatabase,
        (typeof PHONE_DATABASE_REQUESTS)[number] | 'onDbOperationEvent'
    >
>;

interface Waiting {
    readonly resolve: (result: unknown) => void;
    readonly reject: (error: Error) => void;
}

/**
 * The database of the phone's app, for its page (4.12): each request goes to
 * the worker that `build-phone-worker.js` makes, started by the first one. A
 * worker that falls refuses all that waited, and the next request starts
 * another: the app undoes what the first had left half written.
 *
 * Nothing opens it yet: the accounts and the favourites that the phone already
 * keeps must be moved into it first.
 */
export function openPhoneDatabase(
    start = (): Worker => new Worker('/phone-base.worker.js')
): PhonePageDatabase {
    const waiting = new Map<number, Waiting>();
    const listeners = new Set<
        (event: ElectronBridgeDbOperationEvent) => void
    >();
    let worker: Worker | undefined;
    let asked = 0;

    const hear = (message: PhoneDatabaseMessage): void => {
        if ('event' in message) {
            listeners.forEach((listener) => listener(message.event));
            return;
        }
        const request = waiting.get(message.id);
        waiting.delete(message.id);
        // Its name is kept: an import that was stopped is not a failure.
        if ('error' in message)
            request?.reject(Object.assign(new Error(), message.error));
        else request?.resolve(message.result);
    };

    const running = (): Worker => {
        if (worker) return worker;
        const started = start();
        started.onmessage = ({ data }) => hear(data);
        // No message when its file did not load.
        started.onerror = ({ message }) => {
            started.terminate();
            worker = undefined;
            const fallen = [...waiting.values()];
            waiting.clear();
            const error = new Error(message || 'The database did not start');
            fallen.forEach(({ reject }) => reject(error));
        };
        worker = started;
        return started;
    };

    const ask = (channel: string, args: readonly unknown[]) =>
        new Promise<unknown>((resolve, reject) => {
            const question: PhoneDatabaseQuestion = {
                id: ++asked,
                channel,
                args,
            };
            running().postMessage(question);
            waiting.set(question.id, { resolve, reject });
        });

    const requests: Record<string, unknown> = {};
    for (const method of PHONE_DATABASE_REQUESTS)
        requests[method] = (...args: unknown[]) =>
            ask(databaseChannel(method), databaseArguments(method, args));

    return {
        ...(requests as Omit<PhonePageDatabase, 'onDbOperationEvent'>),
        onDbOperationEvent: (listener) => {
            listeners.add(listener);
            return () => void listeners.delete(listener);
        },
    };
}
