import express, { Router } from 'express';
import { HOSTED_MIRROR_HEADER } from '@iptvnator/shared/interfaces';
import {
    AURORA_CATEGORY_ANSWER_TTL_MS,
    AURORA_CATEGORY_MAX_REQUESTS,
    AURORA_CATEGORY_PENDING_TTL_MS,
    isAuroraCategoryRequestId,
    parseAuroraCategoryRequest,
    type AuroraCategoryAnswer,
    type AuroraCategoryRequest,
} from '@iptvnator/shared/interfaces/aurora-categories';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';

interface Kept {
    request: AuroraCategoryRequest;
    state: AuroraCategoryAnswer['state'];
    ok?: boolean;
    until: number;
}

const ROUTE = '/aurora/categories/requests';

/**
 * 3R-TEL-CATEGORIES-GERER-F5, the server's side: the phone's hidden and shown
 * categories, for the PC to write in its base, and the PC's answers — in
 * memory only, never written to the database, gone with the server, as the
 * TV's requests (`aurora-tv-router.ts`). A request the PC does not take
 * within 10 s is dropped (the PC is away); an answer is kept 2 min for the
 * phone. Only the PC (its mirror's header) takes requests and answers; a
 * phone asks and reads.
 */
export function createAuroraCategoriesRouter(
    storage: ServerStorage,
    now: () => number = Date.now
): Router {
    const router = Router();
    // Up to 3 lists of 20 000 ids (`AURORA_CATEGORY_MAX_IDS`).
    const json = express.json({ limit: '1mb' });
    const kept = new Map<string, Kept>();

    const sweep = () => {
        const at = now();
        for (const [id, entry] of kept) if (entry.until <= at) kept.delete(id);
    };
    // Not done yet: no `ok` (JSON leaves an undefined one out).
    const answer = (entry: Kept): AuroraCategoryAnswer => ({
        state: entry.state,
        ok: entry.ok,
    });
    const requirePc = (req: express.Request) => {
        if (!req.get(HOSTED_MIRROR_HEADER))
            throw new StorageRequestError(
                403,
                'pc_only',
                'Only the PC takes and answers the category requests.'
            );
    };
    const entryOf = (id: unknown) => {
        sweep();
        const entry = isAuroraCategoryRequestId(id) ? kept.get(id) : undefined;
        if (!entry)
            throw new StorageRequestError(
                404,
                'unknown_request',
                'No such category request (or it ran out).'
            );
        return entry;
    };

    router.use(ROUTE, (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (req.get('x-iptvnator-instance-id') !== storage.database.instanceId)
            throw new StorageRequestError(
                409,
                'instance_changed',
                'Verify the server identity before changing the categories.'
            );
        next();
    });

    // The phone asks.
    router.post(ROUTE, json, (req, res) => {
        const request = parseAuroraCategoryRequest(req.body);
        if (!request)
            throw new StorageRequestError(
                400,
                'invalid_body',
                'Expected { id, account, type, hide, show, shownByHand? }.'
            );
        sweep();
        if (kept.has(request.id))
            throw new StorageRequestError(
                409,
                'duplicate_request',
                'This request was already sent.'
            );
        if (kept.size >= AURORA_CATEGORY_MAX_REQUESTS)
            throw new StorageRequestError(
                429,
                'too_many_requests',
                'Too many category requests wait.'
            );
        const entry: Kept = {
            request,
            state: 'pending',
            until: now() + AURORA_CATEGORY_PENDING_TTL_MS,
        };
        kept.set(request.id, entry);
        res.status(202).json(answer(entry));
    });

    // The PC takes the waiting ones, oldest first; each is then its own.
    router.get(ROUTE, (req, res) => {
        requirePc(req);
        sweep();
        const requests: AuroraCategoryRequest[] = [];
        for (const entry of kept.values()) {
            if (entry.state !== 'pending') continue;
            entry.state = 'taken';
            entry.until = now() + AURORA_CATEGORY_ANSWER_TTL_MS;
            requests.push(entry.request);
        }
        res.json({ requests });
    });

    // The phone reads its answer.
    router.get(`${ROUTE}/:id`, (req, res) => {
        res.json(answer(entryOf(req.params['id'])));
    });

    // The PC answers.
    router.put(`${ROUTE}/:id`, json, (req, res) => {
        requirePc(req);
        const entry = entryOf(req.params['id']);
        const ok = (req.body as { ok?: unknown } | undefined)?.ok;
        if (typeof ok !== 'boolean')
            throw new StorageRequestError(
                400,
                'invalid_body',
                'Expected { ok: boolean }.'
            );
        entry.state = 'done';
        entry.ok = ok;
        entry.until = now() + AURORA_CATEGORY_ANSWER_TTL_MS;
        res.json(answer(entry));
    });

    return router;
}
