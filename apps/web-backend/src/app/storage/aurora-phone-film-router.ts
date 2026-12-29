import express, { Router } from 'express';
import {
    AURORA_PLAYING_DEVICE_PATTERN,
    AURORA_PLAYING_PC_DEVICE,
    HOSTED_MIRROR_HEADER,
    type PhoneAppFilm,
} from '@iptvnator/shared/interfaces';
import {
    AURORA_PHONE_FILM_HOLD_MS,
    AURORA_PHONE_FILM_WAIT_MS,
    parseTakenPcFilm,
} from '@iptvnator/shared/interfaces/aurora-playing-film';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';

/** At most this many phones listen at once, as they say what they play. */
const MAX_PHONES = 16;
const ROUTE = '/aurora/playing/take';

/** The PC's question to one phone, until that one gives its film. */
interface Ask {
    heard: boolean;
    /** The time the phone has starts (again). */
    wait(): void;
    /** Its film, null when it plays none any more; undefined: no answer. */
    answer(film: PhoneAppFilm | null | undefined): void;
}

/** A device's name, never the PC's own (C407 D). */
export function isPhoneDevice(device: unknown): device is string {
    return (
        typeof device === 'string' &&
        AURORA_PLAYING_DEVICE_PATTERN.test(device) &&
        device !== AURORA_PLAYING_PC_DEVICE
    );
}

/**
 * Idea 174, the other way: « Continuer ici » on the PC takes the film its
 * phone plays. A server cannot call a phone's page, so the phone keeps one
 * request open here while its film plays (GET, 10 s, then again) and hears
 * the PC (POST) at once; it closes its player and gives its film (PUT), which
 * is the PC's answer. In memory only.
 *
 * A phone that sleeps never closes its film later for nothing: the question
 * is dropped after 8 s, and the PC is told so (504).
 */
export function createAuroraPhoneFilmRouter(
    storage: ServerStorage,
    /** The server stops: nothing stays open, it would hold the stop back. */
    stopping?: AbortSignal,
    holdMs = AURORA_PHONE_FILM_HOLD_MS,
    waitMs = AURORA_PHONE_FILM_WAIT_MS
): Router {
    const router = Router();
    // The film carries its sheet's state: as large as the TV's requests.
    const json = express.json({ limit: '256kb' });
    const phones = new Map<string, (take: boolean) => void>();
    const asks = new Map<string, Ask>();

    /** The PC's question goes to its phone once, as soon as that one listens. */
    const pass = (device: string) => {
        const ask = asks.get(device);
        const tell = phones.get(device);
        if (!ask || ask.heard || !tell) return;
        ask.heard = true;
        ask.wait();
        tell(true);
    };

    const requirePhone = (device: unknown): string => {
        if (isPhoneDevice(device)) return device;
        throw new StorageRequestError(
            400,
            'invalid_device',
            "Expected a phone's name."
        );
    };

    router.use(ROUTE, (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (req.get('x-iptvnator-instance-id') !== storage.database.instanceId)
            throw new StorageRequestError(
                409,
                'instance_changed',
                'Verify the server identity before asking for a film.'
            );
        if (stopping?.aborted)
            throw new StorageRequestError(503, 'stopping', 'The server stops.');
        next();
    });

    // The phone listens.
    router.get(ROUTE, (req, res) => {
        const device = requirePhone(req.query['device']);
        // Its older request: its page went, or another page of it listens.
        phones.get(device)?.(false);
        if (phones.size >= MAX_PHONES)
            throw new StorageRequestError(
                429,
                'too_many_devices',
                'Too many phones listen.'
            );
        const leave = () => {
            clearTimeout(timer);
            if (phones.get(device) === tell) phones.delete(device);
        };
        const tell = (take: boolean) => {
            leave();
            if (stopping?.aborted) res.set('Connection', 'close');
            res.json({ take });
        };
        const timer = setTimeout(tell, holdMs, false);
        phones.set(device, tell);
        res.once('close', leave);
        pass(device);
    });

    // The PC asks for the film of one of them, and waits for it.
    router.post(ROUTE, json, (req, res) => {
        if (!req.get(HOSTED_MIRROR_HEADER))
            throw new StorageRequestError(
                403,
                'pc_only',
                "Only the PC takes a phone's film."
            );
        const device = requirePhone(
            (req.body as { device?: unknown } | undefined)?.device
        );
        asks.get(device)?.answer(undefined);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const leave = () => {
            clearTimeout(timer);
            if (asks.get(device) === ask) asks.delete(device);
        };
        const ask: Ask = {
            heard: false,
            wait: () => {
                clearTimeout(timer);
                timer = setTimeout(ask.answer, waitMs, undefined);
            },
            answer: (film) => {
                leave();
                if (film !== undefined) res.json({ film });
                else
                    res.status(504).json({
                        message: 'The phone does not answer.',
                        status: 504,
                        code: 'phone_away',
                    });
            },
        };
        asks.set(device, ask);
        ask.wait();
        res.once('close', leave);
        pass(device);
    });

    // The phone gives it: the PC's answer.
    router.put(ROUTE, json, (req, res) => {
        const body = req.body as
            { device?: unknown; film?: unknown } | undefined;
        const ask = asks.get(requirePhone(body?.device));
        if (!ask?.heard)
            throw new StorageRequestError(
                409,
                'not_asked',
                'The PC does not wait for this film any more.'
            );
        ask.answer(parseTakenPcFilm(body?.film));
        res.json({});
    });

    stopping?.addEventListener('abort', () => {
        for (const tell of [...phones.values()]) tell(false);
        for (const ask of [...asks.values()]) ask.answer(undefined);
    });

    return router;
}
