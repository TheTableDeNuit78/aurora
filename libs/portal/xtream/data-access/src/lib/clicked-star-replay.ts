import { XTREAM_FAVORITE_IDENTITY_CONFLICT } from '@iptvnator/shared/interfaces';
import type { ClickedStarNote, ClickedStarNotes } from './clicked-star-notes';
import type {
    IXtreamDataSource,
    XtreamCollectionRef,
} from './data-sources/xtream-data-source.interface';

/**
 * Writes the stars an earlier visit left (`ClickedStarNotes`). Loaded only
 * when there are some. Writing one twice changes nothing, so nothing is read
 * first. A star that cannot be written yet (an import under way, no network
 * for the phone's catalog) waits for the next start; one whose title another
 * favourite took is dropped.
 */
export async function writeLeftStars(
    left: readonly ClickedStarNote[],
    notes: ClickedStarNotes,
    dataSource: IXtreamDataSource,
    resolveTarget: (
        note: ClickedStarNote
    ) => Promise<XtreamCollectionRef | null>
): Promise<void> {
    for (const note of left) {
        const { playlistId, starred, backdropUrl } = note;
        try {
            const target =
                (await dataSource.getPlaylist(playlistId)) &&
                (await resolveTarget(note));
            // Clicked again meanwhile: the new click writes its own.
            if (!target || !notes.stands(note)) continue;
            if (starred)
                await dataSource.addFavorite(target, playlistId, backdropUrl);
            else await dataSource.removeFavorite(target, playlistId);
            notes.forget(note);
        } catch (error) {
            if (
                error instanceof Error &&
                error.message === XTREAM_FAVORITE_IDENTITY_CONFLICT
            )
                notes.forget(note);
        }
    }
}
