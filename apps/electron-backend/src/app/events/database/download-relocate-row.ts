import { and, eq } from 'drizzle-orm';
import { basename, dirname, join, parse } from 'node:path';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { localFilms } from '../../services/local-film/local-film.server';
import {
    moveArchiveProof,
    readArchiveFinalizations,
} from './download-catchup-journal';
import { readArchiveStats } from './download-catchup-stats';
import type { MovedFile } from './download-relocate-journal';
import {
    decodeDownloadSubtitles,
    encodeDownloadSubtitles,
    type WrittenDownloadSubtitle,
} from './download-subtitles-record';

/** The row is no longer the finished download whose file was moved. */
export class DownloadRowChangedError extends Error {
    constructor() {
        super('The download changed while its file was moving');
    }
}

/**
 * A film and its subtitles once the film is at `to`: a subtitle keeps its
 * film's name, whatever that one becomes (`isSubtitleBesideFilm`).
 */
export function filesAt(
    film: { readonly path: string; readonly size: number },
    subtitles: readonly WrittenDownloadSubtitle[],
    to: string
): MovedFile[] {
    const oldName = parse(film.path).name;
    return [
        { from: film.path, to, bytes: film.size },
        ...subtitles.map(({ path, bytes }) => ({
            from: path,
            to: join(
                dirname(to),
                parse(to).name + basename(path).slice(oldName.length)
            ),
            bytes,
        })),
    ];
}

/**
 * The row says where its files are now. Only a finished download still at the
 * old place is changed, all of it or nothing. `updatedAt` stays: it dates the
 * download and its details, which did not change. A player reading the film
 * goes on from there too.
 */
export async function pointRowAt(
    id: number,
    [film, ...subtitles]: readonly MovedFile[]
): Promise<void> {
    const db = await getDatabase();
    const [row] = await db
        .select({ subtitles: schema.downloads.subtitles })
        .from(schema.downloads)
        .where(eq(schema.downloads.id, id))
        .limit(1);
    const proof = (await readArchiveFinalizations(db, [id])).get(id);
    const movedProof =
        proof && proof.phase !== 'transfer'
            ? {
                  ...proof,
                  filePath: film.to,
                  finalIdentity: await readArchiveStats(film.to),
              }
            : null;
    db.transaction((tx) => {
        const { changes } = tx
            .update(schema.downloads)
            .set({
                filePath: film.to,
                fileName: basename(film.to),
                subtitles: encodeDownloadSubtitles({
                    requested: decodeDownloadSubtitles(row?.subtitles)
                        .requested,
                    written: subtitles.map(({ to, bytes }) => ({
                        path: to,
                        bytes,
                    })),
                }),
            })
            .where(
                and(
                    eq(schema.downloads.id, id),
                    eq(schema.downloads.status, 'completed'),
                    eq(schema.downloads.filePath, film.from)
                )
            )
            .run();
        if (changes !== 1) throw new DownloadRowChangedError();
        if (movedProof) moveArchiveProof(tx, id, movedProof);
    });
    localFilms.follow(film.from, film.to);
}
