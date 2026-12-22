import express, { Router } from 'express';
import {
    AURORA_PLAYING_MAX_STREAMS,
    AURORA_PLAYING_MAX_URL,
    AURORA_PLAYING_TTL_MS,
    type AuroraPlayingState,
} from '@iptvnator/shared/interfaces';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';

/** At most this many devices at once (a family's phones, not a crowd). */
const MAX_DEVICES = 16;

/**
 * T3, step 5: what each device reads now, in memory only — never written to
 * the database, gone with the server — and each report a while
 * (`AURORA_PLAYING_TTL_MS`): a phone that dies stops counting by itself.
 */
export function createAuroraPlayingRouter(
    storage: ServerStorage,
    now: () => number = Date.now
): Router {
    const router = Router();
    const json = express.json({ limit: '32kb' });
    const devices = new Map<string, { urls: string[]; until: number }>();

    const state = (): AuroraPlayingState => {
        const at = now();
        const urls = new Set<string>();
        let first: number | null = null;
        for (const [device, report] of devices) {
            if (report.until <= at) {
                devices.delete(device);
                continue;
            }
            for (const url of report.urls) urls.add(url);
            first =
                first === null ? report.until : Math.min(first, report.until);
        }
        return {
            urls: [...urls],
            expiresInMs: first === null ? null : first - at,
        };
    };

    router.use('/aurora/playing', (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (req.get('x-iptvnator-instance-id') !== storage.database.instanceId)
            throw new StorageRequestError(
                409,
                'instance_changed',
                'Verify the server identity before saying what plays.'
            );
        next();
    });

    router.get('/aurora/playing', (_req, res) => {
        res.json(state());
    });

    router.put('/aurora/playing', json, (req, res) => {
        const { device, urls } = requireReport(req.body);
        state(); // the run-out ones leave first
        if (!urls.length) devices.delete(device);
        else {
            if (!devices.has(device) && devices.size >= MAX_DEVICES)
                throw new StorageRequestError(
                    429,
                    'too_many_devices',
                    'Too many devices say they play.'
                );
            devices.set(device, { urls, until: now() + AURORA_PLAYING_TTL_MS });
        }
        res.json(state());
    });

    return router;
}

function requireReport(body: unknown): { device: string; urls: string[] } {
    const invalid = () =>
        new StorageRequestError(
            400,
            'invalid_body',
            'Expected { device, urls: [address] }.'
        );
    const value = body as { device?: unknown; urls?: unknown } | undefined;
    const device = value?.device;
    if (typeof device !== 'string' || !/^[\w-]{1,64}$/.test(device))
        throw invalid();
    if (
        !Array.isArray(value?.urls) ||
        value.urls.length > AURORA_PLAYING_MAX_STREAMS
    )
        throw invalid();
    const urls = new Set<string>();
    for (const url of value.urls) {
        if (
            typeof url !== 'string' ||
            url.length > AURORA_PLAYING_MAX_URL ||
            !/^https?:\/\//i.test(url)
        )
            throw invalid();
        urls.add(url);
    }
    return { device, urls: [...urls] };
}
