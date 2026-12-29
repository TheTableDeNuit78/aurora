import type Database from 'better-sqlite3';

/**
 * 4-24 b (idea 32, Hugo, 9 Dec 2026 at 20:32: « 32 oui »): the generation of
 * the app's schema, kept in the file's `user_version` once the tables and the
 * migrations are set up. A file of a higher generation was written by a newer
 * Aurora: this one never opens it in silence (`DatabaseTooRecentError`) — its
 * migrations would run on tables they do not know, and its writes would
 * mix two schemas in one file.
 *
 * Raise it with every change to the schema a fresh base gets — the tables
 * the app adds to it later (activity, favorites, history) included: a table,
 * a column, an index, a trigger, or the mark a data migration leaves in
 * `app_state`. database-open-guard.spec.ts reads that schema's fingerprint
 * and stays red until SCHEMA_FINGERPRINTS has it for SCHEMA_GENERATION —
 * IPTVnator's migrations are no counted list, so nothing else would remind
 * a new one to raise it.
 *
 * 1, not 0: 0 is every file before 4-24, opened and marked as before. The EPG
 * scenario bench writes 1 on its own test base
 * (apps/electron-backend/src/app/workers/testing/epg-scenario-worker.ts:108):
 * never newer. The tests follow SCHEMA_GENERATION (a newer base is
 * SCHEMA_GENERATION + 1): a raise is this constant and its line, nothing else.
 */
export const SCHEMA_GENERATION = 8;

/**
 * The schema of each generation, as `schemaFingerprint`
 * (testing/schema-fingerprint.ts) reads it on a fresh base. A new schema is
 * a new line under a raised SCHEMA_GENERATION — a line never changes once an
 * app that has it is built: 1 went out with the app of 17 Dec 2026.
 */
export const SCHEMA_FINGERPRINTS: Readonly<Record<number, string>> = {
    1: '1920142df65ccbfe36567dae42a7872efc9ffa3b4d7f21dab4bca7f253dbc244',
    // 3R-RECHERCHE-PC-OE-I-SANS-POINT-F5: the PC search folds « œ » and « ı ».
    2: 'feecff4fa1d86375a842f639f47b3b73796da4f3513759040bb6b5e0a3104031',
    // 4-14 and 4-22: the downloads' subtitles and their place in the queue.
    3: 'ee8cba2c393f3a41ca2402292ce0836076c19a3b67df8edca25698ee0f221a3f',
    // 3R-AUSSI-EN-FRANCAIS-VRAIES-PISTES-F4: the titles whose own sound
    // tracks were read (heard_french_tracks).
    4: 'dae711d821c5e78efe3929baa4aa61160442112101e2cc3a75294334a02e16b8',
    // 3R-FIREBASE-M3U-FAVORI-RENVOIE-LISTE-F4: the backup's triggers of an
    // account's lists, and the account marked only on a real change.
    5: '79ca6d6a989e45111d7980446707fa3535ac3c7d6763a22b96f9de354e92d54f',
    // 5-LANCEMENT-F4: the cards' names have an index of their own.
    6: 'b2e7145adce8144a44c5e514074e6e8ca4891c6c8dfa723e1106d177aeaf9848',
    // 5-FILM-SON-RETENU-APRES-FERMETURE-F5: the sound the relay read in a
    // film, with its resume point.
    7: 'f03f435a7f62c621af8914444b405ba6aaa31674e43e427ec7ae2d166fe2c460',
    // 5-BASE-INDEX-EN-DOUBLE-F6: three indexes another one covers are gone.
    8: 'f982988b2f17d7478df943d7d1e717442fac7f0f672355c11bcea2e867b84219',
};

/** 4-24 d: a copy taken before an update that this version can take back. */
export interface RestorableUpdateCopy {
    path: string;
    takenAt: Date;
}

/**
 * The base was written by a newer Aurora. Nothing was written to it: the app
 * asks what to do (Quit, or start again from a fresh base, the newer one set
 * aside in `base-plus-recente-<date>`; 4-24 d: or take back the copy the
 * newer Aurora took before its update, `restorableCopy`).
 */
export class DatabaseTooRecentError extends Error {
    /** 4-24 d: set by `initDatabase` before it asks; `null`: none. */
    restorableCopy: RestorableUpdateCopy | null = null;

    constructor(
        readonly path: string,
        readonly generation: number
    ) {
        super(
            `The database in ${path} is of generation ${generation}; this app ` +
                `knows ${SCHEMA_GENERATION} at most. Nothing was written to it.`
        );
        this.name = 'DatabaseTooRecentError';
    }
}

export function isTooRecentGeneration(generation: number): boolean {
    return generation > SCHEMA_GENERATION;
}

/** Written last, once the schema is set up: raised, never lowered. */
export function markSchemaGeneration(connection: Database.Database): void {
    const current = connection.pragma('user_version', {
        simple: true,
    }) as number;
    if (current < SCHEMA_GENERATION) {
        connection.pragma(`user_version = ${SCHEMA_GENERATION}`);
    }
}

/**
 * What the user chose for a base of a newer Aurora. 4-24 d: 'restore-copy'
 * starts from a fresh base too, then takes back `restorableCopy` into it.
 */
export type TooRecentDatabaseChoice = 'quit' | 'start-fresh' | 'restore-copy';

export type TooRecentDatabaseHandler = (
    error: DatabaseTooRecentError
) => Promise<TooRecentDatabaseChoice>;

let tooRecentHandler: TooRecentDatabaseHandler | null = null;

/**
 * The app's answer to a base of a newer Aurora (the Electron main process
 * asks the user); `null` removes it. While it answers, `initDatabase` keeps
 * its one promise pending: every caller waits on the choice instead of
 * failing behind the box. Without one (a test, a bench), `initDatabase`
 * rejects with `DatabaseTooRecentError`.
 */
export function setTooRecentDatabaseHandler(
    next: TooRecentDatabaseHandler | null
): void {
    tooRecentHandler = next;
}

export function tooRecentDatabaseHandler(): TooRecentDatabaseHandler | null {
    return tooRecentHandler;
}
