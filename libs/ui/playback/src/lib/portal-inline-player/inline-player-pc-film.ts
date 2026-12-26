import { Location } from '@angular/common';
import {
    ApplicationRef,
    DestroyRef,
    effect,
    inject,
    Injector,
    untracked,
} from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { LazySnackBar } from '@iptvnator/services';
import {
    letGoFilm,
    type PhoneAppFilm,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_TAKE_PC_FILM_GLOBAL,
    type AuroraPlayingFilm,
} from '@iptvnator/shared/interfaces/aurora-playing-film';
import { PlayingStreamsService } from '../web-player-view/playing-streams.service';
import type { InlinePlayerHeading } from './inline-player-heading';
import { MiniPlayerService } from './mini-player.service';

/** Where the film is opened again. */
type FilmSheet = Pick<PhoneAppFilm, 'url' | 'state'>;

/**
 * Idea 174: the PC's server hears which film or episode the player reads, for
 * the Home of the other device, which may take it: the PC's for its phone, a
 * phone's for its PC (told with what it reads, `aurora-playing-report.ts`).
 * An injection context (`PortalInlinePlayerComponent`).
 */
export function tellPcFilm(
    playback: () => ResolvedPortalPlayback | null,
    heading: () => InlinePlayerHeading
): void {
    if (typeof window === 'undefined') return;
    const pc = window.electron;
    if (pc && typeof pc.hostedServerPcFilm !== 'function') return;
    const player = inject(MiniPlayerService);
    const injector = inject(Injector);
    const app = inject(ApplicationRef);
    const streams = inject(PlayingStreamsService);
    const address = inject(Location);
    const page = window as unknown as Record<string, unknown>;
    let told = 'null';
    let sheet: FilmSheet | null = null;

    const say = (film: AuroraPlayingFilm | null) => {
        const seen = JSON.stringify(film);
        if (seen === told) return;
        told = seen;
        if (pc) void pc.hostedServerPcFilm?.(film).catch(() => undefined);
        else streams.filmNow.set(film);
    };

    /** Where the other device opens it, or null: nowhere but here. */
    const sheetOf = (now: ResolvedPortalPlayback): FilmSheet | null => {
        if (now.sheetUrl !== undefined)
            return now.sheetUrl ? { url: now.sheetUrl, state: null } : null;
        // An episode that follows in the small player starts over any page:
        // its sheet is the one the player was last big on.
        if (sheet && player.state() === 'mini') return sheet;
        // The app's own address: the PC's page is a file, `window.location`
        // starts with its disk.
        return { url: address.path(true), state: window.history.state };
    };

    /** The player closed as its own ✕ does, wherever it is: big or small. */
    const close = () => {
        const client = player.client();
        if (!client) return;
        // At once, a small player's sheet kept aside included: its second is
        // written on the way. `release` then takes the small one away.
        client.close();
        player.release(client);
    };

    const take = async (): Promise<PhoneAppFilm | null> => {
        const now = playback();
        const info = now?.contentInfo;
        const itsSheet = sheet;
        if (!info || now.isLive || !itsSheet) return null;
        const last = letGoFilm(close);
        // An episode that follows and has not played yet: the last word is
        // still the one before it, whose second is not its own.
        const film =
            last?.position.contentXtreamId === info.contentXtreamId
                ? last
                : null;
        void injector
            .get(LazySnackBar)
            .open(
                injector
                    .get(TranslateService)
                    .instant(
                        pc
                            ? 'WORKSPACE.DASHBOARD.PC_FILM_TAKEN'
                            : 'WORKSPACE.DASHBOARD.PHONE_FILM_TAKEN'
                    ),
                undefined,
                { duration: 5000 }
            );
        // The other device asks the provider for this place next: its
        // « Compte plein » must know by then that this one gave it back (a
        // phone's report follows this tick).
        app.tick();
        await streams.tellStopsNow();
        return {
            playlistId: info.playlistId,
            position: {
                // Not played yet: where it was to start; what the other
                // device knows of it, if anything, stays (`at`).
                ...(film?.position ?? {
                    ...info,
                    positionSeconds: Math.floor(now.startTime ?? 0),
                }),
                // This viewing ends here: the other device's is its own.
                sessionId: undefined,
                activitySessionId: undefined,
            },
            at: film?.at ?? 0,
            ...itsSheet,
        };
    };

    effect(() => {
        const now = playback();
        const { title, episodeText } = heading();
        const film: AuroraPlayingFilm | null =
            now?.contentInfo && !now.isLive
                ? {
                      title: [title, episodeText].filter(Boolean).join(' · '),
                      ...(now.thumbnail ? { image: now.thumbnail } : {}),
                  }
                : null;
        untracked(() => {
            if (now && film) sheet = sheetOf(now);
            const offered = sheet && film;
            if (offered) {
                page[AURORA_TAKE_PC_FILM_GLOBAL] = take;
            } else if (page[AURORA_TAKE_PC_FILM_GLOBAL] === take) {
                delete page[AURORA_TAKE_PC_FILM_GLOBAL];
            }
            say(offered);
        });
    });

    // The PC's page reloaded: its player goes without a word. A phone's
    // says « nothing » as it opens again, and the browser may bring it back
    // as it was, its film still there.
    const gone = () => say(null);
    if (pc) window.addEventListener('pagehide', gone);
    inject(DestroyRef).onDestroy(() => {
        window.removeEventListener('pagehide', gone);
        // Another player may have taken its place already: only its own.
        if (page[AURORA_TAKE_PC_FILM_GLOBAL] !== take) return;
        delete page[AURORA_TAKE_PC_FILM_GLOBAL];
        say(null);
    });
}
