import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import express, { type Express, type Response, type Router } from 'express';
import { HOSTED_MIRROR_HEADER } from '@iptvnator/shared/interfaces';
import { hostedWebFiles } from './hosted-web-files';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * `onChange` (T3, C245 b): told the API path of each write a device made
 * and the server kept — never the PC mirror's own (`HOSTED_MIRROR_HEADER`),
 * never a refused one — so the PC takes the phone's changes at once.
 */
export function createHostedWebApp(
    api: Express,
    assets: string,
    onChange?: (path: string) => void,
    /**
     * C329 a: the phone's sound relay, before `onChange` — opening a film
     * writes nothing the PC mirror takes. C510 B: with the phone's probe,
     * which writes nothing either.
     */
    audioRelay?: Router | readonly Router[]
): Express {
    const index = readFileSync(join(assets, 'index.html'), 'utf8');
    const sendIndex = (res: Response) =>
        res.set('Cache-Control', 'no-cache').type('html').send(index);
    const app = express();
    app.disable('x-powered-by');
    for (const routes of audioRelay ? [audioRelay].flat() : [])
        app.use('/api', routes);
    if (onChange)
        app.use('/api', (req, res, next) => {
            if (!READS.has(req.method) && !req.get(HOSTED_MIRROR_HEADER)) {
                const path = req.path;
                res.once('finish', () => {
                    if (res.statusCode < 300) onChange(path);
                });
            }
            next();
        });
    app.use('/api', api);
    app.use('/api', (_req, res) => res.sendStatus(404));
    // 3R-TEL-AVIS-HAUT-SERVEUR-MOT-F5: only the PC runs this server (its
    // utility process, `main.ts`) — Docker is gone (C315 a). The page it
    // serves can then say « Ton PC » when its server is gone.
    app.get('/assets/app-config.js', (_req, res) => {
        res.set('Cache-Control', 'no-store')
            .type('js')
            .send(
                'window.__IPTVNATOR_CONFIG__ = { BACKEND_URL: "/api", SERVED_BY_PC: true };'
            );
    });
    app.get(['/', '/index.html'], (_req, res) => sendIndex(res));
    app.get('/{*path}', hostedWebFiles(assets));
    app.get('/{*path}', (req, res, next) => {
        if (extname(req.path) || !req.accepts('html')) return next();
        return sendIndex(res);
    });
    return app;
}
