import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler, Response } from 'express';
import { SERVER_ACCESS_CHALLENGE } from '@iptvnator/shared/interfaces';
import {
    clientAddress,
    sharedAccessAttempts,
    type AccessAttempts,
} from './access-attempts';

/** Routes a browser must reach before it has a token. */
const PUBLIC_PATHS = new Set(['/', '/health', '/config.js', '/v1/instance']);

/**
 * Optional shared-token protection for every other route, including the
 * provider proxy routes. Tokens are compared as SHA-256 digests so the
 * comparison is constant-time regardless of length. An address that sent
 * too many different wrong tokens waits (429, `access-attempts.ts`), even
 * with the right one; the table is shared by every guard of the server.
 */
export function createAccessGuard(
    token: string,
    attempts: AccessAttempts = sharedAccessAttempts
): RequestHandler {
    const expected = digest(token);

    return (req, res, next) => {
        if (req.method === 'OPTIONS' || PUBLIC_PATHS.has(req.path)) {
            next();
            return;
        }

        const address = clientAddress(req.socket.remoteAddress);
        const wait = attempts.waitFor(address);
        if (wait > 0) {
            tooManyAttempts(res, wait);
            return;
        }
        const token = readBearerToken(req.get('authorization'));
        if (token && timingSafeEqual(digest(token), expected)) {
            next();
            return;
        }
        // A request without a token is not a guess: it does not count.
        const waitNow = token ? attempts.wrong(address, token) : 0;
        if (waitNow > 0) {
            tooManyAttempts(res, waitNow);
            return;
        }

        res.status(401)
            .set('WWW-Authenticate', SERVER_ACCESS_CHALLENGE)
            .set('Access-Control-Expose-Headers', 'WWW-Authenticate')
            .json({
                message: 'This IPTVnator server requires an access token.',
                status: 401,
                code: 'unauthorized',
            });
    };
}

function tooManyAttempts(res: Response, waitMs: number): void {
    res.status(429)
        .set('Retry-After', String(Math.ceil(waitMs / 1000)))
        .set('Access-Control-Expose-Headers', 'Retry-After')
        .json({
            message: 'Too many wrong access tokens. Try again in a minute.',
            status: 429,
            code: 'too-many-attempts',
        });
}

/**
 * `Bearer <token>`, scheme case-insensitive. Plain string scanning instead
 * of a regular expression keeps the cost linear in the header length.
 */
function readBearerToken(header: string | undefined): string | null {
    const value = header?.trim() ?? '';
    const separator = value.indexOf(' ');
    if (separator < 0 || value.slice(0, separator).toLowerCase() !== 'bearer') {
        return null;
    }
    const token = value.slice(separator + 1).trim();
    return token ? token : null;
}

function digest(value: string): Buffer {
    return createHash('sha256').update(value).digest();
}
