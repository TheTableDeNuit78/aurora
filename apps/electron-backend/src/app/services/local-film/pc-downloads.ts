import type {
    AuroraPcDownload,
    AuroraPcDownloadAsk,
    AuroraPcDownloadResult,
    ElectronBridgeDownloadStartPayload,
    ElectronBridgeDownloadStartResult,
    Playlist,
} from '@iptvnator/shared/interfaces';
import { and, desc, inArray } from 'drizzle-orm';
import type { AppDatabase } from '../../database/database.types';
import * as schema from '../../database/schema';
import type { SharedAccount } from './pc-films';

/** What the phone's list holds at most: the queue, and what failed last. */
const PC_DOWNLOADS_LIMIT = 200;

/** The PC's own way to do it: the functions its page's buttons call. */
export interface PcDownloadActions {
    readonly start: (
        order: ElectronBridgeDownloadStartPayload
    ) => Promise<ElectronBridgeDownloadStartResult>;
    readonly pause: (id: number) => Promise<boolean>;
    readonly resume: (
        id: number,
        folder: string
    ) => Promise<{ readonly success: boolean }>;
    /** « Réessayer », for one that failed. */
    readonly retry: PcDownloadActions['resume'];
    /** Where he keeps his films: never a place the phone would name. */
    readonly folder: () => Promise<string>;
}

type Account = Pick<
    Playlist,
    '_id' | 'serverUrl' | 'backupServerUrls' | 'username' | 'password'
>;

/** Idea 143: what is on its way on the PC, for the buttons of its phone. */
export async function listPcDownloads(
    db: AppDatabase,
    accounts: readonly SharedAccount[]
): Promise<AuroraPcDownload[]> {
    if (accounts.length === 0) return [];
    const remoteOf = new Map(
        accounts.map((account) => [account.pcId, account.remoteId])
    );
    const rows = await db
        .select()
        .from(schema.downloads)
        .where(
            and(
                inArray(schema.downloads.status, [
                    'queued',
                    'downloading',
                    'paused',
                    'failed',
                ]),
                inArray(schema.downloads.contentType, ['vod', 'episode']),
                inArray(schema.downloads.playlistId, [...remoteOf.keys()])
            )
        )
        .orderBy(desc(schema.downloads.id))
        .limit(PC_DOWNLOADS_LIMIT);
    return rows.map((row) => ({
        id: row.id,
        playlistId: remoteOf.get(row.playlistId) as string,
        contentType: row.contentType as AuroraPcDownload['contentType'],
        xtreamId: row.xtreamId,
        status: row.status as AuroraPcDownload['status'],
        percent: row.totalBytes
            ? Math.min(
                  100,
                  Math.floor(
                      (100 * (row.bytesDownloaded ?? 0)) / row.totalBytes
                  )
              )
            : null,
    }));
}

/**
 * Whether this address is a film or an episode of this very account: its
 * server, or one of its others, and its own name. The PC downloads nothing
 * else for a phone.
 */
export function isAddressOfAccount(url: string, account: Account): boolean {
    if (!URL.canParse(url) || !account.username || !account.password)
        return false;
    const asked = new URL(url);
    const [file, password, username, kind] = asked.pathname
        .split('/')
        .reverse();
    return (
        [account.serverUrl, ...(account.backupServerUrls ?? [])].some(
            (server) =>
                !!server &&
                URL.canParse(server) &&
                new URL(server).origin === asked.origin
        ) &&
        (kind === 'movie' || kind === 'series') &&
        decoded(username) === account.username &&
        decoded(password) === account.password &&
        /^\d+\.\w+$/.test(file)
    );
}

function decoded(part: string): string {
    try {
        return decodeURIComponent(part);
    } catch {
        return part;
    }
}

/** Does what the phone asked, as the PC's own button; never throws. */
export async function doPcDownload(
    ask: AuroraPcDownloadAsk,
    db: AppDatabase,
    accounts: readonly SharedAccount[],
    playlists: readonly Account[],
    actions: PcDownloadActions
): Promise<AuroraPcDownloadResult> {
    try {
        if (ask.action !== 'start') {
            // Only one the phone is shown: never another account's.
            const status = (await listPcDownloads(db, accounts)).find(
                ({ id }) => id === ask.id
            )?.status;
            if (!status) return { success: false };
            const moving = status === 'queued' || status === 'downloading';
            // Done meanwhile on the PC: the phone's button was a little late.
            if (moving === (ask.action === 'resume')) return { success: true };
            if (moving) return { success: await actions.pause(ask.id) };
            const again = status === 'failed' ? actions.retry : actions.resume;
            const { success } = await again(ask.id, await actions.folder());
            return { success };
        }
        const { order } = ask;
        const pcId = accounts.find(
            ({ remoteId }) => remoteId === order.playlistId
        )?.pcId;
        const account = playlists.find(({ _id }) => _id === pcId);
        if (!pcId || !account || !isAddressOfAccount(order.url, account))
            return { success: false };
        const { success, reason } = await actions.start({
            ...order,
            playlistId: pcId,
            downloadFolder: await actions.folder(),
        });
        return { success, ...(reason ? { reason } : {}) };
    } catch (error) {
        console.error('[Downloads] Asked from the phone, not done:', error);
        return { success: false };
    }
}
