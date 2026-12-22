import express from 'express';
import { installStreamsAsked, resetStreamsAsked } from './streams-asked.js';
import { startLoopbackServer } from './testing/http-server.fixture.js';

// 3R-ENLEVER-NE-REPONDENT-PAS-F4: the list the e2e read to prove the app asks
// its provider for no stream on its own.
describe('GET /streams-asked', () => {
    const start = () => {
        const app = express();
        installStreamsAsked(app);
        app.use((_request, response) => {
            response.end();
        });
        return startLoopbackServer(app);
    };

    beforeEach(() => resetStreamsAsked());

    it('lists the streams asked, oldest first, and nothing else', async () => {
        const running = await start();
        const get = (path: string) => fetch(`${running.origin}${path}`);
        const asked = async () => (await get('/streams-asked')).json();
        try {
            expect(await asked()).toEqual({ asked: [] });

            await get('/player_api.php?action=get_live_streams');
            await get('/live/one/pass/10000.m3u8?token=1');
            await get('/movie/one/pass/7.mkv');
            await get('/series/two/pass/8.mp4');

            expect(await asked()).toEqual({
                asked: [
                    '/live/one/pass/10000.m3u8',
                    '/movie/one/pass/7.mkv',
                    '/series/two/pass/8.mp4',
                ],
            });
        } finally {
            await running.close();
        }
    });

    it('forgets one account’s streams, or all of them, on a reset', async () => {
        const running = await start();
        const get = (path: string) => fetch(`${running.origin}${path}`);
        const asked = async () => (await get('/streams-asked')).json();
        try {
            await get('/live/one/pass/1.ts');
            await get('/live/two/pass/2.ts');

            resetStreamsAsked('one', 'pass');
            expect(await asked()).toEqual({ asked: ['/live/two/pass/2.ts'] });

            resetStreamsAsked();
            expect(await asked()).toEqual({ asked: [] });
        } finally {
            await running.close();
        }
    });
});
