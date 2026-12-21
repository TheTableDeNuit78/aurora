import type Database from 'better-sqlite3';
import { heardProviderSql } from './heard-french-kept';

/**
 * Which titles had the sound tracks of their own file read (Hugo, 20 Dec 2026
 * at 01:25), beside the verdict they gave (`heard_french`):
 * - `read`: every track of the file was listed, whatever it said. Read once,
 *   as a sheet is (`needsListening`): again only once renamed;
 * - `doubt`: a title kept for its French sound played, and the player listed
 *   no French track. It may hold one the player cannot play (AC3, E-AC3): its
 *   file is the next one read;
 * - `likely`: a title not shown whose sheet says French is spoken and nothing
 *   of its tracks (`sheetSaysFrenchSpoken`): its file is worth reading.
 *
 * Under the provider, as `heard_french_kept`: an account deleted then added
 * again does not read them again. Never sent anywhere: the verdict is.
 */
export const HEARD_FRENCH_TRACKS_TABLE = 'heard_french_tracks';

export const HEARD_FRENCH_TRACKS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS ${HEARD_FRENCH_TRACKS_TABLE} (
      provider TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('movie', 'series')),
      xtream_id INTEGER NOT NULL,
      n TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('read', 'doubt', 'likely')),
      t INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (provider, type, xtream_id)
  )`;

export type SoundTracksState = 'read' | 'doubt' | 'likely';

/**
 * A file read stays read, a doubt stays one: a weaker state of a title under
 * the same name writes nothing.
 */
const NOTE_SQL =
    `INSERT INTO ${HEARD_FRENCH_TRACKS_TABLE} (provider, type, xtream_id, n, state, t) ` +
    `SELECT ${heardProviderSql('p')}, ?, ?, ?, ?, ? FROM playlists p WHERE p.id = ? ` +
    'ON CONFLICT (provider, type, xtream_id) DO UPDATE SET n = excluded.n, state = excluded.state, t = excluded.t ' +
    `WHERE n IS NOT excluded.n OR (${HEARD_FRENCH_TRACKS_TABLE}.state <> 'read' AND excluded.state = 'read') ` +
    `OR (${HEARD_FRENCH_TRACKS_TABLE}.state = 'likely' AND excluded.state = 'doubt')`;

/** `true` when the state changed; an account no longer here writes nothing. */
export function noteSoundTracksState(
    db: Pick<Database.Database, 'prepare'>,
    title: {
        readonly playlistId: string;
        readonly type: 'movie' | 'series';
        readonly xtreamId: number;
        readonly name: string;
    },
    state: SoundTracksState,
    at: number
): boolean {
    return (
        db
            .prepare(NOTE_SQL)
            .run(
                title.type,
                title.xtreamId,
                title.name,
                state,
                at,
                title.playlistId
            ).changes > 0
    );
}
