import { playsOnAccount } from './account-stream.util';

/** 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1 (Hugo, 22 Dec 2026, #2628). */
describe('playsOnAccount', () => {
    it.each([
        'http://panel.example/movie/u/p/42.mkv',
        'https://panel.example:8443/series/u/p/7.mp4',
        'http://panel.example/timeshift/u/p/60/2026-12-22:21-00/9.ts',
        'http://panel.example/live/u/p/9.m3u8',
        'http://panel.example/under/a/path/movie/u%40x/p/42.mkv?token=1',
    ])('a place is taken by %s', (url) => {
        expect(playsOnAccount(url)).toBe(true);
    });

    it.each([
        // An M3U film's own address, a channel's short one, a short path.
        'http://files.example/films/42.mkv',
        'http://panel.example/u/p/9',
        'http://panel.example/movie/42.mkv',
        'http://panel.example/movie/u/p/',
        // The words in a name or a query are no account.
        'http://files.example/my-movie/a/b/42.mkv',
        'http://files.example/42.mkv?from=/movie/u/p/42.mkv',
        // Not read over the network, or no address.
        'file:///D:/movie/u/p/42.mkv',
        'blob:http://localhost/movie/u/p/42',
        '42.mkv',
        '',
        null,
        undefined,
    ])('nobody loses a place for %s', (url) => {
        expect(playsOnAccount(url)).toBe(false);
    });
});
