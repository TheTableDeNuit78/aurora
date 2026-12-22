import {
    backupMarkSql,
    backupMovedSql,
    backupTriggerSql,
    type BackupKindModule,
} from './backup-kind';
import { HEARD_FRENCH_LINK_TABLE } from './heard-french-kept';

/**
 * 3R-FIREBASE-REPRISE-FOURNISSEUR (C347 b; Hugo, 3 Dec 2026 at 23:51: « même
 * si je supprime et que c'est le même fournisseur, il reprend les titres déjà
 * lus »): an account deleted with a provider leaves one link — its id, its
 * provider (`heard_french_link`, `heard-french-kept.ts`). Firebase keeps its
 * titles under its hashed id (`heard/<A>`, `backup-kind-heard.ts`); through
 * the link, any PC of the same backup gives them to an account of that
 * provider, there already or added later, without reading a sheet again.
 *
 * Its place: `heard-links/<hash of the old id>` — a random id, which tells
 * nothing; never the server or the user name in a place, even hashed (a hash
 * without a key is guessed). Its value `{ p }`, the provider, sealed with the
 * backup key. One link per old account: a few bytes, read at each start.
 */
export const BACKUP_HEARD_LINK_KIND = 'heard-link';

/**
 * `BACKUP_READ_BACK_PREFIX` + `heard` (`backup-read-back.ts`, which imports
 * the list of kinds: no import back).
 */
export const HEARD_READ_BACK_KEY = 'aurora:backup:read-back:heard';

/** `BACKUP_KEY_SEPARATOR`: between the server and the user name. */
const SEP = String.fromCharCode(31);
const MAX_LENGTH = 4096;

const keySql = (row: 'NEW' | 'OLD'): string => `${row}.account_id`;

/** `heardProviderSql`'s text: a server, then a user name. */
function isProvider(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > MAX_LENGTH) return false;
    const at = value.indexOf(SEP);
    return at > 0 && at < value.length - 1 && value.lastIndexOf(SEP) === at;
}

const isAccountId = (key: unknown): key is string =>
    typeof key === 'string' && key !== '' && key.length <= MAX_LENGTH;

const UPSERT_SQL =
    `INSERT INTO ${HEARD_FRENCH_LINK_TABLE} (account_id, provider) VALUES (?, ?) ` +
    `ON CONFLICT (account_id) DO UPDATE SET provider = excluded.provider ` +
    `WHERE ${HEARD_FRENCH_LINK_TABLE}.provider IS NOT excluded.provider`;

export const BACKUP_HEARD_LINK_MODULE: BackupKindModule = {
    kind: BACKUP_HEARD_LINK_KIND,
    branch: 'heard-links',
    shape: 'sealed',
    triggers: [
        backupTriggerSql(
            'heard_link_ins',
            `AFTER INSERT ON ${HEARD_FRENCH_LINK_TABLE}`,
            backupMarkSql(BACKUP_HEARD_LINK_KIND, keySql('NEW'), 'put')
        ),
        backupTriggerSql(
            'heard_link_upd',
            `AFTER UPDATE ON ${HEARD_FRENCH_LINK_TABLE} WHEN NEW.account_id IS NOT OLD.account_id OR NEW.provider IS NOT OLD.provider`,
            backupMovedSql(BACKUP_HEARD_LINK_KIND, keySql)
        ),
        backupTriggerSql(
            'heard_link_del',
            `AFTER DELETE ON ${HEARD_FRENCH_LINK_TABLE}`,
            backupMarkSql(BACKUP_HEARD_LINK_KIND, keySql('OLD'), 'delete')
        ),
    ],
    source: [keySql('NEW'), `${HEARD_FRENCH_LINK_TABLE} NEW`],
    read(db, key) {
        const row = db
            .prepare(
                `SELECT provider FROM ${HEARD_FRENCH_LINK_TABLE} WHERE account_id = ?`
            )
            .get(key) as { provider: unknown } | undefined;
        return row !== undefined && isProvider(row.provider)
            ? { p: row.provider }
            : null;
    },
    apply(db, item) {
        if (!isAccountId(item.key)) return 'failed';
        if (item.deleted === true) {
            const gone = db
                .prepare(
                    `DELETE FROM ${HEARD_FRENCH_LINK_TABLE} WHERE account_id = ?`
                )
                .run(item.key).changes;
            return gone > 0 ? 'applied' : 'unchanged';
        }
        const provider =
            item.value === undefined || item.value === null
                ? undefined
                : item.value['p'];
        if (!isProvider(provider)) return 'failed';
        return db.prepare(UPSERT_SQL).run(item.key, provider).changes > 0
            ? 'applied'
            : 'unchanged';
    },
    // A link new on this PC: the titles branch is read at the next start,
    // even when it was not due this time (C298 b). Read in this same
    // read-back, its date is written again right after it.
    afterApply(db) {
        db.prepare('DELETE FROM app_state WHERE key = ?').run(
            HEARD_READ_BACK_KEY
        );
    },
};

/**
 * The old accounts of the links a read-back brought (`backup-restore.ts`):
 * the titles under their hashed id are tied to them — the titles only.
 */
export function heardLinkedAccounts(
    items: readonly {
        readonly kind: string;
        readonly key: string;
        readonly deleted?: boolean;
    }[]
): string[] {
    const out: string[] = [];
    for (const item of items) {
        if (item.kind === BACKUP_HEARD_LINK_KIND && item.deleted !== true)
            out.push(item.key);
    }
    return out;
}
