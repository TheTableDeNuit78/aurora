import type Database from 'better-sqlite3';
import {
    backupMarkSql,
    backupMovedSql,
    backupTriggerSql,
    type BackupKindModule,
} from './backup-kind';

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:25 and 21:43: « tout ce qui
 * prend peu de place dans Firebase, sauf les téléchargements »): the EPG
 * links chosen by hand (`epg_channel_mappings`, `epg-mapping.operations.ts`),
 * so a second PC shows the same guide for the same channels.
 */

type Row = 'NEW' | 'OLD';

interface LinkValue {
    readonly epg_channel_id: string;
    readonly playlist_id: string | null;
}

const COLUMNS = ['channel_key', 'epg_channel_id', 'playlist_id'];
const keySql = (row: Row): string => `${row}.channel_key`;
const CHANGED = COLUMNS.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(' OR ');

const UPSERT =
    'INSERT INTO epg_channel_mappings (channel_key, epg_channel_id, playlist_id) VALUES (?, ?, ?) ' +
    'ON CONFLICT(channel_key) DO UPDATE SET epg_channel_id = excluded.epg_channel_id, ' +
    "playlist_id = excluded.playlist_id, updated_at = datetime('now')";

const linkHere = (
    db: Database.Database,
    channelKey: string
): LinkValue | undefined =>
    db
        .prepare(
            'SELECT epg_channel_id, playlist_id FROM epg_channel_mappings WHERE channel_key = ?'
        )
        .get(channelKey) as LinkValue | undefined;

/**
 * The link a remote value asks for — an account Firebase dropped (a `null`)
 * reads as none; `null` when it cannot be read.
 */
function linkAsked(value: unknown): LinkValue | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return null;
    const fields = value as Record<string, unknown>;
    const epgChannelId = fields['epg_channel_id'];
    const playlistId = fields['playlist_id'];
    if (typeof epgChannelId !== 'string' || epgChannelId === '') return null;
    if (playlistId === undefined || playlistId === null)
        return { epg_channel_id: epgChannelId, playlist_id: null };
    return typeof playlistId === 'string'
        ? { epg_channel_id: epgChannelId, playlist_id: playlistId }
        : null;
}

export const BACKUP_EPG_LINK_MODULE: BackupKindModule = {
    kind: 'epg-link',
    branch: 'epg-links',
    shape: 'sealed',
    // The same link saved again only moves `updated_at`: no mark. No foreign
    // key ties a link to an account: its removal always marks.
    triggers: [
        backupTriggerSql(
            'epg_link_ins',
            'AFTER INSERT ON epg_channel_mappings',
            backupMarkSql('epg-link', keySql('NEW'), 'put')
        ),
        backupTriggerSql(
            'epg_link_upd',
            `AFTER UPDATE OF ${COLUMNS.join(', ')} ON epg_channel_mappings WHEN ${CHANGED}`,
            backupMovedSql('epg-link', keySql)
        ),
        backupTriggerSql(
            'epg_link_del',
            'AFTER DELETE ON epg_channel_mappings',
            backupMarkSql('epg-link', keySql('OLD'), 'delete')
        ),
    ],
    source: [keySql('NEW'), 'epg_channel_mappings NEW'],
    read(db, key) {
        const row =
            typeof key === 'string' && key !== ''
                ? linkHere(db, key)
                : undefined;
        if (row === undefined) return null;
        return row.playlist_id === null
            ? { epg_channel_id: row.epg_channel_id }
            : {
                  epg_channel_id: row.epg_channel_id,
                  playlist_id: row.playlist_id,
              };
    },
    apply(db, item) {
        const key = item.key;
        if (typeof key !== 'string' || key === '') return 'failed';
        if (item.deleted === true) {
            const gone = db
                .prepare('DELETE FROM epg_channel_mappings WHERE channel_key = ?')
                .run(key);
            return gone.changes > 0 ? 'applied' : 'unchanged';
        }
        const link = linkAsked(item.value);
        if (link === null) return 'failed';
        const current = linkHere(db, key);
        if (
            current !== undefined &&
            current.epg_channel_id === link.epg_channel_id &&
            current.playlist_id === link.playlist_id
        )
            return 'unchanged';
        const { changes } = db
            .prepare(UPSERT)
            .run(key, link.epg_channel_id, link.playlist_id);
        return changes > 0 ? 'applied' : 'unchanged';
    },
};
