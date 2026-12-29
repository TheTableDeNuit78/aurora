import type { AxiosResponse } from 'axios';
import type { ValidatedAxiosRequestConfig } from './validated-axios';

/**
 * A panel goes quiet now and then: the request has reached it, and its answer
 * takes a second and a half instead of 50 ms (8 sheets out of 160, measured on
 * 24 Dec 2026), whatever the title — asked again meanwhile, it answers at once
 * three times out of five. A sheet still unanswered after three times the
 * server's usual silence is therefore asked again, twice at most, and the first
 * answer wins (5-FICHE-SURVOL-UNE-SECONDE-DE-TROP-F1).
 *
 * The wait has no upper bound: a server that is always slow would otherwise get
 * every request twice for nothing. An answer that has begun is never doubled
 * either, however long it takes to arrive.
 *
 * The habits start anew at each launch. Until three answers tell them, the
 * quickest one does — the first also opens the connection, and one may have come
 * out of a silence — and never past a quarter of a second: at worst a slow server
 * gets a few of its first sheets asked twice
 * (5-FICHE-FOURNISSEUR-MUET-PREMIERES-FICHES-F6: 400 ms each time before).
 */
const MOST_REQUESTS = 3;
const SILENCES_KEPT = 20;
const SILENCES_NEEDED = 3;
const UNKNOWN_SERVER_WAIT_MS = 250;
const SHORTEST_WAIT_MS = 150;
/** A server that refuses to be asked twice is asked once, for this long. */
const ASKED_ONCE_MS = 60_000;

interface ServerHabits {
    /** How long its last answers took to begin, in ms. */
    silences: number[];
    askedOnceUntil: number;
}

const habitsByServer = new Map<string, ServerHabits>();

function habitsOf(server: string): ServerHabits {
    let habits = habitsByServer.get(server);
    if (!habits) {
        habits = { silences: [], askedOnceUntil: 0 };
        habitsByServer.set(server, habits);
    }
    return habits;
}

function waitBeforeAskingAgain({ silences }: ServerHabits): number {
    const threeTimes = (silence: number) =>
        Math.max(SHORTEST_WAIT_MS, 3 * silence);
    if (silences.length < SILENCES_NEEDED)
        return Math.min(
            UNKNOWN_SERVER_WAIT_MS,
            threeTimes(Math.min(...silences))
        );
    const sorted = [...silences].sort((a, b) => a - b);
    return threeTimes(sorted[Math.floor(sorted.length / 2)]);
}

export interface AskedAgainConfig extends ValidatedAxiosRequestConfig {
    signal: AbortSignal;
    /** For the whole of it, however many requests are sent. */
    timeout: number;
}

/**
 * Only for a short read that may be sent twice. `server` names what shares its
 * habits: the host, and what is asked of it.
 *
 * The first request keeps its say: its answer is returned whatever its status,
 * and when none answers, its error is the one thrown. A later one only counts
 * when it brings the answer.
 */
export function askAgainWhileSilent<T>(
    server: string,
    config: AskedAgainConfig,
    send: (config: ValidatedAxiosRequestConfig) => Promise<AxiosResponse<T>>
): Promise<AxiosResponse<T>> {
    const habits = habitsOf(server);
    const wait = waitBeforeAskingAgain(habits);
    const startedAt = Date.now();

    return new Promise((resolve, reject) => {
        const sent: AbortController[] = [];
        let waiting = 0;
        let settled = false;
        let firstError: unknown;
        let next: ReturnType<typeof setTimeout> | undefined;

        const settle = () => {
            settled = true;
            clearTimeout(next);
            for (const request of sent) request.abort();
        };

        const failed = (isFirst: boolean, error?: unknown) => {
            if (settled) return;
            clearTimeout(next);
            waiting -= 1;
            if (isFirst) firstError = error;
            else if (!config.signal.aborted)
                habits.askedOnceUntil = Date.now() + ASKED_ONCE_MS;
            if (waiting > 0) return;
            settle();
            reject(firstError);
        };

        const ask = () => {
            const own = new AbortController();
            const isFirst = sent.push(own) === 1;
            const sentAt = Date.now();
            let begun = false;
            const answerBegins = () => {
                if (begun || settled) return;
                begun = true;
                clearTimeout(next);
                habits.silences.push(Date.now() - sentAt);
                if (habits.silences.length > SILENCES_KEPT)
                    habits.silences.shift();
            };

            waiting += 1;
            send({
                ...config,
                signal: AbortSignal.any([config.signal, own.signal]),
                timeout: config.timeout - (sentAt - startedAt),
                onDownloadProgress: answerBegins,
            }).then(
                (response) => {
                    if (settled) return;
                    answerBegins();
                    if (!isFirst && response.status >= 400) {
                        failed(false);
                        return;
                    }
                    settle();
                    resolve(response);
                },
                (error: unknown) => failed(isFirst, error)
            );
            if (sent.length < MOST_REQUESTS && sentAt >= habits.askedOnceUntil)
                next = setTimeout(ask, wait);
        };

        ask();
    });
}
