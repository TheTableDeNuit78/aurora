import { effect, untracked, type Injector, type Signal } from '@angular/core';
import {
    AURORA_PLAYING_RENEW_MS,
    type PhoneAppFilm,
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_PHONE_FILM_HOLD_MS,
    AURORA_TAKE_PC_FILM_GLOBAL,
    type AuroraPlayingFilm,
} from '@iptvnator/shared/interfaces/aurora-playing-film';

/** Heard later than this, the page slept meanwhile: the PC gave up. */
const HEARD_LATE_MS = AURORA_PHONE_FILM_HOLD_MS + 2_000;

export interface AuroraPhoneFilmDeps {
    device: string;
    request(request: SourceServerRequest): Promise<SourceServerResponse>;
    /** The server the phone is joined to; none: nothing to listen to yet. */
    instanceId(): string | null | undefined;
    /** The film this page's player plays (`PlayingStreamsService.filmNow`). */
    filmNow: Signal<AuroraPlayingFilm | null>;
    /** Once what the phone plays, and stopped, reached the server. */
    told(): Promise<void>;
    injector: Injector;
}

/**
 * Idea 174, the phone's side of « Continuer ici » on its PC: while a film
 * plays here, one request stays open at the PC's server
 * (`aurora-phone-film-router.ts`) and the PC is heard at once: 360 small
 * requests an hour, where asking every 2 s takes 1,800 and comes 2 s late.
 * Nothing without a film. Answers the end.
 */
export function listenForPc(
    win: Pick<Window, 'setTimeout' | 'clearTimeout'>,
    deps: AuroraPhoneFilmDeps
): () => void {
    let over = false;
    let listening = false;
    let later: number | undefined;

    /** The player closed as by its own ✕; its film goes to the PC. */
    const give = async () => {
        const take = (
            win as unknown as Record<
                string,
                (() => Promise<PhoneAppFilm | null>) | undefined
            >
        )[AURORA_TAKE_PC_FILM_GLOBAL];
        const film = (await take?.()) ?? null;
        // Its stop first: the PC's « Compte plein » must know it by then.
        await deps.told();
        await deps.request({
            operation: 'film-give',
            film: { device: deps.device, film },
        });
    };

    /** One request kept open; how long to wait before the next one. */
    const hear = async (): Promise<number> => {
        if (!deps.instanceId()) return AURORA_PLAYING_RENEW_MS;
        const since = Date.now();
        const { status, body } = await deps.request({
            operation: 'film-wait',
            id: deps.device,
        });
        // A server without the route.
        if (status === 404) end();
        if (status !== 200) return AURORA_PLAYING_RENEW_MS;
        const held = Date.now() - since;
        if ((body as { take?: unknown } | undefined)?.take === true) {
            if (held < HEARD_LATE_MS) await give();
            return 0;
        }
        // Let go before its time: another page of this phone listens.
        return held < AURORA_PHONE_FILM_HOLD_MS / 2
            ? AURORA_PLAYING_RENEW_MS
            : 0;
    };

    const listen = async () => {
        if (over || listening || !untracked(deps.filmNow)) return;
        listening = true;
        win.clearTimeout(later);
        // A server out of reach is not asked again at once.
        const wait = await hear().catch(() => AURORA_PLAYING_RENEW_MS);
        listening = false;
        if (over) return;
        if (wait) later = win.setTimeout(listen, wait);
        else void listen();
    };

    const watcher = effect(
        () => {
            if (deps.filmNow()) untracked(() => void listen());
        },
        { injector: deps.injector, manualCleanup: true }
    );
    function end(): void {
        over = true;
        watcher.destroy();
        win.clearTimeout(later);
    }
    return end;
}
