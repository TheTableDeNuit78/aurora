import type { Express } from 'express';
import { streamLoopingLive } from './looping-live.js';

/**
 * Entirely local synthetic media. IDs exercise initial manifest and segment
 * failures. A playable `.ts` is a live that never ends, as a provider's is
 * (`streamLoopingLive`): sent in one piece and closed, it read as a provider
 * closing the channel, which the player brings back since H26-5-1b — the
 * auto live format's tests then saw the `.ts` asked for twice.
 * `journey-live`, the playback journey's account, serves the same media.
 */
export function installLiveFormatFixture(app: Express): void {
    const accounts = [
        '/live/live-fallback/live-fallback/:file',
        '/live/journey-live/journey-live/:file',
    ];
    app.get(accounts, (request, response) => {
        const file = String(request.params['file']);
        response.set('Cache-Control', 'no-store');
        response.set('X-Fixture-User-Agent', request.get('user-agent') ?? '');
        if (file.endsWith('.m3u8')) {
            if (file === '10001.m3u8') {
                response.status(403).end();
                return;
            }
            response
                .type('application/vnd.apple.mpegurl')
                .send(
                    [
                        '#EXTM3U',
                        '#EXT-X-VERSION:3',
                        '#EXT-X-TARGETDURATION:6',
                        '#EXT-X-MEDIA-SEQUENCE:0',
                        '#EXTINF:6,',
                        file === '10003.m3u8'
                            ? 'delayed-segment.ts'
                            : 'denied-segment.ts',
                        '#EXT-X-ENDLIST',
                        '',
                    ].join('\n')
                );
            return;
        }
        if (file === 'delayed-segment.ts') {
            const timer = setTimeout(() => response.status(403).end(), 1500);
            response.on('close', () => clearTimeout(timer));
            return;
        }
        if (file === 'denied-segment.ts' || file === '10002.ts') {
            response.status(403).end();
            return;
        }
        streamLoopingLive(request, response);
    });
}
