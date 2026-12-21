import type { Request, Response } from 'express';

/**
 * A provider that accepts the request and sends nothing: 200, not a byte.
 * The player says such a title sent nothing (C72 A, C103 A); the type follows
 * what was asked for.
 */
export function answerMuted(request: Request, response: Response): void {
    const type = request.path.endsWith('.m3u8')
        ? 'application/vnd.apple.mpegurl'
        : request.path.endsWith('.ts')
          ? 'video/mp2t'
          : 'video/mp4';
    response.status(200).type(type).end();
}
