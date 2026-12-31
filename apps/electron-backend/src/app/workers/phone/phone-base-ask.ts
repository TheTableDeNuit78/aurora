import { isTransientDatabaseError } from '@iptvnator/shared/database';
import type { PhoneSqlAnswer, PhoneSqlAsk } from './phone-sqlite';

/** The page's own request, waited for: a worker may, the screen never does. */
interface WaitedRequest {
    open(method: 'POST', url: string, later: false): void;
    send(body: string): void;
    readonly status: number;
    readonly responseText: string;
}
declare const XMLHttpRequest: new () => WaitedRequest;

const PHONE_BASE = '/api/base';

/** SQLite's own words: the operations read them (« duplicate column name »). */
class PhoneBaseError extends Error {
    override readonly name = 'SqliteError';

    constructor(
        message: string,
        readonly status: number
    ) {
        super(message);
    }
}

/** A full disk, a page that slept, an app that is gone: the base is whole. */
export function saysNothingOfTheBase(error: unknown): boolean {
    return (
        !(error instanceof PhoneBaseError) ||
        error.status !== 500 ||
        isTransientDatabaseError(error)
    );
}

export type PhoneBaseAsk = PhoneSqlAsk & {
    /** The file goes; the next statement starts an empty one (4.17). */
    anew(): void;
};

function whyRefused(text: string, status: number): string {
    try {
        const { message } = JSON.parse(text) as { message?: unknown };
        if (typeof message === 'string') return message;
    } catch {
        /* not the database's own answer */
    }
    return `The phone's database did not answer (${status})`;
}

/**
 * One statement to the app's server (PhoneBase.java). The page's cookie goes
 * with it, as with every request of the page. `w` tells one worker from the
 * one of a page that died: only the living one goes on with its transaction.
 */
export function phoneBaseAsk(
    worker: string = crypto.randomUUID(),
    Request = XMLHttpRequest
): PhoneBaseAsk {
    const question = (asked: object): PhoneSqlAnswer => {
        const request = new Request();
        request.open('POST', PHONE_BASE, false);
        request.send(JSON.stringify({ w: worker, ...asked }));
        if (request.status !== 200) {
            throw new PhoneBaseError(
                whyRefused(request.responseText, request.status),
                request.status
            );
        }
        return JSON.parse(request.responseText) as PhoneSqlAnswer;
    };
    const statement: PhoneSqlAsk = (sql, params, inside) =>
        question({ t: inside, s: sql, p: params });
    return Object.assign(statement, {
        anew: () => void question({ anew: true }),
    });
}
