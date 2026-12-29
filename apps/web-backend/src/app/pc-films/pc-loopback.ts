import { request as httpRequest } from 'node:http';
import type { Request, Response } from 'express';

/** What the phone's <video> needs of the PC's answer: its jumps too. */
const PASSED_HEADERS = [
    'accept-ranges',
    'cache-control',
    'content-length',
    'content-range',
    'content-type',
];

/** The PC's answer when it is a film on this machine, else null. */
export function filmOnThisMachine(url: string | null | undefined): URL | null {
    if (!url || !URL.canParse(url)) return null;
    const parsed = new URL(url);
    return parsed.protocol === 'http:' &&
        parsed.hostname === '127.0.0.1' &&
        parsed.pathname.startsWith('/film/')
        ? parsed
        : null;
}

/** Hands the phone what this PC serves at `url`, as it comes. */
export function passOnFromThisMachine(
    url: URL,
    req: Request,
    res: Response,
    headers: Readonly<Record<string, string>> = {}
): void {
    const range = req.get('range');
    const upstream = httpRequest(
        url,
        { method: req.method, headers: range ? { range } : {} },
        (read) => {
            res.status(read.statusCode ?? 502);
            for (const name of PASSED_HEADERS) {
                const value = read.headers[name];
                if (typeof value === 'string') res.setHeader(name, value);
            }
            if (res.statusCode < 300) res.set(headers);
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
