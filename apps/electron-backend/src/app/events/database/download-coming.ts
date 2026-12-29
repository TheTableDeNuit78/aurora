import type { ComingFilm } from '../../services/local-film/local-film.server';
import { getPartialDownloadPath } from './download-file-path';
import { askFilmEnd } from './download-film-end';
import { filmIndexAt } from './download-film-index';
import { runningDownloadOf } from './download-runtime';

/**
 * Idea 131: the film downloading into `filePath`, for the player to read as it
 * comes. `null` when the provider's own address must serve it, as before: no
 * download under way there, a size it did not say, an archive, or an index at
 * the end that could not be fetched first.
 */
export async function comingFilmOf(
    filePath: string
): Promise<ComingFilm | null> {
    let task = runningDownloadOf(filePath);
    if (!task || task.catchup || !task.totalBytes) return null;
    const asked = task;
    const size = task.totalBytes;
    let restarts = task.transferRestarts ?? 0;
    const indexAt = await filmIndexAt(getPartialDownloadPath(filePath));
    if (indexAt === null) return null;
    const end =
        indexAt === 'here'
            ? null
            : await askFilmEnd(
                  asked,
                  indexAt,
                  // Begun again, it is asked for nothing until it has bytes.
                  () =>
                      runningDownloadOf(filePath) === asked &&
                      (asked.transferRestarts ?? 0) === restarts
              );
    if (indexAt !== 'here' && !end) return null;
    const same = () => {
        if (
            task?.cancelRequested ||
            (task?.transferRestarts ?? 0) !== restarts
        ) {
            return false;
        }
        // Paused then resumed, it is another task, which counts anew.
        const now = runningDownloadOf(filePath);
        if (now && now !== task) {
            task = now;
            restarts = 0;
        }
        return true;
    };
    // Begun again while its end was asked: the provider changed its film.
    return same() ? { end, same, size } : null;
}
