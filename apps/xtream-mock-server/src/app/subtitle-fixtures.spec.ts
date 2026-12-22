import express from 'express';
import {
    installSubtitleFixtures,
    mockSubtitleText,
} from './subtitle-fixtures.js';
import {
    startLoopbackServer,
    type RunningTestServer,
} from './testing/http-server.fixture.js';

// 4-14 (F7 and idea 19, Hugo, 9 Dec 2026 at 20:17: « pour les sous titre a
// part fait le faire »): the mock serves the subtitles its panel lists apart
// from the film, so a download fetches them on the machine, never Internet.

let server: RunningTestServer;

beforeEach(async () => {
    const app = express();
    installSubtitleFixtures(app);
    server = await startLoopbackServer(app);
});

afterEach(() => server.close());

describe('the subtitles served apart (4-14)', () => {
    it('answers a SubRip text naming its film and its language', async () => {
        const answer = await fetch(
            `${server.origin}/subtitles/northern-tide.fr.srt`
        );

        expect(answer.status).toBe(200);
        expect(answer.headers.get('content-type')).toContain(
            'application/x-subrip'
        );
        const body = await answer.text();
        expect(body).toBe(mockSubtitleText('northern-tide', 'fr'));
        expect(body).toContain('00:00:01,000 --> 00:00:04,000');
        expect(body).toContain('[fr] northern-tide');
    });

    it('refuses any other name', async () => {
        for (const name of [
            'film.srt',
            'Film.fr.srt',
            'film.fr.vtt',
            'a..fr.srt',
        ]) {
            const answer = await fetch(`${server.origin}/subtitles/${name}`);
            expect(answer.status).toBe(404);
        }
    });
});
