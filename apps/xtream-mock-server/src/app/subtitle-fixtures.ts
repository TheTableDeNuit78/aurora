import type { Express } from 'express';

/**
 * 4-14 (F7 and idea 19): the subtitles a panel sends apart from the film
 * (`movie_data.subtitles`), served here so a download fetches them without
 * leaving the machine. `/subtitles/<slug>.<language>.srt` answers a short
 * SubRip text that names its film and its language; any other name is 404.
 */
const SUBTITLE_FILE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.([a-z]{2,3})\.srt$/;

export function mockSubtitleText(slug: string, language: string): string {
    return [
        '1',
        '00:00:01,000 --> 00:00:04,000',
        `[${language}] ${slug}`,
        '',
        '2',
        '00:00:05,000 --> 00:00:08,000',
        `[${language}] end`,
        '',
    ].join('\r\n');
}

export function installSubtitleFixtures(app: Express): void {
    app.get('/subtitles/:file', (request, response) => {
        const match = SUBTITLE_FILE.exec(request.params['file'] ?? '');
        if (!match) {
            response.status(404).send('Unknown subtitle');
            return;
        }
        response
            .type('application/x-subrip')
            .set('Cache-Control', 'no-store')
            .send(mockSubtitleText(match[1], match[2]));
    });
}
