import { randomBytes } from 'node:crypto';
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
import { addPcLibraryRoutes } from './hosted-pc-library';
import { filmOnThisMachine, passOnFromThisMachine } from './pc-loopback';

/** The films the phones may read at once; the one left longest ago goes. */
export const HOSTED_PC_FILMS_OPEN = 8;
const TOKEN_BYTES = 18;
/** An address this server gave for a film, whatever its own name. */
const GIVEN = new RegExp(`${AURORA_PC_FILM_STREAM_PATH}/([\\w-]{24})/`);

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

/**
 * Idea 137: the films downloaded on the PC, for its phone. The list and the
 * opening ask for the access code like the rest. A <video> sends no code: the
 * film's own path is open to the phone that opened it only, and its token is
 * 144 random bits, as the sound relay's (C329 a). The films of the PC's
 * disks are given the same way (`hosted-pc-library.ts`).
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

    /** Gives a film the PC opened to the phone that asked for it. */
    const give = (req: Request, res: Response, opened: string | null) => {
        const url = filmOnThisMachine(opened);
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
    };
    addPcLibraryRoutes({ router, guard, link: options.link, give });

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
        if (answer?.kind === 'film') give(req, res, answer.url);
        else res.status(503).json(null);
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
        passOnFromThisMachine(film.url, req, res);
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
