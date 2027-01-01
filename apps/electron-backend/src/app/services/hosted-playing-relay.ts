import {
    AURORA_ELSEWHERE_LOST_GLOBAL,
    AURORA_ELSEWHERE_PLAYING_EVENT,
    AURORA_ELSEWHERE_PLAYING_GLOBAL,
    AURORA_ELSEWHERE_SEEN_GLOBAL,
    AURORA_ELSEWHERE_STOPPED_GLOBAL,
    AURORA_PLAYING_EXCEPT_QUERY,
    AURORA_PLAYING_PATH,
    AURORA_PLAYING_PC_DEVICE,
    hearOthersSeen,
    HOSTED_MIRROR_HEADER,
    parseAuroraPlayingStopped,
    parseAuroraPlayingUrls,
    type AuroraElsewhereStop,
    type AuroraOthersSeen,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_PHONE_FILM_GLOBAL,
    parseAuroraPhoneFilm,
    type AuroraPhoneFilm,
} from '@iptvnator/shared/interfaces/aurora-playing-film';
import { noteReading } from './streams-let-go';

/**
 * T3, step 5 (« le téléphone lit »), the PC's side: when the phone tells its
 * server what it reads (each change, then every 15 s), the server says so
 * (`changed`) and this relay reads it back and sets it in the page, where
 * `PlayingAnywhereService` hands it on (the downloads' pause).
 * C407 D: with what the phone SAID it stopped, set on the PC's clock — the
 * provider keeps its place ~5 min, which « Compte plein » counts as its own.
 * 3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1: and which of its streams hold no place.
 * And who it saw on an account this evening (`aurora-others-seen.ts`).
 * Idea 174, the other way: and the film it plays, for « Sur ton téléphone ».
 * The mobile app, 5.1: and what his devices say by his backup (`beside`). The
 * phone's app goes by no server, a phone on the PC's page by no backup: the
 * same thing never comes by both.
 */

/** After a failed read: try again in 5 s. */
export const PLAYING_RELAY_RETRY_MS = 5_000;
/** Read again just after the first report expires on the server. */
const AFTER_EXPIRY_MS = 250;

export interface PlayingRelaySession {
    apiUrl: string;
    code: string;
    instanceId?: string;
}

export interface PlayingRelayPage {
    executeJavaScript(code: string): Promise<unknown>;
}

export interface PlayingRelayDeps {
    session(): PlayingRelaySession | undefined;
    /** The page told what the phone reads; none: nothing to set yet. */
    page(): PlayingRelayPage | null;
    /** Said by his backup (`pc-live.ts`): another object at each change. */
    beside?(): Elsewhere;
    log(message: string): void;
    fetch?: typeof fetch;
    now?: () => number;
    setTimer?: (run: () => void, ms: number) => unknown;
    clearTimer?: (timer: unknown) => void;
}

export interface PlayingRelay {
    /** The phone wrote: read again (one read at a time, the last wins). */
    refresh(): Promise<void>;
    /** The server stops: the page forgets the phone. */
    stop(): Promise<void>;
}

/** What the phone reads, said it stopped, and plays, as the page has it. */
export interface Elsewhere {
    readonly urls: readonly string[];
    readonly stops: readonly AuroraElsewhereStop[];
    readonly lost: readonly string[];
    readonly film: AuroraPhoneFilm | null;
    readonly seen: readonly AuroraOthersSeen[];
}

export const NOTHING_ELSEWHERE: Elsewhere = {
    urls: [],
    stops: [],
    lost: [],
    film: null,
    seen: [],
};
const together = (a: Elsewhere, b: Elsewhere): Elsewhere => ({
    urls: [...a.urls, ...b.urls],
    stops: [...a.stops, ...b.stops],
    lost: [...a.lost, ...b.lost],
    film: a.film ?? b.film,
    seen: [...a.seen, ...b.seen],
});
const isNothing = ({ urls, stops, film, seen }: Elsewhere) =>
    !urls.length && !stops.length && !film && !seen.length;

/** The script that sets what the phone reads, and said it stopped, in the page. */
export function elsewherePlayingScript(
    urls: readonly string[],
    stops: readonly AuroraElsewhereStop[],
    lost: readonly string[] = [],
    film: AuroraPhoneFilm | null = null,
    seen: readonly AuroraOthersSeen[] = []
): string {
    return `(() => { window[${JSON.stringify(AURORA_ELSEWHERE_PLAYING_GLOBAL)}] = ${JSON.stringify(urls)}; window[${JSON.stringify(AURORA_ELSEWHERE_STOPPED_GLOBAL)}] = ${JSON.stringify(stops)}; window[${JSON.stringify(AURORA_ELSEWHERE_LOST_GLOBAL)}] = ${JSON.stringify(lost)}; window[${JSON.stringify(AURORA_ELSEWHERE_SEEN_GLOBAL)}] = ${JSON.stringify(seen)}; window[${JSON.stringify(AURORA_PHONE_FILM_GLOBAL)}] = ${JSON.stringify(film)}; window.dispatchEvent(new CustomEvent(${JSON.stringify(AURORA_ELSEWHERE_PLAYING_EVENT)})); })()`;
}

export function createPlayingRelay(deps: PlayingRelayDeps): PlayingRelay {
    const now = deps.now ?? Date.now;
    const setTimer =
        deps.setTimer ??
        ((run: () => void, ms: number) => {
            const timer = setTimeout(run, ms);
            timer.unref?.();
            return timer;
        });
    const clearTimer =
        deps.clearTimer ??
        ((timer: unknown) =>
            clearTimeout(timer as ReturnType<typeof setTimeout>));
    const besideNow = () => deps.beside?.() ?? NOTHING_ELSEWHERE;
    /** What the server said last. */
    let own = NOTHING_ELSEWHERE;
    let beside = NOTHING_ELSEWHERE;
    let shown = NOTHING_ELSEWHERE;
    let knownUntil = 0;
    let timer: unknown;
    let generation = 0;
    let running: Promise<void> | null = null;
    let again = false;

    const schedule = (ms: number | null) => {
        if (timer !== undefined) clearTimer(timer);
        timer = undefined;
        if (ms === null) return;
        timer = setTimer(() => {
            timer = undefined;
            void relay.refresh();
        }, ms);
    };

    const show = async (gen: number) => {
        if (gen !== generation) return;
        beside = besideNow();
        const next = together(own, beside);
        // Cut there for somebody else, a film holds no place.
        noteReading(
            'phone',
            next.urls.filter((url) => !next.lost.includes(url))
        );
        // Empty twice: nothing to say. Not empty: said again each time, so a
        // page loaded since (a reload, the window made again) has it too.
        if (isNothing(next) && isNothing(shown)) return;
        const page = deps.page();
        if (!page) return;
        await page.executeJavaScript(
            elsewherePlayingScript(
                next.urls,
                next.stops,
                next.lost,
                next.film,
                next.seen
            )
        );
        shown = next;
    };

    const read = async (
        session: PlayingRelaySession & { instanceId: string }
    ) => {
        // Without the PC's own stops (C407 D): its page counts them itself.
        const response = await (deps.fetch ?? fetch)(
            `${session.apiUrl}${AURORA_PLAYING_PATH}?${AURORA_PLAYING_EXCEPT_QUERY}=${AURORA_PLAYING_PC_DEVICE}`,
            {
                headers: {
                    Authorization: `Bearer ${session.code}`,
                    'x-iptvnator-instance-id': session.instanceId,
                    [HOSTED_MIRROR_HEADER]: '1',
                },
                redirect: 'error',
                signal: AbortSignal.timeout(10_000),
            }
        );
        if (!response.ok) throw new Error(`phone playing: ${response.status}`);
        const body = (await response.json()) as {
            urls?: unknown;
            lost?: unknown;
            expiresInMs?: unknown;
            stopped?: unknown;
            othersSeen?: unknown;
            phoneFilm?: unknown;
        } | null;
        const expiresInMs =
            typeof body?.expiresInMs === 'number' &&
            Number.isFinite(body.expiresInMs) &&
            body.expiresInMs >= 0
                ? body.expiresInMs
                : null;
        // « How long ago » on the server's clock → « when » on the page's,
        // the PC's: one clock judges them there (`elsewhereStoppedWithin`).
        const at = now();
        const stops = parseAuroraPlayingStopped(body?.stopped).map(
            ({ url, agoMs }) => ({ url, at: at - agoMs })
        );
        return {
            urls: parseAuroraPlayingUrls(body?.urls),
            lost: parseAuroraPlayingUrls(body?.lost),
            seen: hearOthersSeen(body?.othersSeen, at),
            stops,
            film: parseAuroraPhoneFilm(body?.phoneFilm),
            expiresInMs,
        };
    };

    const pass = async () => {
        const gen = generation;
        const session = deps.session();
        if (!session?.instanceId) {
            schedule(null);
            knownUntil = 0;
            own = NOTHING_ELSEWHERE;
            await show(gen);
            return;
        }
        try {
            const state = await read({
                ...session,
                instanceId: session.instanceId,
            });
            if (gen !== generation) return;
            own = state;
            knownUntil =
                state.expiresInMs === null ? 0 : now() + state.expiresInMs;
            await show(gen);
            schedule(
                state.expiresInMs === null
                    ? null
                    : state.expiresInMs + AFTER_EXPIRY_MS
            );
        } catch (error) {
            if (gen !== generation) return;
            deps.log(
                `[hosted-playing] ${(error as Error)?.message ?? String(error)}`
            );
            // What was read stays until it would have expired anyway; the
            // stops and who it saw too, the page judging their age (C407 D).
            const { urls, film, stops, seen } = own;
            const ran = now() >= knownUntil && (urls.length > 0 || !!film);
            if (ran) own = { ...NOTHING_ELSEWHERE, stops, seen };
            if (ran || beside !== besideNow())
                await show(gen).catch(() => undefined);
            schedule(PLAYING_RELAY_RETRY_MS);
        }
    };

    const relay: PlayingRelay = {
        refresh() {
            if (running) {
                again = true;
                return running;
            }
            running = (async () => {
                try {
                    do {
                        again = false;
                        await pass();
                    } while (again);
                } finally {
                    running = null;
                }
            })();
            return running;
        },
        async stop() {
            generation++;
            again = false;
            schedule(null);
            knownUntil = 0;
            own = NOTHING_ELSEWHERE;
            await show(generation).catch(() => undefined);
        },
    };
    return relay;
}
