import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import {
    AURORA_PC_DOWNLOADS_PATH,
    AURORA_PC_FILM_STREAM_PATH,
    AURORA_PC_FILMS_PATH,
    parseAuroraPcDownloadAsk,
} from '@iptvnator/shared/interfaces';
import express, { type Request, type Response, type Router } from 'express';
import type {
    AudioRelayAsk,
    AudioRelayLink,
} from '../audio-relay/parent-audio-relay-link';
import { clientAddress } from '../storage/access-attempts';
import { createAccessGuard } from '../storage/access-guard';

/** The films the phones may read at once; the one left longest ago goes. */
export const HOSTED_PC_FILMS_OPEN = 8;
const TOKEN_BYTES = 18;
/** An address this server gave for a film, whatever its own name. */
const GIVEN = new RegExp(`${AURORA_PC_FILM_STREAM_PATH}/([\\w-]{24})/`);
/** What the phone's <video> needs of the PC's answer: its jumps too. */
const PASSED_HEADERS = [
    'accept-ranges',
    'cache-control',
    'content-length',
    'content-range',
    'content-type',
];

interface OpenFilm {
    /** Where the PC serves it, on this machine alone. */
    readonly url: URL;
    /** The phone that opened it: no other machine reads its film. */
    readonly address: string;
}

export interface HostedPcFilms {
    readonly router: Router;
    /**
     * The PC's link for the phone's sound relay and its probe: a film this
     * server gave is read by the PC on its own disk.
     */
    readonly link: AudioRelayLink;
}

/** The PC's answer when it is a film on this machine, else null. */
function filmOnThisMachine(url: string | null): URL | null {
    if (!url || !URL.canParse(url)) return null;
    const parsed = new URL(url);
    return parsed.protocol === 'http:' &&
        parsed.hostname === '127.0.0.1' &&
        parsed.pathname.startsWith('/film/')
        ? parsed
        : null;
}

/**
 * Idea 137: the films downloaded on the PC, for its phone. The list and the
 * opening ask for the access code like the rest. A <video> sends no code: the
 * film's own path is open to the phone that opened it only, and its token is
 * 144 random bits, as the sound relay's (C329 a).
 */
export function createHostedPcFilms(options: {
    readonly accessToken: string;
    readonly link: AudioRelayLink;
}): HostedPcFilms {
    const router = express.Router();
    const guard = createAccessGuard(options.accessToken);
    const films = new Map<string, OpenFilm>();

    /** The film a phone reads now becomes the last one to go. */
    const keep = (token: string, film: OpenFilm) => {
        films.delete(token);
        films.set(token, film);
        if (films.size > HOSTED_PC_FILMS_OPEN)
            films.delete(films.keys().next().value as string);
    };

    router.get(AURORA_PC_FILMS_PATH, guard, async (_req, res) => {
        const answer = await options.link.ask({ kind: 'films' });
        res.set('Cache-Control', 'no-store');
        if (answer?.kind === 'films') res.json(answer.films);
        else res.status(503).json(null);
    });

    router.post(`${AURORA_PC_FILMS_PATH}/:film`, guard, async (req, res) => {
        const answer = await options.link.ask({
            kind: 'film',
            film: Number(req.params['film']),
        });
        res.set('Cache-Control', 'no-store');
        if (answer?.kind !== 'film') {
            res.status(503).json(null);
            return;
        }
        const url = filmOnThisMachine(answer.url);
        if (!url) {
            // Deleted since, or on a disk taken out.
            res.status(404).json(null);
            return;
        }
        const token = randomBytes(TOKEN_BYTES).toString('base64url');
        keep(token, { url, address: clientAddress(req.socket.remoteAddress) });
        // The player picks its engine by the extension.
        const name = url.pathname.split('/').pop();
        res.json({ path: `${AURORA_PC_FILM_STREAM_PATH}/${token}/${name}` });
    });

    // Idea 143: what the PC downloads, and its phone's press on it. Never an
    // address of the provider nor a place on the disk in an answer.
    router.get(AURORA_PC_DOWNLOADS_PATH, guard, async (_req, res) => {
        const answer = await options.link.ask({ kind: 'downloads' });
        res.set('Cache-Control', 'no-store');
        if (answer?.kind === 'downloads' && answer.downloads)
            res.json(answer.downloads);
        else res.status(503).json(null);
    });

    router.post(
        AURORA_PC_DOWNLOADS_PATH,
        guard,
        // The film's sheet goes with it, for the PC to show without internet.
        express.json({ limit: '256kb' }),
        async (req, res) => {
            const asked = parseAuroraPcDownloadAsk(req.body);
            if (!asked) {
                res.status(400).json(null);
                return;
            }
            const answer = await options.link.ask({ kind: 'download', asked });
            res.set('Cache-Control', 'no-store');
            if (answer?.kind === 'download') res.json(answer.result);
            else res.status(503).json(null);
        }
    );

    router.get(`${AURORA_PC_FILM_STREAM_PATH}/:token/:name`, (req, res) =>
        stream(req, res)
    );

    function stream(req: Request, res: Response): void {
        const token = String(req.params['token']);
        const film = films.get(token);
        if (film?.address !== clientAddress(req.socket.remoteAddress)) {
            // Another machine of the network: as if there were no such film.
            res.sendStatus(404);
            return;
        }
        keep(token, film);
        const range = req.get('range');
        const upstream = httpRequest(
            film.url,
            { method: req.method, headers: range ? { range } : {} },
            (read) => {
                res.status(read.statusCode ?? 502);
                for (const name of PASSED_HEADERS) {
                    const value = read.headers[name];
                    if (typeof value === 'string') res.setHeader(name, value);
                }
                // Cut in the middle: said as cut, never as the film's end.
                read.on('error', () => res.destroy());
                read.pipe(res);
            }
        );
        upstream.on('error', () => {
            if (res.headersSent) res.destroy();
            else res.sendStatus(502);
        });
        // The phone let go (a jump, another film): the file is let go too.
        res.on('close', () => upstream.destroy());
        upstream.end();
    }

    const onDisk = (url: string): string =>
        films.get(GIVEN.exec(url)?.[1] ?? '')?.url.href ?? url;

    return {
        router,
        link: {
            ask: (request, timeoutMs) =>
                options.link.ask(readOnDisk(request, onDisk), timeoutMs),
        },
    };
}

/** The same request, its film's address the disk's when it has one. */
function readOnDisk(
    request: AudioRelayAsk,
    onDisk: (url: string) => string
): AudioRelayAsk {
    switch (request.kind) {
        case 'open':
        case 'tracks': {
            const { payload } = request;
            return {
                ...request,
                payload: { ...payload, url: onDisk(payload.url) },
            };
        }
        case 'probe': {
            const { probe } = request;
            return { ...request, probe: { ...probe, url: onDisk(probe.url) } };
        }
        default:
            return request;
    }
}
