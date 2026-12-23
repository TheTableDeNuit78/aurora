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
}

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
): PhoneSqlAsk {
    return (sql, params, inside) => {
        const request = new Request();
        request.open('POST', PHONE_BASE, false);
        request.send(
            JSON.stringify({ w: worker, t: inside, s: sql, p: params })
        );
        if (request.status !== 200) {
            throw new PhoneBaseError(
                whyRefused(request.responseText, request.status)
            );
        }
        return JSON.parse(request.responseText) as PhoneSqlAnswer;
    };
}
