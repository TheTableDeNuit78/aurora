import {
    FULL_PLAYER_STATE_KEY,
    PLACE_STATE_KEY,
    type PhoneAppFilm,
} from '@iptvnator/shared/interfaces';
import { PLAY_ON_ARRIVAL_STATE_KEY } from './navigation/workspace-portal-navigation';
import type { PortalPlaybackPositions } from './portal-playback-positions';

/** Of the entry itself, or of what lies over its page: not what it shows. */
const NOT_ITS_PAGE = [
    'navigationId',
    'ɵrouterPageId',
    PLAY_ON_ARRIVAL_STATE_KEY,
    FULL_PLAYER_STATE_KEY,
    PLACE_STATE_KEY,
];

/** The page never waits longer for the film's second to be written. */
const WRITE_LIMIT_MS = 2000;

/** Of a film's history entry, what its sheet needs to show itself again. */
export function filmSheetState(state: unknown): Record<string, unknown> {
    const kept: Record<string, unknown> = { ...(state as object | null) };
    for (const key of NOT_ITS_PAGE) delete kept[key];
    return kept;
}

/**
 * The film's second written, for its sheet to play from it: a film the phone
 * app opens again (3.14), one taken from the PC (idea 174), or one VLC gives
 * back. A newer second, the PC's for instance, stays.
 */
export function keepFilmSecond(
    positions: PortalPlaybackPositions,
    {
        playlistId,
        position,
        at,
    }: Pick<PhoneAppFilm, 'playlistId' | 'position' | 'at'>
): Promise<void> {
    const write = async () => {
        try {
            const kept = await positions.getPlaybackPosition(
                playlistId,
                position.contentXtreamId,
                position.contentType
            );
            if (Date.parse(kept?.updatedAt ?? '') >= at) return;
            await positions.savePlaybackPosition(playlistId, position);
        } catch {
            // The film then starts where the sheet knows it was: never no page.
        }
    };
    return Promise.race([
        write(),
        new Promise<void>((resolve) => setTimeout(resolve, WRITE_LIMIT_MS)),
    ]);
}
