import {
    HEARD_FRENCH_TABLE,
    HEARD_FRENCH_TRACKS_TABLE,
    heardProviderSql,
    noteSoundTracksState,
} from '@iptvnator/shared/database';
import {
    heardAsFrench,
    heardFrenchKey,
    isForeignLanguageCategory,
    isForeignLanguageTitle,
    soundTracksVerdict,
    type FrenchAudioVerdict,
    type HeardFrenchEntry,
    type SoundTracksOfTitle,
} from '@iptvnator/shared/interfaces';
import { leftOutXtreamIds } from '../content-language-filter';
import type { AppDatabase } from '../database.types';
import {
    sqliteOf,
    writeFrenchAudioVerdicts,
    type FrenchAudioAccount,
} from './french-audio-candidates.operations';

/**
 * What the sound tracks of a film or an episode say of a title "Show French
 * content only" weighs (Hugo, 20 Dec 2026 at 01:20 and 01:25): a French track
 * shows it, wherever its tag or its category comes from; a file read whole
 * without one hides it again, whatever its sheet said. `true` when the titles
 * shown changed.
 *
 * - Tagged and ranged in French already: nothing is written.
 * - The player's own list (`complete` false) without French: a doubt on a
 *   title kept, never a verdict — Chromium lists no AC3 nor E-AC3 track.
 * - One episode never hides a series whose sheet, all its episodes read, said
 *   French.
 */
export function noteSoundTracks(
    db: AppDatabase,
    heard: SoundTracksOfTitle,
    now: number = Date.now()
): boolean {
    const name = foreignTitleOf(db, heard);
    if (name === null) return false;
    const sqlite = sqliteOf(db);
    const title = { ...heard, name };
    const entry = entryOf(db, heard, name);
    const verdict = soundTracksVerdict(heard.tracks);
    const read = heard.complete && heard.tracks.length > 0;
    if (verdict !== 'french' && !read) {
        if (entry && heardAsFrench(entry))
            noteSoundTracksState(sqlite, title, 'doubt', now);
        return false;
    }
    if (read) noteSoundTracksState(sqlite, title, 'read', now);
    if (verdict === 'unknown' || verdict === entry?.v) return false;
    if (verdict === 'other' && heard.type === 'series' && entry?.v === 'french')
        return false;
    return writeFrenchAudioVerdicts(db, heard.playlistId, [
        [
            heardFrenchKey(heard.type, heard.xtreamId),
            { f: verdict === 'french', v: verdict, n: name, t: now },
        ],
    ]);
}

/** An account, and its titles whose file is read next. */
export interface SoundTracksAccount extends Pick<
    FrenchAudioAccount,
    'playlistId' | 'serverUrl' | 'username' | 'password' | 'userAgent'
> {
    readonly titles: readonly Pick<SoundTracksOfTitle, 'type' | 'xtreamId'>[];
}

/**
 * The titles of another language whose file was not read yet: those shown for
 * the French sound their sheet or their name says, and those not shown whose
 * sheet says French is spoken (`likely`: a French track shows them). First
 * those the player doubted, then the newest of both: 26 of 53 likely ones were
 * heard in French on Hugo's provider, 34 of 712 shown were not (20 Dec 2026).
 * `limit` in all, none of `except` (the keys of `heardFrenchKey`). A series
 * its sheet says French is left out: the sheet read all its episodes, one file
 * would change nothing. So is a title its French copy replaces in the lists,
 * for as long as it does.
 */
export function soundTracksToRead(
    db: AppDatabase,
    limit: number,
    except: readonly string[]
): SoundTracksAccount[] {
    const sqlite = sqliteOf(db);
    const accounts = sqlite
        .prepare(
            'SELECT id AS playlistId, serverUrl, username, password, userAgent FROM playlists ' +
                "WHERE type = 'xtream' AND serverUrl <> '' AND username <> '' AND password <> ''"
        )
        .all() as Omit<SoundTracksAccount, 'titles'>[];
    const unread = sqlite.prepare(
        `SELECT h.type, h.xtream_id AS xtreamId, h.f, h.v, h.n, h.t FROM ${HEARD_FRENCH_TABLE} h ` +
            'JOIN playlists p ON p.id = h.playlist_id ' +
            `LEFT JOIN ${HEARD_FRENCH_TRACKS_TABLE} r ON r.provider = ${heardProviderSql('p')} ` +
            'AND r.type = h.type AND r.xtream_id = h.xtream_id AND r.n = h.n ' +
            "WHERE h.playlist_id = ? AND (h.f = 1 AND r.state IS NOT 'read' " +
            "AND NOT (h.type = 'series' AND h.v = 'french') " +
            "OR h.f = 0 AND h.v = 'unknown' AND r.state = 'likely') " +
            "ORDER BY r.state IS NOT 'doubt', h.xtream_id DESC"
    );
    const skipped = new Set(except);
    const result: SoundTracksAccount[] = [];
    let left = limit;
    for (const account of accounts) {
        const titles: { type: 'movie' | 'series'; xtreamId: number }[] = [];
        const replaced = {
            movie: new Set(leftOutXtreamIds(account.playlistId, 'movie')),
            series: new Set(leftOutXtreamIds(account.playlistId, 'series')),
        };
        for (const row of unread.all(account.playlistId) as {
            type: 'movie' | 'series';
            xtreamId: number;
            f: number;
            v: FrenchAudioVerdict;
            n: string;
            t: number;
        }[]) {
            if (left === 0) break;
            const { type, xtreamId } = row;
            if (
                skipped.has(heardFrenchKey(type, xtreamId)) ||
                replaced[type].has(xtreamId) ||
                (row.f === 1 && !heardAsFrench({ ...row, f: true })) ||
                foreignTitleOf(db, {
                    playlistId: account.playlistId,
                    type,
                    xtreamId,
                }) !== row.n
            )
                continue;
            titles.push({ type, xtreamId });
            left--;
        }
        if (titles.length > 0) result.push({ ...account, titles });
    }
    return result;
}

/** The catalog's title when its tag or its category is of another language. */
function foreignTitleOf(
    db: AppDatabase,
    {
        playlistId,
        type,
        xtreamId,
    }: Pick<SoundTracksOfTitle, 'playlistId' | 'type' | 'xtreamId'>
): string | null {
    const rows = sqliteOf(db)
        .prepare(
            'SELECT content.title AS title, categories.name AS category FROM content ' +
                'JOIN categories ON categories.id = content.category_id ' +
                'WHERE content.xtream_id = ? AND content.type = ? AND categories.playlist_id = ?'
        )
        .all(xtreamId, type, playlistId) as {
        title: string;
        category: string;
    }[];
    const foreign = rows.find(
        (row) =>
            isForeignLanguageTitle(row.title) ||
            isForeignLanguageCategory(row.category)
    );
    return foreign?.title || null;
}

/** What the listening said of it under this name. */
function entryOf(
    db: AppDatabase,
    { playlistId, type, xtreamId }: SoundTracksOfTitle,
    name: string
): HeardFrenchEntry | null {
    const row = sqliteOf(db)
        .prepare(
            'SELECT f, v, n, t FROM heard_french WHERE playlist_id = ? AND type = ? AND xtream_id = ? AND n = ?'
        )
        .get(playlistId, type, xtreamId, name) as
        { f: number; v: FrenchAudioVerdict; n: string; t: number } | undefined;
    return row ? { ...row, f: row.f !== 0 } : null;
}
