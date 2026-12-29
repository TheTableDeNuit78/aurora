import express, { Router } from 'express';
import {
    AURORA_TV_ANSWER_TTL_MS,
    AURORA_TV_MAX_REQUESTS,
    AURORA_TV_PENDING_TTL_MS,
    HOSTED_MIRROR_HEADER,
    isAuroraTvRequestId,
    parseAuroraTvRequest,
    type AuroraTvAnswer,
    type AuroraTvRequest,
    type AuroraTvResult,
    type AuroraTvStatusState,
    type CastPlaybackStatus,
} from '@iptvnator/shared/interfaces';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';

interface Kept {
    request: AuroraTvRequest;
    state: AuroraTvAnswer['state'];
    result?: AuroraTvResult;
    until: number;
}

const RESULT_KINDS = new Set([
    'discover',
    'start',
    'control',
    'take-film',
    'error',
]);

/**
 * C249 b, the server's side: the phone's requests for the TV, the PC's
 * answers and the TV's state, in memory only — never written to the
 * database, gone with the server. A request the PC does not take within
 * 10 s is dropped (the PC is away); an answer is kept 60 s for the phone.
 * Only the PC (its mirror's header) takes requests, answers and says the
 * TV's state; a phone asks and reads.
 */
export function createAuroraTvRouter(
    storage: ServerStorage,
    now: () => number = Date.now
): Router {
    const router = Router();
    const json = express.json({ limit: '256kb' });
    const kept = new Map<string, Kept>();
    let status: CastPlaybackStatus | null = null;

    const sweep = () => {
        const at = now();
        for (const [id, entry] of kept) if (entry.until <= at) kept.delete(id);
    };
    const answer = (entry: Kept): AuroraTvAnswer => ({
        state: entry.state,
        ...(entry.result ? { result: entry.result } : {}),
    });
    const requirePc = (req: express.Request) => {
        if (!req.get(HOSTED_MIRROR_HEADER))
            throw new StorageRequestError(
                403,
                'pc_only',
                'Only the PC takes, answers and tells the TV state.'
            );
    };

    router.use('/aurora/tv', (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (req.get('x-iptvnator-instance-id') !== storage.database.instanceId)
            throw new StorageRequestError(
                409,
                'instance_changed',
                'Verify the server identity before asking for the TV.'
            );
        next();
    });

    // The phone asks.
    router.post('/aurora/tv/requests', json, (req, res) => {
        const request = parseAuroraTvRequest(req.body);
        if (!request)
            throw new StorageRequestError(
                400,
                'invalid_body',
                'Expected { id, kind: discover | start | control | take-film }.'
            );
        sweep();
        if (kept.has(request.id))
            throw new StorageRequestError(
                409,
                'duplicate_request',
                'This request was already sent.'
            );
        if (kept.size >= AURORA_TV_MAX_REQUESTS)
            throw new StorageRequestError(
                429,
                'too_many_requests',
                'Too many TV requests wait.'
            );
        const entry: Kept = {
            request,
            state: 'pending',
            until: now() + AURORA_TV_PENDING_TTL_MS,
        };
        kept.set(request.id, entry);
        res.status(202).json(answer(entry));
    });

    // The PC takes the waiting ones, oldest first; each is then its own.
    router.get('/aurora/tv/requests', (req, res) => {
        requirePc(req);
        sweep();
        const requests: AuroraTvRequest[] = [];
        for (const entry of kept.values()) {
            if (entry.state !== 'pending') continue;
            entry.state = 'taken';
            entry.until = now() + AURORA_TV_ANSWER_TTL_MS;
            requests.push(entry.request);
        }
        res.json({ requests });
    });

    // The phone reads its answer.
    router.get('/aurora/tv/requests/:id', (req, res) => {
        sweep();
        const entry = isAuroraTvRequestId(req.params['id'])
            ? kept.get(req.params['id'])
            : undefined;
        if (!entry)
            throw new StorageRequestError(
                404,
                'unknown_request',
                'No such TV request (or it ran out).'
            );
        res.json(answer(entry));
    });

    // The PC answers.
    router.put('/aurora/tv/requests/:id', json, (req, res) => {
        requirePc(req);
        sweep();
        const entry = isAuroraTvRequestId(req.params['id'])
            ? kept.get(req.params['id'])
            : undefined;
        if (!entry)
            throw new StorageRequestError(
                404,
                'unknown_request',
                'No such TV request (or it ran out).'
            );
        const result = (req.body as { result?: AuroraTvResult } | undefined)
            ?.result;
        if (
            !result ||
            typeof result !== 'object' ||
            !RESULT_KINDS.has(result.kind)
        )
            throw new StorageRequestError(
                400,
                'invalid_body',
                'Expected { result: { kind } }.'
            );
        entry.state = 'done';
        entry.result = result;
        entry.until = now() + AURORA_TV_ANSWER_TTL_MS;
        res.json(answer(entry));
    });

    router.get('/aurora/tv/status', (_req, res) => {
        const state: AuroraTvStatusState = { status };
        res.json(state);
    });

    // The PC says what the TV does (null: nothing sent, or stopped and gone).
    router.put('/aurora/tv/status', json, (req, res) => {
        requirePc(req);
        const next = (req.body as { status?: unknown } | undefined)?.status;
        if (
            next !== null &&
            (!next ||
                typeof next !== 'object' ||
                typeof (next as CastPlaybackStatus).state !== 'string')
        )
            throw new StorageRequestError(
                400,
                'invalid_body',
                'Expected { status: CastPlaybackStatus | null }.'
            );
        status = next as CastPlaybackStatus | null;
        const state: AuroraTvStatusState = { status };
        res.json(state);
    });

    return router;
}
