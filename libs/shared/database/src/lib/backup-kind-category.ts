import type Database from 'better-sqlite3';
import {
    parseXtreamCategoryVisibility,
    xtreamCategoryVisibilityKey,
    type XtreamCategoryVisibility,
} from '@iptvnator/shared/interfaces/xtream-category-visibility';
import {
    BACKUP_SEP_SQL,
    backupMarkSql,
    backupTriggerSql,
    type BackupKindModule,
    type BackupModuleItem,
} from './backup-kind';
import { preparedOnce } from './prepared-once';

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:25 and 21:43: « tout ce qui
 * prend peu de place dans Firebase, sauf les téléchargements »): the
 * categories Hugo hid, so a second PC hides them too.
 *
 * Only `hidden`: the parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19),
 * and the old `locked` column is neither read nor written any more
 * (`category.operations.spec.ts`) — an old base may still flag it, for
 * nothing: it is not sent.
 */

type Row = 'NEW' | 'OLD';

/** `BACKUP_KEY_SEPARATOR`: the `char(31)` of `BACKUP_SEP_SQL`. */
const SEP = String.fromCharCode(31);
const TYPES = ['live', 'movies', 'series'];
const WHERE = 'WHERE playlist_id = ? AND type = ? AND xtream_id = ?';

/** `<account> char(31) <type> char(31) <xtream id>`, like a favourite. */
const keySql = (row: Row): string =>
    `${row}.playlist_id || ${BACKUP_SEP_SQL} || ${row}.type || ${BACKUP_SEP_SQL} || ${row}.xtream_id`;

/** Hidden or not, 1 or 0 — NULL as shown. */
const hiddenSql = (row: Row): string => `(IFNULL(${row}.hidden, 0) <> 0)`;

interface CategoryRef {
    readonly playlistId: string;
    readonly type: string;
    readonly xtreamId: number;
}

function categoryRef(key: unknown): CategoryRef | null {
    const parts = typeof key === 'string' ? key.split(SEP) : [];
    if (
        parts.length !== 3 ||
        parts[0] === '' ||
        TYPES.indexOf(parts[1]) < 0 ||
        !/^-?\d{1,15}$/.test(parts[2])
    )
        return null;
    return {
        playlistId: parts[0],
        type: parts[1],
        xtreamId: Number(parts[2]),
    };
}

const HIDDEN_SQL = `SELECT hidden FROM categories ${WHERE}`;

/** 1 or 0; `null` when the category is not on this PC. */
function hiddenHere(db: Database.Database, ref: CategoryRef): number | null {
    const row = preparedOnce(db, HIDDEN_SQL).get(
        ref.playlistId,
        ref.type,
        ref.xtreamId
    ) as { hidden: unknown } | undefined;
    if (row === undefined) return null;
    return typeof row.hidden === 'number' && row.hidden !== 0 ? 1 : 0;
}

/**
 * The flag a remote item asks for: a deletion shows it again, a field
 * Firebase dropped (a `null`) reads as shown; `null` when it cannot be read.
 */
function hiddenAsked(item: BackupModuleItem): number | null {
    if (item.deleted === true) return 0;
    const value = item.value;
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return null;
    const hidden = value['hidden'];
    if (hidden === undefined || hidden === null) return 0;
    if (hidden === 0 || hidden === false) return 0;
    return hidden === 1 || hidden === true ? 1 : null;
}

type Choice = XtreamCategoryVisibility['categories'][number];

function accountHere(db: Database.Database, playlistId: string): boolean {
    return (
        db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(playlistId) !==
        undefined
    );
}

/** The account's explicit choices (`[]` for none); `null` when unreadable. */
function readChoices(
    db: Database.Database,
    playlistId: string
): Choice[] | null {
    const row = db
        .prepare('SELECT value FROM app_state WHERE key = ?')
        .get(xtreamCategoryVisibilityKey(playlistId)) as
        { value: unknown } | undefined;
    if (row === undefined || row.value === null || row.value === '') return [];
    try {
        return parseXtreamCategoryVisibility(String(row.value)).categories;
    } catch {
        return null;
    }
}

/** The choice made for this very category: same type, same provider id. */
const choiceOf =
    (ref: CategoryRef) =>
    (choice: Choice): boolean =>
        choice.categoryType === ref.type && choice.xtreamId === ref.xtreamId;

/**
 * 3R-FIREBASE-CLIC-CACHE-RETIRE: 1 or 0 as Hugo's click left it in the
 * account's explicit choice; `null` when the account is gone (its choice
 * goes with it), when no choice names this category, or when the choice
 * cannot be read. The last one wins, as when the catalog puts the category
 * back (`category-visibility.ts`, `readChoices`).
 */
function hiddenChosen(db: Database.Database, ref: CategoryRef): number | null {
    if (!accountHere(db, ref.playlistId)) return null;
    const choices = readChoices(db, ref.playlistId);
    const own = choices === null ? [] : choices.filter(choiceOf(ref));
    if (own.length === 0) return null;
    return own[own.length - 1].hidden === true ? 1 : 0;
}

/**
 * The account's explicit choice, as the app writes it when Hugo hides a
 * category (`category-visibility.ts`) and re-applies each time the catalog
 * inserts the category again: a new PC whose catalog is not loaded yet hides
 * it as soon as it arrives, and one the provider retires then gives back
 * comes back hidden. An unreadable line is left as it is.
 */
function keepChoice(
    db: Database.Database,
    ref: CategoryRef,
    hidden: number
): 'written' | 'same' | 'unreadable' {
    const key = xtreamCategoryVisibilityKey(ref.playlistId);
    const choices = readChoices(db, ref.playlistId);
    if (choices === null) return 'unreadable';
    const wanted = hidden === 1;
    const isThis = choiceOf(ref);
    const own = choices.filter(isThis);
    if (own.length > 0 && own.every((choice) => choice.hidden === wanted))
        return 'same';
    const state: XtreamCategoryVisibility = {
        version: 1,
        categories: choices
            .filter((choice) => !isThis(choice))
            .concat([
                {
                    categoryType: ref.type as Choice['categoryType'],
                    xtreamId: ref.xtreamId,
                    hidden: wanted,
                },
            ]),
    };
    db.prepare(
        'INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run(key, JSON.stringify(state), new Date().toISOString());
    return 'written';
}

export const BACKUP_CATEGORY_MODULE: BackupKindModule = {
    kind: 'category',
    branch: 'categories',
    shape: 'account',
    keyFields: ['type', 'xtream_id'],
    // Marks a hide or a show, and a category inserted hidden (one that comes
    // back). A rename or a category the provider retires marks nothing: its
    // trace stays in Firebase for the day it comes back
    // (`xtream-catalog-sync.ts`).
    triggers: [
        backupTriggerSql(
            'category_ins',
            `AFTER INSERT ON categories WHEN ${hiddenSql('NEW')}`,
            backupMarkSql('category', keySql('NEW'), 'put')
        ),
        backupTriggerSql(
            'category_upd',
            `AFTER UPDATE OF hidden ON categories WHEN ${hiddenSql('NEW')} IS NOT ${hiddenSql('OLD')}`,
            backupMarkSql('category', keySql('NEW'), 'put')
        ),
    ],
    source: [keySql('NEW'), `categories NEW WHERE ${hiddenSql('NEW')}`],
    // The row first. 3R-FIREBASE-CLIC-CACHE-RETIRE: a click not sent yet,
    // then the provider retires the category (the daily update): its mark
    // still carries the click, read from the account's choice, instead of
    // being dropped as gone (`backup-sender.ts`, `placeValue`).
    read(db, key) {
        const ref = categoryRef(key);
        if (ref === null) return null;
        const here = hiddenHere(db, ref);
        const hidden = here !== null ? here : hiddenChosen(db, ref);
        if (hidden === null) return null;
        return { type: ref.type, xtream_id: ref.xtreamId, hidden };
    },
    apply(db, item) {
        const ref = categoryRef(item.key);
        const hidden = hiddenAsked(item);
        if (ref === null || hidden === null) return 'failed';
        if (!accountHere(db, ref.playlistId)) return 'waiting';
        // 3R-FIREBASE-TOUT-PETIT: the row and the choice, like Hugo's click.
        const choice = keepChoice(db, ref, hidden);
        const current = hiddenHere(db, ref);
        if (current === null) {
            if (choice === 'unreadable') return 'waiting';
            return choice === 'written' ? 'applied' : 'unchanged';
        }
        if (current === hidden)
            return choice === 'written' ? 'applied' : 'unchanged';
        db.prepare(`UPDATE categories SET hidden = ? ${WHERE}`).run(
            hidden,
            ref.playlistId,
            ref.type,
            ref.xtreamId
        );
        return 'applied';
    },
};
