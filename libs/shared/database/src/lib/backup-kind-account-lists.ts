import {
    backupMarkSql,
    backupTriggerSql,
    type BackupKindModule,
} from './backup-kind';

/**
 * 3R-FIREBASE-M3U-FAVORI-RENVOIE-LISTE-F4 (seen on 21 Dec 2026 at 00:41): an
 * M3U or Stalker list keeps its favourites and the channels watched in two
 * columns of its account (`favorites`, `recently_viewed`: JSON texts). They
 * also lived in the account's `payload`, beside every channel of the list, so
 * each favourite and each channel watched sent the whole list to Firebase
 * again. They are their own item now — the two texts as they are, nothing
 * else —, and the account leaves only when one of its own columns really
 * changes (`backup-outbox.ts`, `app-playlist-codec.ts`).
 *
 * Its place: `account-lists/<hash of the account id>`; its value
 * `{ favorites, recently_viewed }`, sealed with the backup key: a channel's
 * address can hold a user name and a password. An item only while one list
 * holds something: both emptied, or the account deleted, it is deleted.
 */
export const BACKUP_ACCOUNT_LISTS_KIND = 'account-lists';

const COLUMNS = ['favorites', 'recently_viewed'] as const;
const MAX_KEY_LENGTH = 4096;

/** A list that holds something (`[]`, `null` or nothing: empty). */
const filledSql = (column: string): string =>
    `(${column} IS NOT NULL AND ${column} NOT IN ('', '[]', 'null'))`;
const anyFilledSql = (row: 'NEW' | 'OLD' | ''): string =>
    `(${COLUMNS.map((column) => filledSql(row === '' ? column : `${row}.${column}`)).join(' OR ')})`;
const changedSql = COLUMNS.map(
    (column) => `NEW.${column} IS NOT OLD.${column}`
).join(' OR ');

const filled = (value: unknown): boolean =>
    typeof value === 'string' &&
    value !== '' &&
    value !== '[]' &&
    value !== 'null';

const isAccountId = (key: unknown): key is string =>
    typeof key === 'string' && key !== '' && key.length <= MAX_KEY_LENGTH;

/** A list as read back: its JSON text; missing or null: empty; `undefined`: unreadable. */
function listText(value: unknown): string | undefined {
    if (value === undefined || value === null) return '[]';
    if (typeof value !== 'string') return undefined;
    try {
        return Array.isArray(JSON.parse(value)) ? value : undefined;
    } catch {
        return undefined;
    }
}

const ACCOUNT_SQL = 'SELECT 1 FROM playlists WHERE id = ?';
const READ_SQL =
    'SELECT favorites, recently_viewed FROM playlists WHERE id = ?';
const WRITE_SQL =
    'UPDATE playlists SET favorites = ?, recently_viewed = ? ' +
    'WHERE id = ? AND (favorites IS NOT ? OR recently_viewed IS NOT ?)';
const EMPTY_SQL =
    "UPDATE playlists SET favorites = '[]', recently_viewed = '[]' " +
    `WHERE id = ? AND ${anyFilledSql('')}`;

export const BACKUP_ACCOUNT_LISTS_MODULE: BackupKindModule = {
    kind: BACKUP_ACCOUNT_LISTS_KIND,
    branch: 'account-lists',
    shape: 'sealed',
    triggers: [
        backupTriggerSql(
            'account_lists_ins',
            `AFTER INSERT ON playlists WHEN ${anyFilledSql('NEW')}`,
            backupMarkSql(BACKUP_ACCOUNT_LISTS_KIND, 'NEW.id', 'put')
        ),
        backupTriggerSql(
            'account_lists_upd',
            `AFTER UPDATE OF ${COLUMNS.join(', ')} ON playlists WHEN ${changedSql}`,
            backupMarkSql(
                BACKUP_ACCOUNT_LISTS_KIND,
                'NEW.id',
                'put',
                anyFilledSql('NEW')
            ) +
                ' ' +
                backupMarkSql(
                    BACKUP_ACCOUNT_LISTS_KIND,
                    'NEW.id',
                    'delete',
                    `NOT ${anyFilledSql('NEW')} AND ${anyFilledSql('OLD')}`
                )
        ),
        backupTriggerSql(
            'account_lists_del',
            `AFTER DELETE ON playlists WHEN ${anyFilledSql('OLD')}`,
            backupMarkSql(BACKUP_ACCOUNT_LISTS_KIND, 'OLD.id', 'delete')
        ),
    ],
    source: ['NEW.id', `playlists NEW WHERE ${anyFilledSql('NEW')}`],
    read(db, key) {
        const row = db.prepare(READ_SQL).get(key) as
            { favorites: unknown; recently_viewed: unknown } | undefined;
        if (row === undefined) return null;
        if (!filled(row.favorites) && !filled(row.recently_viewed)) return null;
        return {
            favorites: typeof row.favorites === 'string' ? row.favorites : null,
            recently_viewed:
                typeof row.recently_viewed === 'string'
                    ? row.recently_viewed
                    : null,
        };
    },
    apply(db, item) {
        if (!isAccountId(item.key)) return 'failed';
        const here = db.prepare(ACCOUNT_SQL).get(item.key) !== undefined;
        if (item.deleted === true) {
            // Emptied, never NULL: an older payload's own copy stays hidden.
            if (!here) return 'unchanged';
            return db.prepare(EMPTY_SQL).run(item.key).changes > 0
                ? 'applied'
                : 'unchanged';
        }
        const value = item.value ?? undefined;
        const favorites = listText(value?.['favorites']);
        const recent = listText(value?.['recently_viewed']);
        if (
            value === undefined ||
            favorites === undefined ||
            recent === undefined
        )
            return 'failed';
        if (!here) return 'waiting';
        return db
            .prepare(WRITE_SQL)
            .run(favorites, recent, item.key, favorites, recent).changes > 0
            ? 'applied'
            : 'unchanged';
    },
};
