import express, { Router } from 'express';
import { keepPlaybackCut } from '@iptvnator/shared/database';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';

/**
 * 3R-FILM-COUPE-DIAGNOSTIC-MUET-F1 (C647 B, Hugo, 22 Dec 2026 at 21:35):
 * a phone tells its PC each film its provider cut — `coupures.jsonl`, in this
 * server's data. Only what {@link keepPlaybackCut} reads is kept: no address,
 * no title, no account.
 */
export function createAuroraCutsRouter(storage: ServerStorage): Router {
    const router = Router();
    router.post('/aurora/cuts', express.json({ limit: '1kb' }), (req, res) => {
        if (req.get('x-iptvnator-instance-id') !== storage.database.instanceId)
            throw new StorageRequestError(
                409,
                'instance_changed',
                'Verify the server identity before telling a cut.'
            );
        if (!keepPlaybackCut(req.body))
            throw new StorageRequestError(
                400,
                'invalid_body',
                'Expected { at, positionSeconds, durationSeconds, place, attempts, end }.'
            );
        res.set('Cache-Control', 'no-store').json({});
    });
    return router;
}
