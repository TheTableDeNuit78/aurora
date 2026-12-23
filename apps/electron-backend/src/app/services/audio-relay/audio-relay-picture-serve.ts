import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AudioRelaySessionSubtitles } from './audio-relay-subtitles';

/** `…/audio-relay/<token>/subtitle/<id>.png` (`AudioRelaySubtitlePicture`). */
const PICTURE_FILE = /^subtitle\/(\d{1,9})\.png$/;

/**
 * One subtitle picture of the film being played (idea 17). It never changes
 * under its id: the page keeps it, and shows it again without asking.
 */
export function serveSubtitlePicture(
    subtitles: AudioRelaySessionSubtitles | null,
    file: string,
    request: IncomingMessage,
    response: ServerResponse
): void {
    const id = PICTURE_FILE.exec(file)?.[1];
    if (!subtitles || id === undefined) {
        response.writeHead(404).end();
        return;
    }
    const none = () => {
        // Let go for newer ones: a jump back gives it again.
        response.writeHead(404, { 'Cache-Control': 'no-store' }).end();
    };
    subtitles.store.pictures.png(Number(id)).then((png) => {
        if (response.destroyed) return;
        if (!png) {
            none();
            return;
        }
        response.writeHead(200, {
            'Content-Type': 'image/png',
            'Content-Length': png.length,
            'Cache-Control': 'private, max-age=86400, immutable',
        });
        response.end(request.method === 'HEAD' ? undefined : png);
    }, none);
}
