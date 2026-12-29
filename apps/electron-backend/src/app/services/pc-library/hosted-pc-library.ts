import { parseAuroraPcLibrary, playsInApp } from '@iptvnator/shared/interfaces';
import type { PcFiles } from '../audio-relay/hosted-audio-relay';
import type { LocalFilmServer } from '../local-film/local-film.server';
import type { PcLibrary } from './pc-library';

/** In front, the phone's Home asks every 15 s: past this, it was away. */
const AWAY_MS = 60_000;
/** Left on its Home, it has the disks read again this often. */
const STAYING_MAX_AGE_MS = 10 * 60_000;

/**
 * « Mes fichiers » for this PC's phone, read when it asks (`hosted-pc-films.ts`
 * does the same for the downloads). No place on the disk leaves this process:
 * the phone names a file by its `id`, and the film is served on this PC alone,
 * where the phone's server reads it. An `.avi` or a `.wmv`, which no phone's
 * browser reads, is neither told nor opened.
 *
 * A phone that comes has the disks read, as a page of the PC does. One that
 * stays asks every 15 s: they would be read without end.
 */
export function hostedPcLibrary(
    library: Pick<PcLibrary, 'contents' | 'pathOf' | 'savePlace'>,
    films: Pick<LocalFilmServer, 'open'>
): PcFiles {
    let askedAt = -Infinity;
    return {
        contents: async () => {
            const came = Date.now() - askedAt > AWAY_MS;
            askedAt = Date.now();
            return parseAuroraPcLibrary(
                await library.contents(came ? undefined : STAYING_MAX_AGE_MS)
            );
        },
        open: async (id) => {
            const path = await library.pathOf(id);
            return path && playsInApp(path) ? films.open(path) : null;
        },
        savePlace: (id, place) => library.savePlace(id, place),
    };
}
