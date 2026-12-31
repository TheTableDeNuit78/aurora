import type { Injector } from '@angular/core';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import {
    keepFilmSecond,
    PORTAL_PLAYBACK_POSITIONS,
} from '@iptvnator/portal/shared/util';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { announceActivityChange } from '@iptvnator/services/activity-changes';
import { captureHistoryOwner } from '@iptvnator/services/history-events';
import { sourceProfileId } from '@iptvnator/services/source-sync/connection';
import {
    handedFilmBack,
    type OtherPlayerPlace,
    phoneApp,
    type PhoneFilmBack,
    phoneFilmBack,
    type PhoneHandedFilm,
} from '@iptvnator/shared/interfaces';
import { XTREAM_DATA_SOURCE } from './data-sources/xtream-data-source.interface';
import type { recordXtreamRecent } from './xtream-recent-operations';

/** What the sheet handed over with the film (`xtreamSeen`). */
type Seen = Pick<
    Parameters<typeof recordXtreamRecent>[2],
    'backdropUrl' | 'playedContent'
>;

/**
 * Hugo, 29 Dec 2026 at 19:31: Aurora takes its place again when VLC is closed.
 * The app says where the film stopped there; it is written as our own player
 * would, history included, and what is on screen reads it again.
 *
 * @param stopped told of a film read until then: his next one must not take it
 * for another device's (« Compte plein »).
 */
export function hearOtherPlayer(
    page: Window,
    injector: Injector,
    stopped: (url: string, at: number) => unknown
): void {
    page.addEventListener('aurora:app', (event) => {
        const back = phoneFilmBack(event);
        if (!back) return;
        if (back.wasRead) stopped(back.film.url, back.at);
        void keepWhereItStopped(injector, back);
    });
    // Once heard: it may hold one from before this page was read again.
    phoneApp()?.tell('hearsOtherPlayer');
}

/** The same from his PC's app, which says it on the way too. */
export async function keepPcPlace(
    injector: Injector,
    place: OtherPlayerPlace
): Promise<void> {
    const back = handedFilmBack(place);
    if (back) await keepWhereItStopped(injector, back, place.goesOn);
}

/** @param goesOn the place alone: the film entered the history already. */
async function keepWhereItStopped(
    injector: Injector,
    { film, position, at }: PhoneFilmBack,
    goesOn = false
): Promise<void> {
    const { playlistId } = film.content;
    const positions = injector.get(PORTAL_PLAYBACK_POSITIONS);
    await keepFilmSecond(positions, { playlistId, position, at });
    if (goesOn) return;
    // Its place is kept, history or not.
    await enterHistory(injector, film).catch(() => undefined);
    window.dispatchEvent(new Event('iptvnator-history-changed'));
    announceActivityChange();
}

/** « Reprendre » on the home page is made of what the history holds. */
async function enterHistory(
    injector: Injector,
    { url, content, seen }: PhoneHandedFilm
): Promise<void> {
    if (!seen) {
        injector.get(PlaybackHistoryGate).confirm({ streamUrls: [url] });
        return;
    }
    const { playlistId, contentXtreamId, seriesXtreamId } = content;
    const current = captureHistoryOwner(
        sourceProfileId(),
        playlistId,
        sourceProfileId
    );
    const { recordXtreamRecent } = await import('./xtream-recent-operations');
    await recordXtreamRecent(
        injector.get(XTREAM_DATA_SOURCE),
        injector.get(RuntimeCapabilitiesService).supportsXtreamSqliteDataSource,
        {
            ...(seen as Seen),
            playlistId,
            ...(content.contentType === 'episode'
                ? { xtreamId: seriesXtreamId ?? NaN, contentType: 'series' }
                : { xtreamId: contentXtreamId, contentType: 'movie' }),
        },
        current
    );
}
