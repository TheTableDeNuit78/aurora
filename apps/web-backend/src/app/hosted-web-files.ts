import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { RequestHandler } from 'express';

const gzipped = promisify<Buffer, Buffer>(gzip);

/** What gets smaller; the pictures and the fonts are compressed already. */
const TEXT = /\.(?:css|js|json|svg|webmanifest)$/;

/**
 * The files whose name changes with their content: a browser never asks for
 * them again. Not `main-….js` (nor the styles it comes with): Angular names it
 * before it merges its chunks into it (`chunk-optimizer.js`), so a newer
 * Angular could change what is under the same name.
 */
const NAMED_BY_CONTENT =
    /^\/(?:chunk-[\w-]{8}\.js|media\/[\w.-]+-[A-Z0-9]{8}\.\w+)$/;

/**
 * 5-TELEPHONE-PAGE-COMPRESSEE-GARDEE-F4: the page's files, as a phone needs
 * them. `express.static` sent them whole (1,148 KB to open the page, 327 KB
 * gzip) and tagged them with their date — which Electron makes up for a file
 * of its archive: the time Aurora started. Each start of Aurora so made the
 * phone download everything again. Here the tag is Express's own, made of what
 * is sent, and a text is compressed once, then kept.
 *
 * Only the files there at the start are served, as for `index.html`.
 */
export function hostedWebFiles(assets: string): RequestHandler {
    const names = new Set(
        readdirSync(assets, { recursive: true, encoding: 'utf8' })
            .filter((name) => extname(name))
            .map((name) => `/${name.replace(/\\/g, '/')}`)
    );
    const texts = new Map<string, Promise<Buffer>>();
    const smallText = (name: string) => {
        const kept = texts.get(name);
        if (kept) return kept;
        const text = readFile(join(assets, name)).then((raw) => gzipped(raw));
        texts.set(name, text);
        text.catch(() => texts.delete(name));
        return text;
    };
    return async (req, res, next) => {
        const name = req.path;
        if (!names.has(name)) return next();
        const isText = TEXT.test(name);
        const small = isText && !!req.acceptsEncodings('gzip');
        const body = await (small
            ? smallText(name)
            : readFile(join(assets, name)));
        if (isText) res.vary('Accept-Encoding');
        if (small) res.set('Content-Encoding', 'gzip');
        res.set(
            'Cache-Control',
            NAMED_BY_CONTENT.test(name)
                ? 'public, max-age=31536000, immutable'
                : 'no-cache'
        )
            .type(extname(name))
            .send(body);
    };
}
