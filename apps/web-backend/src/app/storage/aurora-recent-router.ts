import express, { Router } from 'express';
import {
    AURORA_RECENT_PATH,
    HOSTED_MIRROR_HEADER,
    parseAuroraRecent,
    type AuroraRecent,
    type AuroraRecentLists,
} from '@iptvnator/shared/interfaces';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';

/**
 * 3R-TEL-ACCUEIL-NOUVEAUTES-F5: the newest titles of the PC's Home, put by the
 * PC (`hosted-recent-push.ts`), read by the phone's Home. Kept in the server's
 * base (a restart keeps them) and in memory; a title of an account gone from
 * the server is never served.
 */
export const AURORA_RECENT_STATE_KEY = 'aurora:recent';

const ROUTE = AURORA_RECENT_PATH.replace(/^\/v1/, '');
const INSTANCE_HEADER = 'x-iptvnator-instance-id';
/** 96 rows at most: 46 KB on Hugo's base (10 Dec 2026), 568 B the longest row. */
const BODY_LIMIT = '1mb';

export function createAuroraRecentRouter(storage: ServerStorage): Router {
    const router = Router();
    const json = express.json({ limit: BODY_LIMIT });
    /** `undefined`: not read from the base yet; `null`: none put. */
    let kept: AuroraRecent | null | undefined;

    const load = (): AuroraRecent | null => {
        if (kept === undefined) {
            let saved: unknown = null;
            try {
                saved = JSON.parse(
                    storage.playlists.getAppState(AURORA_RECENT_STATE_KEY) ??
                        'null'
                );
            } catch {
                // A damaged value: as if none had been put.
            }
            kept = parseAuroraRecent(saved);
        }
        return kept;
    };

    router.use(ROUTE, (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        // The phone may read without it; whoever sends it means this server.
        const instance = req.get(INSTANCE_HEADER);
        if (instance !== undefined && instance !== storage.database.instanceId)
            throw instanceChanged();
        next();
    });

    router.get(ROUTE, (_req, res) => {
        const recent = load();
        if (!recent)
            throw new StorageRequestError(
                404,
                'no_recent',
                'No newest titles put yet.'
            );
        const held = new Map<string, boolean>();
        const exists = (account: string) => {
            let known = held.get(account);
            if (known === undefined) {
                known = storage.playlists.exists(account);
                held.set(account, known);
            }
            return known;
        };
        const served = (lists: AuroraRecentLists): AuroraRecentLists => ({
            movies: lists.movies.filter((row) => exists(row.playlist_id)),
            series: lists.series.filter((row) => exists(row.playlist_id)),
        });
        res.status(200).json({
            version: recent.version,
            french: served(recent.french),
            all: served(recent.all),
        });
    });

    router.put(ROUTE, json, (req, res) => {
        if (!req.get(HOSTED_MIRROR_HEADER))
            throw new StorageRequestError(
                403,
                'pc_only',
                'Only the PC puts its newest titles.'
            );
        if (req.get(INSTANCE_HEADER) !== storage.database.instanceId)
            throw instanceChanged();
        const recent = parseAuroraRecent(req.body);
        if (!recent)
            throw new StorageRequestError(
                400,
                'invalid_recent',
                'Expected { version, french: { movies, series }, all: { movies, series } }.'
            );
        storage.playlists.setAppState(
            AURORA_RECENT_STATE_KEY,
            JSON.stringify(recent)
        );
        kept = recent;
        res.status(204).end();
    });

    return router;
}

const instanceChanged = () =>
    new StorageRequestError(
        409,
        'instance_changed',
        'Verify the server identity before reading or putting the newest titles.'
    );
