import { randomBytes } from 'node:crypto';
import {
    AURORA_PC_LIBRARY_PATH,
    AURORA_PC_LIBRARY_PICTURE_PATH,
    parsePcLibraryPlace,
} from '@iptvnator/shared/interfaces';
import express, {
    type Request,
    type RequestHandler,
    type Response,
    type Router,
} from 'express';
import type { AudioRelayLink } from '../audio-relay/parent-audio-relay-link';
import { filmOnThisMachine, passOnFromThisMachine } from './pc-loopback';

const KEY_BYTES = 18;
/** The same picture on the Home, its page and its sheet: read once an hour. */
const PICTURE_CACHE = 'private, max-age=3600';

/**
 * « Mes fichiers »: the films of the PC's disks, for its phone. The list, the
 * opening and the place where a film is left ask for the access code; a film
 * is then given as the PC's downloads are (`give`). An <img> sends no code: the
 * list, which did ask for it, holds the key of its pictures, 144 random bits.
 * The PC's own addresses of them stay here.
 */
export function addPcLibraryRoutes(options: {
    readonly router: Router;
    readonly guard: RequestHandler;
    readonly link: AudioRelayLink;
    /** Hands the phone the film the PC opened, or says it is gone. */
    readonly give: (req: Request, res: Response, url: string | null) => void;
}): void {
    const { give, guard, link, router } = options;
    const key = randomBytes(KEY_BYTES).toString('base64url');
    /** Of the list last given, by the file's id. */
    let pictures: ReadonlyMap<string, URL> = new Map();

    router.get(AURORA_PC_LIBRARY_PATH, guard, async (_req, res) => {
        const answer = await link.ask({ kind: 'library' });
        res.set('Cache-Control', 'no-store');
        if (answer?.kind !== 'library' || !answer.contents) {
            res.status(503).json(null);
            return;
        }
        const found = new Map<string, URL>();
        const files = answer.contents.files.map((file) => {
            const picture = filmOnThisMachine(file.posterUrl);
            if (picture) found.set(file.id, picture);
            return {
                ...file,
                posterUrl: picture
                    ? `${AURORA_PC_LIBRARY_PICTURE_PATH}/${key}/${encodeURIComponent(file.id)}`
                    : undefined,
            };
        });
        pictures = found;
        res.json({ ...answer.contents, files });
    });

    router.post(
        `${AURORA_PC_LIBRARY_PATH}/:file/open`,
        guard,
        async (req, res) => {
            const answer = await link.ask({
                kind: 'library-file',
                file: String(req.params['file']),
            });
            res.set('Cache-Control', 'no-store');
            if (answer?.kind === 'library-file') give(req, res, answer.url);
            else res.status(503).json(null);
        }
    );

    router.post(
        `${AURORA_PC_LIBRARY_PATH}/:file/place`,
        guard,
        express.json({ limit: '1kb' }),
        async (req, res) => {
            const place = parsePcLibraryPlace(req.body);
            if (!place) {
                res.status(400).json(null);
                return;
            }
            const answer = await link.ask({
                kind: 'library-place',
                file: String(req.params['file']),
                place,
            });
            const saved = answer?.kind === 'library-place' && answer.saved;
            res.status(saved ? 200 : 503).json(null);
        }
    );

    router.get(`${AURORA_PC_LIBRARY_PICTURE_PATH}/:key/:file`, (req, res) => {
        const picture =
            req.params['key'] === key
                ? pictures.get(String(req.params['file']))
                : undefined;
        if (picture)
            passOnFromThisMachine(picture, req, res, {
                'Cache-Control': PICTURE_CACHE,
            });
        else res.sendStatus(404);
    });
}
