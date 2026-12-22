import type Database from 'better-sqlite3';
import {
    backupAccountStaysSql,
    backupMarkSql,
    backupMovedSql,
    backupTriggerSql,
    type BackupKindModule,
} from './backup-kind';

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:25 and 21:43: « tout ce qui
 * prend peu de place dans Firebase, sauf les téléchargements »): the source
 * pinned for a film (`vod_source_pins`), so a second PC plays it from there.
 *
 * `content_id` is the provider's id of the title in that account — the Xtream
 * `stream_id` (`vod-source-pins.schema.ts`; a pin is written from a candidate
 * whose `contentId` is the row's `xtreamId`, `vod-source-discovery.service.ts`),
 * the portal's own id for Stalker and M3U — never a local `content.id`. The
 * same on every PC of the account, it travels as it is, as the app's own
 * archive restore does (`xtream-deferred-restore.ts`).
 */

type Row = 'NEW' | 'OLD';

interface PinValue {
    readonly playlist_id: string;
    readonly content_id: number;
    readonly portal_type: string;
}

const PORTAL_TYPES = ['xtream', 'stalker', 'm3u'];
const COLUMNS = ['match_key', 'playlist_id', 'content_id', 'portal_type'];
const keySql = (row: Row): string => `${row}.match_key`;
const CHANGED = COLUMNS.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(' OR ');

const UPSERT =
    'INSERT INTO vod_source_pins (match_key, playlist_id, content_id, portal_type, updated_at) VALUES (?, ?, ?, ?, ?) ' +
    'ON CONFLICT(match_key) DO UPDATE SET playlist_id = excluded.playlist_id, content_id = excluded.content_id, ' +
    'portal_type = excluded.portal_type, updated_at = excluded.updated_at';

const pinHere = (
    db: Database.Database,
    matchKey: string
): PinValue | undefined =>
    db
        .prepare(
            'SELECT playlist_id, content_id, portal_type FROM vod_source_pins WHERE match_key = ?'
        )
        .get(matchKey) as PinValue | undefined;

/** The pin a remote value asks for; `null` when it cannot be read. */
function pinAsked(value: unknown): PinValue | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return null;
    const fields = value as Record<string, unknown>;
    const playlistId = fields['playlist_id'];
    const contentId = fields['content_id'];
    const portalType = fields['portal_type'];
    if (
        typeof playlistId !== 'string' ||
        playlistId === '' ||
        typeof contentId !== 'number' ||
        !Number.isSafeInteger(contentId) ||
        typeof portalType !== 'string' ||
        PORTAL_TYPES.indexOf(portalType) < 0
    )
        return null;
    return {
        playlist_id: playlistId,
        content_id: contentId,
        portal_type: portalType,
    };
}

/** The item's time, as the app stamps a pin; now when it cannot be read. */
function stampOf(at: unknown): string {
    const ms =
        typeof at === 'number' && Math.abs(at) <= 8.64e15 ? at : Date.now();
    return new Date(ms).toISOString();
}

export const BACKUP_PIN_MODULE: BackupKindModule = {
    kind: 'pin',
    branch: 'pins',
    shape: 'sealed',
    // The same choice saved again only moves `updated_at`: no mark. A pin
    // gone with its account (a cascade) marks nothing: the account's covers it.
    triggers: [
        backupTriggerSql(
            'pin_ins',
            'AFTER INSERT ON vod_source_pins',
            backupMarkSql('pin', keySql('NEW'), 'put')
        ),
        backupTriggerSql(
            'pin_upd',
            `AFTER UPDATE OF ${COLUMNS.join(', ')} ON vod_source_pins WHEN ${CHANGED}`,
            backupMovedSql('pin', keySql)
        ),
        backupTriggerSql(
            'pin_del',
            'AFTER DELETE ON vod_source_pins',
            backupMarkSql(
                'pin',
                keySql('OLD'),
                'delete',
                backupAccountStaysSql('OLD')
            )
        ),
    ],
    source: [keySql('NEW'), 'vod_source_pins NEW'],
    read(db, key) {
        const row =
            typeof key === 'string' && key !== ''
                ? pinHere(db, key)
                : undefined;
        if (row === undefined) return null;
        return {
            playlist_id: row.playlist_id,
            portal_type: row.portal_type,
            content_id: row.content_id,
        };
    },
    apply(db, item) {
        const key = item.key;
        if (typeof key !== 'string' || key === '') return 'failed';
        if (item.deleted === true) {
            const gone = db
                .prepare('DELETE FROM vod_source_pins WHERE match_key = ?')
                .run(key);
            return gone.changes > 0 ? 'applied' : 'unchanged';
        }
        const pin = pinAsked(item.value);
        if (pin === null) return 'failed';
        const account = db
            .prepare('SELECT 1 FROM playlists WHERE id = ?')
            .get(pin.playlist_id);
        if (account === undefined) return 'waiting';
        const current = pinHere(db, key);
        if (
            current !== undefined &&
            current.playlist_id === pin.playlist_id &&
            current.content_id === pin.content_id &&
            current.portal_type === pin.portal_type
        )
            return 'unchanged';
        const { changes } = db
            .prepare(UPSERT)
            .run(
                key,
                pin.playlist_id,
                pin.content_id,
                pin.portal_type,
                stampOf(item.at)
            );
        return changes > 0 ? 'applied' : 'unchanged';
    },
};
