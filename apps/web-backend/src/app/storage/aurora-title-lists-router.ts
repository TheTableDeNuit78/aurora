import express, { Router } from 'express';
import {
    auroraTitleListsHoldMore,
    auroraTitleListsText,
    mergeAuroraTitleLists,
    parseAuroraTitleLists,
    type AuroraTitleListsState,
} from '@iptvnator/shared/interfaces/aurora-sync';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';

/** The lists merged from every device, and how many times they moved. */
export const AURORA_TITLE_LISTS_KEY = 'aurora:title-lists';
export const AURORA_TITLE_LISTS_REVISION_KEY = 'aurora:title-lists-revision';
/** 1 000 titles and their traces, a name and a picture's address each. */
const BODY_LIMIT = '2mb';

/**
 * Idea 122 (Hugo, 22 Dec 2026): his lists of films and series, shared by the
 * PC and its phone. The server keeps one text, each device's merged into it
 * title by title, the latest gesture winning; it moves on only when a device
 * says something it did not know.
 */
export function createAuroraTitleListsRouter(storage: ServerStorage): Router {
    const router = Router();
    const { playlists } = storage;
    const revisionNow = () => {
        const value = Number(
            playlists.getAppState(AURORA_TITLE_LISTS_REVISION_KEY) ?? 0
        );
        return Number.isSafeInteger(value) && value > 0 ? value : 0;
    };
    const kept = () =>
        parseAuroraTitleLists(playlists.getAppState(AURORA_TITLE_LISTS_KEY));

    // A device's revision means something on this server only.
    router.use('/aurora/title-lists', (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (req.get('x-iptvnator-instance-id') !== storage.database.instanceId)
            throw new StorageRequestError(
                409,
                'instance_changed',
                'Verify the server identity before syncing lists.'
            );
        next();
    });

    router.get('/aurora/title-lists', (req, res) => {
        const since = requireSince(req.query['since'] ?? '0');
        const revision = revisionNow();
        res.json({
            revision,
            lists:
                since === revision
                    ? null
                    : playlists.getAppState(AURORA_TITLE_LISTS_KEY),
        } satisfies AuroraTitleListsState);
    });

    router.post(
        '/aurora/title-lists',
        express.json({ limit: BODY_LIMIT }),
        (req, res) => {
            const body = req.body as
                { since?: unknown; lists?: unknown } | undefined;
            requireSince(body?.since);
            const theirs = requireLists(body?.lists);
            const answer = storage.database.transaction(
                (): AuroraTitleListsState => {
                    const mine = kept();
                    let revision = revisionNow();
                    let merged = mine;
                    if (auroraTitleListsHoldMore(theirs, mine)) {
                        merged = mergeAuroraTitleLists(mine, theirs);
                        playlists.setAppState(
                            AURORA_TITLE_LISTS_KEY,
                            auroraTitleListsText(merged)
                        );
                        playlists.setAppState(
                            AURORA_TITLE_LISTS_REVISION_KEY,
                            String(++revision)
                        );
                    }
                    return {
                        revision,
                        lists: auroraTitleListsHoldMore(merged, theirs)
                            ? auroraTitleListsText(merged)
                            : null,
                    };
                }
            );
            res.json(answer);
        }
    );

    return router;
}

function requireSince(value: unknown): number {
    const since = typeof value === 'string' ? Number(value) : value;
    if (typeof since !== 'number' || !Number.isSafeInteger(since) || since < 0)
        throw new StorageRequestError(
            400,
            'invalid_since',
            'Expected a revision.'
        );
    return since;
}

/** The lists of the body: a JSON array's text, whatever is wrong left out. */
function requireLists(value: unknown) {
    let isArray = false;
    try {
        isArray = typeof value === 'string' && Array.isArray(JSON.parse(value));
    } catch {
        // Not a text of lists: refused below.
    }
    if (!isArray)
        throw new StorageRequestError(
            400,
            'invalid_body',
            'Expected { since, lists: "[…]" }.'
        );
    return parseAuroraTitleLists(value as string);
}
