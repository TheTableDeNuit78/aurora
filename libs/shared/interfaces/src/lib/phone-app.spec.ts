import { isLocalFilmUrl, playsInApp, playsOnItsSheet } from './local-film.util';
import {
    phoneApp,
    phoneFilmAddress,
    phoneListsSounds,
    phoneSaysCopied,
} from './phone-app';

describe('phoneApp', () => {
    const page = globalThis as { AuroraPhone?: unknown };

    afterEach(() => {
        delete page.AuroraPhone;
    });

    it('is null in a browser, and for a name that is not the app', () => {
        expect(phoneApp()).toBeNull();
        for (const other of [null, 'app', {}, { tell: 'yes' }]) {
            page.AuroraPhone = other;
            expect(phoneApp()).toBeNull();
        }
    });

    it('is the app its own server put in the page, read at each call', () => {
        const tell = jest.fn();
        page.AuroraPhone = { tell };
        phoneApp()?.tell('player', true);
        expect(tell).toHaveBeenCalledWith('player', true);
    });

    it('gives a film the address the app says, its own elsewhere', () => {
        const url = 'http://provider.example/film.mkv';
        expect(phoneFilmAddress(url, 'vorbis')).toBe(url);
        // An app from before reads no film.
        page.AuroraPhone = { tell: jest.fn() };
        expect(phoneFilmAddress(url, 'vorbis')).toBe(url);
        const film = jest.fn().mockReturnValue('/film?u=it');
        page.AuroraPhone = { tell: jest.fn(), film };
        expect(phoneFilmAddress(url, 'vorbis')).toBe('/film?u=it');
        expect(film).toHaveBeenLastCalledWith(url, 'vorbis', 0);
        phoneFilmAddress(url, 'vorbis', 2);
        expect(film).toHaveBeenLastCalledWith(url, 'vorbis', 2);
    });

    it('knows an app that says the sounds of the films it reads', () => {
        const url = 'http://provider.example/film.mkv';
        const film = (its: string, sound: string | null) =>
            sound === 'vorbis' ? '/film?u=it' : its;
        expect(phoneListsSounds(url, 'vorbis')).toBe(false);
        // An app from before reads them, and says nothing of their sounds.
        page.AuroraPhone = { tell: jest.fn(), film };
        expect(phoneListsSounds(url, 'vorbis')).toBe(false);
        page.AuroraPhone = { tell: jest.fn(), film, filmTracks: jest.fn() };
        expect(phoneListsSounds(url, 'vorbis')).toBe(true);
        expect(phoneListsSounds(url, 'aac')).toBe(false);
    });

    it('has one player for the films it keeps, each at an address of its own', () => {
        const kept = `http://127.0.0.1:43330/kept/${'0a'.repeat(16)}/1767080000000.avi`;
        expect(isLocalFilmUrl(kept)).toBe(true);
        expect(isLocalFilmUrl(kept.replace('127.0.0.1', '10.0.0.2'))).toBe(
            false
        );
        expect(isLocalFilmUrl(kept.replace('0a', '0A'))).toBe(false);
        page.AuroraPhone = { tell: jest.fn() };
        expect(['1/a.mkv', '1/a.avi', '1/a'].map(playsInApp)).toEqual([
            true,
            false,
            false,
        ]);
        const replay = { contentType: 'catchup', filePath: '1/a.ts' };
        expect(playsOnItsSheet(replay)).toBe(false);
        page.AuroraPhone = { tell: jest.fn(), downloads: {} };
        expect(['1/a.mkv', '1/a.avi', '1/a'].map(playsInApp)).toEqual([
            true,
            true,
            false,
        ]);
        // It has no other player for a replay either (6.5).
        expect(playsOnItsSheet(replay)).toBe(true);
    });

    it('leaves « Copié » to Android from its version 13, and to us elsewhere', () => {
        expect(phoneSaysCopied()).toBe(false);
        // An app from before says nothing of its Android.
        for (const [android, says] of [
            [undefined, false],
            [32, false],
            [33, true],
            [36, true],
        ]) {
            page.AuroraPhone = { tell: jest.fn(), android };
            expect(phoneSaysCopied()).toBe(says);
        }
    });
});
