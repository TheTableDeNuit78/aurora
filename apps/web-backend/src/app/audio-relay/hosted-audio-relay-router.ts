import { request as httpRequest, type IncomingMessage } from 'node:http';
import express, { type Request, type Response, type Router } from 'express';
import {
    HOSTED_AUDIO_RELAY_PATH,
    HOSTED_AUDIO_RELAY_STREAM_PATH,
    type AudioRelayOpenPayload,
    type AudioRelayOpenResult,
} from '@iptvnator/shared/interfaces';
import { createAccessGuard } from '../storage/access-guard';
import { clientAddress } from '../storage/access-attempts';
import type { AudioRelayLink } from './parent-audio-relay-link';

/** The relays the phones read at once; an older one closes. */
export const HOSTED_AUDIO_RELAY_STREAMS = 8;
/** The PC relay's tokens: 18 random bytes in base64url. */
const TOKEN = /^[A-Za-z0-9_-]{8,64}$/;
/** Idea 17: one subtitle picture of the film (`AudioRelaySubtitlePicture`). */
const PICTURE = /^\d{1,9}\.png$/;
/** What the phone's <video> needs of the relay's answer. */
const PASSED_HEADERS = ['content-type', 'cache-control', 'accept-ranges'];

type OpenRelay = (
    url: URL,
    options: { method: string },
    answer: (relayed: IncomingMessage) => void
) => ReturnType<typeof httpRequest>;

export interface HostedAudioRelayRouterOptions {
    readonly accessToken: string;
    /** The PC; null on a server it did not start (Docker): no relay. */
    readonly link: AudioRelayLink | null;
    /** Reads the PC's loopback relay (an essay gives its own). */
    readonly openRelay?: OpenRelay;
    readonly maxStreams?: number;
}

interface Stream {
    /** The PC's loopback relay: the only place the server reads. */
    readonly relayUrl: URL;
    /** The phone that opened it: no other machine reads its film. */
    readonly address: string;
}

const unavailable: AudioRelayOpenResult = { ok: false, reason: 'unavailable' };

/** The PC's answer when it is an http relay on this machine, else null. */
function loopbackRelay(url: string): URL | null {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' &&
            parsed.hostname === '127.0.0.1' &&
            parsed.pathname.startsWith('/audio-relay/') &&
            !parsed.username &&
            !parsed.password
            ? parsed
            : null;
    } catch {
        return null;
    }
}

function text(body: unknown, key: string): string | null {
    const value =
        body && typeof body === 'object'
            ? (body as Record<string, unknown>)[key]
            : undefined;
    return typeof value === 'string' ? value : null;
}

/**
 * 3R-RELAIS-IMAGE-TELEPHONE (C367 C on the phone): `true` only — anything
 * else (« true », 1, absent) keeps the picture copied, as on the PC.
 */
function flag(body: unknown, key: string): boolean {
    return (
        !!body &&
        typeof body === 'object' &&
        (body as Record<string, unknown>)[key] === true
    );
}

/** The film the phone names, or null without an address. */
function filmOf(body: unknown): AudioRelayOpenPayload | null {
    const url = text(body, 'url');
    if (!url) return null;
    return {
        url,
        userAgent: text(body, 'userAgent'),
        referer: text(body, 'referer'),
        origin: text(body, 'origin'),
        ...(flag(body, 'convertVideo') ? { convertVideo: true } : {}),
        ...(flag(body, 'rewrapVideo') ? { rewrapVideo: true } : {}),
    };
}

/**
 * C329 a (Hugo, 3 Dec 2026 at 19:25: « sur mobile certain serie je n'ai pas
 * le son »; 19:56: « A »). The phone's page opens a relay through here; the
 * PC's ffmpeg gives the film with its sound in AAC, and the phone's <video>
 * reads it at `…/stream/<token>`. A <video> sends no token header: that path
 * is open to the phone that opened the relay only, and its token is 144
 * random bits; the other routes ask for the access code like the rest.
 */
export function createHostedAudioRelayRouter(
    options: HostedAudioRelayRouterOptions
): Router {
    const router = express.Router();
    const guard = createAccessGuard(options.accessToken);
    const json = express.json({ limit: '16kb' });
    const openRelay: OpenRelay =
        options.openRelay ??
        ((url, requestOptions, answer) =>
            httpRequest(url, requestOptions, answer));
    const maxStreams = options.maxStreams ?? HOSTED_AUDIO_RELAY_STREAMS;
    const streams = new Map<string, Stream>();

    const close = (token: string) => {
        if (!streams.delete(token)) return;
        void options.link?.ask({ kind: 'close', token });
    };
    const known = (req: Request): string | null => {
        const token = req.params['token'];
        return typeof token === 'string' && streams.has(token) ? token : null;
    };

    // C416 A: a film's sound tracks, read by the PC, no relay opened — the
    // phone's menu « Langue » (its browser lists none of a file's own).
    router.post(
        `${HOSTED_AUDIO_RELAY_PATH}/tracks`,
        guard,
        json,
        async (req, res) => {
            const payload = filmOf(req.body);
            if (!payload) {
                res.status(400).json(null);
                return;
            }
            const answer = options.link
                ? await options.link.ask({ kind: 'tracks', payload })
                : null;
            res.set('Cache-Control', 'no-store').json(
                answer?.kind === 'tracks' ? answer.tracks : null
            );
        }
    );

    router.post(HOSTED_AUDIO_RELAY_PATH, guard, json, async (req, res) => {
        const payload = filmOf(req.body);
        if (!payload) {
            res.status(400).json({ ok: false, reason: 'invalid-url' });
            return;
        }
        const link = options.link;
        const answer = link ? await link.ask({ kind: 'open', payload }) : null;
        if (!answer || answer.kind !== 'open') {
            res.status(503).json(unavailable);
            return;
        }
        const result = answer.result;
        if (!result.ok) {
            res.json(result);
            return;
        }
        const relayUrl = loopbackRelay(result.url);
        if (!relayUrl || !TOKEN.test(result.token)) {
            void link?.ask({ kind: 'close', token: result.token });
            res.status(503).json(unavailable);
            return;
        }
        streams.set(result.token, {
            relayUrl,
            address: clientAddress(req.socket.remoteAddress),
        });
        while (streams.size > maxStreams)
            close(streams.keys().next().value as string);
        res.json({
            ok: true,
            token: result.token,
            url: `${HOSTED_AUDIO_RELAY_STREAM_PATH}/${result.token}`,
            ...(result.durationSeconds
                ? { durationSeconds: result.durationSeconds }
                : {}),
            // C416 A: the film's sounds, when there is a choice.
            ...(result.audioTracks ? { audioTracks: result.audioTracks } : {}),
            // 3R-TEL-SOUS-TITRES-EMBLEE-F5: its subtitles, when the PC read
            // them — a relay closed before its stream (C423 B) leaves ⚙
            // nothing to ask again.
            ...(result.subtitleTracks
                ? { subtitleTracks: result.subtitleTracks }
                : {}),
            ...(result.pictureSubtitlesOnly
                ? { pictureSubtitlesOnly: result.pictureSubtitlesOnly }
                : {}),
            // 5-TEL-FILM-SON-RETENU: the film's resume point keeps one.
            ...(result.audioCodecs ? { audioCodecs: result.audioCodecs } : {}),
        } satisfies AudioRelayOpenResult);
    });

    router.get(`${HOSTED_AUDIO_RELAY_STREAM_PATH}/:token`, (req, res) =>
        stream(req, res)
    );

    // An <img> sends no token header either: open to the same phone only.
    router.get(
        `${HOSTED_AUDIO_RELAY_STREAM_PATH}/:token/subtitle/:picture`,
        (req, res) => {
            const picture = req.params['picture'];
            if (typeof picture === 'string' && PICTURE.test(picture))
                stream(req, res, picture);
            else res.sendStatus(404);
        }
    );

    router.delete(`${HOSTED_AUDIO_RELAY_PATH}/:token`, guard, (req, res) => {
        const token = known(req);
        if (token) close(token);
        res.sendStatus(204);
    });

    router.get(
        `${HOSTED_AUDIO_RELAY_PATH}/:token/subtitles`,
        guard,
        async (req, res) => {
            const token = known(req);
            if (!token || !options.link) {
                res.sendStatus(404);
                return;
            }
            const after = Number(req.query['after']);
            const answer = await options.link.ask({
                kind: 'subtitles',
                token,
                after: Number.isFinite(after) && after > 0 ? after : 0,
            });
            res.set('Cache-Control', 'no-store').json(
                answer?.kind === 'subtitles' ? answer.update : null
            );
        }
    );

    /** The film, or one of its subtitle pictures. */
    function stream(req: Request, res: Response, picture?: string): void {
        const token = known(req);
        const entry = token ? streams.get(token) : undefined;
        if (
            !entry ||
            entry.address !== clientAddress(req.socket.remoteAddress)
        ) {
            // Another machine of the network: as if there were no such film.
            res.sendStatus(404);
            return;
        }
        const target = new URL(entry.relayUrl.href);
        if (picture) target.pathname += `/subtitle/${picture}`;
        const start = Number(req.query['start']);
        if (
            typeof req.query['start'] === 'string' &&
            Number.isFinite(start) &&
            start >= 0
        )
            target.searchParams.set('start', String(start));
        // C416 A: the sound track the phone chose, digits only.
        const audio = req.query['audio'];
        if (typeof audio === 'string' && /^\d{1,2}$/.test(audio))
            target.searchParams.set('audio', audio);
        const upstream = openRelay(
            target,
            { method: req.method === 'HEAD' ? 'HEAD' : 'GET' },
            (relayed) => {
                if (res.destroyed) {
                    relayed.destroy();
                    return;
                }
                res.status(relayed.statusCode ?? 502);
                for (const name of PASSED_HEADERS) {
                    const value = relayed.headers[name];
                    if (typeof value === 'string') res.setHeader(name, value);
                }
                relayed.pipe(res);
            }
        );
        upstream.on('error', () => {
            if (!res.headersSent) res.sendStatus(502);
            else res.destroy();
        });
        // The phone let go (a jump, another film): the PC's ffmpeg stops.
        res.on('close', () => upstream.destroy());
        upstream.end();
    }

    return router;
}
