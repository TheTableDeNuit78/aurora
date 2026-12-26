import { effect, untracked, type Injector, type Signal } from '@angular/core';
import {
    AURORA_PLAYING_DEVICE_KEY,
    AURORA_PLAYING_DEVICE_PATTERN,
    AURORA_PLAYING_MAX_STREAMS,
    AURORA_PLAYING_PC_DEVICE,
    AURORA_PLAYING_RENEW_MS,
    createRandomId,
    parseAuroraPlayingUrls,
    sayOthersSeen,
    type AuroraOthersSeen,
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import type { AuroraPlayingFilm } from '@iptvnator/shared/interfaces/aurora-playing-film';
import { listenForPc } from './aurora-phone-film';

/**
 * T3, step 5 (« le téléphone lit »), the phone's side: what its players read
 * goes to the PC's server at once — when the page opens, and at each change —,
 * then again every 15 s while it reads, so the PC's downloads wait as long
 * as the phone reads; « nothing » when it stops. A phone that dies or leaves
 * the house says nothing more: the server forgets it after 45 s. Its name
 * lives in the interfaces (C407 D): the phone's read of its PC's stops
 * leaves its own out by it. Idea 174: and the film its player holds open,
 * which its PC may go on with (`listenForPc`). And who this phone saw on an
 * account this evening, reading or not (`aurora-others-seen.ts`).
 */
export { AURORA_PLAYING_DEVICE_KEY };

export interface AuroraPlayingReportDeps {
    storage: Storage;
    request(request: SourceServerRequest): Promise<SourceServerResponse>;
    /** The server the phone is joined to; none: nothing to tell yet. */
    instanceId(): string | null | undefined;
    /** What this page's players read (`PlayingStreamsService.playingNow`). */
    playingNow: Signal<readonly string[]>;
    /** Of those, what holds no place (3R-TEL-PLACE-PERDUE-DITE-AU-PC-F1). */
    withoutPlaceNow: Signal<readonly string[]>;
    /** Who this phone saw itself (`SeenThisEveningService.seenHere`). */
    seenHere: Signal<readonly AuroraOthersSeen[]>;
    /** The film its player holds open, read or not (idea 174). */
    filmNow: Signal<AuroraPlayingFilm | null>;
    injector: Injector;
}

/**
 * This phone's name for the server, made once and kept. The phone opens its
 * PC's page over plain http on the LAN, where `crypto.randomUUID` does not
 * exist: `createRandomId` makes the name there too (before, the report never
 * started on the phone, the very device it is for).
 */
export function auroraPlayingDevice(
    storage: Storage,
    random: () => string = createRandomId
): string {
    const saved = storage.getItem(AURORA_PLAYING_DEVICE_KEY);
    // The PC's name is its page's alone: the server refuses it to a phone.
    if (
        saved &&
        AURORA_PLAYING_DEVICE_PATTERN.test(saved) &&
        saved !== AURORA_PLAYING_PC_DEVICE
    )
        return saved;
    const cleaned = random()
        .replace(/[^\w-]/g, '')
        .slice(0, 64);
    const made =
        cleaned && cleaned !== AURORA_PLAYING_PC_DEVICE ? cleaned : 'device';
    storage.setItem(AURORA_PLAYING_DEVICE_KEY, made);
    return made;
}

interface Told {
    readonly urls: string[];
    readonly lost: string[];
    readonly film: AuroraPlayingFilm | null;
    readonly seen: readonly AuroraOthersSeen[];
}

/** Starts telling; answers the stop. A server without the route stops it. */
export function startAuroraPlayingReport(
    win: Pick<
        Window,
        'setInterval' | 'clearInterval' | 'setTimeout' | 'clearTimeout'
    >,
    deps: AuroraPlayingReportDeps
): () => void {
    const device = auroraPlayingDevice(deps.storage);
    let told: Told | null = null;
    let stopped = false;
    // One request at a time, in order: a stop never overtakes its start.
    let queue = Promise.resolve();
    const tell = ({ urls, lost, film, seen }: Told) => {
        queue = queue.then(async () => {
            if (stopped || !deps.instanceId()) return;
            const others = sayOthersSeen(seen, Date.now());
            try {
                const response = await deps.request({
                    operation: 'playing-report',
                    playing: {
                        device,
                        urls,
                        ...(lost.length > 0 ? { lost } : {}),
                        ...(others.length > 0 ? { seen: others } : {}),
                        ...(film ? { film } : {}),
                    },
                });
                if (response.status === 404) stop();
            } catch {
                // The next change or renewal tries again.
            }
        });
    };
    const watcher = effect(
        () => {
            const urls = parseAuroraPlayingUrls(deps.playingNow()).slice(
                0,
                AURORA_PLAYING_MAX_STREAMS
            );
            const without = deps.withoutPlaceNow();
            const lost = urls.filter((url) => without.includes(url));
            const now: Told = {
                urls,
                lost,
                film: deps.filmNow(),
                seen: deps.seenHere(),
            };
            untracked(() => {
                if (JSON.stringify(told) === JSON.stringify(now)) return;
                told = now;
                tell(now);
            });
        },
        { injector: deps.injector, manualCleanup: true }
    );
    const timer = win.setInterval(() => {
        if (told?.urls.length || told?.film) tell(told);
    }, AURORA_PLAYING_RENEW_MS);
    const stopListening = listenForPc(win, {
        ...deps,
        device,
        told: () => queue,
    });
    function stop(): void {
        if (stopped) return;
        stopped = true;
        watcher.destroy();
        win.clearInterval(timer);
        stopListening();
    }
    return stop;
}
