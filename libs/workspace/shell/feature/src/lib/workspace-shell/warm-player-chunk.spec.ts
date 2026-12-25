import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Injector } from '@angular/core';
import { NavigationEnd, NavigationStart, type Router } from '@angular/router';
import { Subject } from 'rxjs';
import {
    warmBarPages,
    warmPlayerChunk,
    warmPlayerPicture,
    warmPlayerSound,
} from './warm-player-chunk';

describe('warmPlayerChunk', () => {
    function setup(load = jest.fn(() => Promise.resolve()), navigated = false) {
        const events = new Subject<unknown>();
        const scheduled: Array<() => void> = [];
        warmPlayerChunk(
            { events, navigated } as unknown as Pick<
                Router,
                'events' | 'navigated'
            >,
            load,
            (run) => scheduled.push(run)
        );
        return { events, scheduled, load };
    }

    it('loads the players once, after the first screen has rendered', () => {
        const { events, scheduled, load } = setup();

        events.next(new NavigationStart(1, '/workspace'));
        expect(scheduled).toHaveLength(0);

        events.next(new NavigationEnd(1, '/workspace', '/workspace/dashboard'));
        events.next(
            new NavigationEnd(2, '/workspace/sources', '/workspace/sources')
        );
        expect(scheduled).toHaveLength(1);
        expect(load).not.toHaveBeenCalled();

        scheduled[0]();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('warms at once when the first navigation is already over', () => {
        const { events, scheduled, load } = setup(undefined, true);
        expect(scheduled).toHaveLength(1);

        events.next(
            new NavigationEnd(2, '/workspace/sources', '/workspace/sources')
        );
        expect(scheduled).toHaveLength(1);
        scheduled[0]();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('leaves a failed warm-up to the route that needs the players', async () => {
        const load = jest.fn(() => Promise.reject(new Error('offline')));
        const { events, scheduled } = setup(load);

        events.next(new NavigationEnd(1, '/', '/workspace/dashboard'));
        expect(() => scheduled[0]()).not.toThrow();
        await Promise.resolve();
        expect(load).toHaveBeenCalledTimes(1);
    });

    // 5-FILM-1ER-LANCE-PLUS-LENT-F7: the first film waited for Chromium to
    // start the process that plays sound (inline-player-close.e2e.ts sees it).
    describe('the sound and the picture of the first film', () => {
        const play = jest.spyOn(HTMLMediaElement.prototype, 'play');
        const load = jest.spyOn(HTMLMediaElement.prototype, 'load');
        const create = jest.spyOn(document, 'createElement');
        const made = <T extends HTMLMediaElement>(kind: new () => T) =>
            create.mock.results
                .map(({ value }) => value as unknown)
                .filter((element): element is T => element instanceof kind);
        const shell = () =>
            readFileSync(
                join(__dirname, 'workspace-shell.component.ts'),
                'utf8'
            );

        beforeEach(() => {
            play.mockReset().mockResolvedValue(undefined);
            load.mockReset().mockReturnValue(undefined);
            create.mockClear();
        });
        afterEach(() => Reflect.deleteProperty(window, 'electron'));
        afterAll(() => {
            for (const spy of [play, load, create]) spy.mockRestore();
        });

        function warm(ahead = warmPlayerSound) {
            const events = new Subject<unknown>();
            const scheduled: Array<() => void> = [];
            ahead(
                { events, navigated: false } as unknown as Router,
                document,
                (run) => scheduled.push(run)
            );
            events.next(new NavigationEnd(1, '/', '/workspace/dashboard'));
            return scheduled;
        }

        function warmPicture(intro: Promise<unknown> | null = null) {
            return warm((router, doc, schedule) =>
                warmPlayerPicture(router, doc, intro, schedule)
            );
        }

        it('gets ready at rest with a silence, never played, then let go', () => {
            Object.assign(window, { electron: {} });
            const scheduled = warm();
            expect(scheduled).toHaveLength(1);
            expect(made(HTMLAudioElement)).toHaveLength(0);

            scheduled[0]();
            const [sound, ...others] = made(HTMLAudioElement);
            expect(others).toEqual([]);
            expect(sound.preload).toBe('auto');
            expect(sound.isConnected).toBe(false);
            const wav = Buffer.from(sound.src.split('base64,')[1], 'base64');
            expect(wav.toString('latin1', 0, 4)).toBe('RIFF');
            expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
            expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
            // The middle of 8 bits: silence.
            expect(new Set(wav.subarray(44))).toEqual(new Set([0x80]));

            sound.dispatchEvent(new Event('canplaythrough'));
            expect(sound.hasAttribute('src')).toBe(false);
            expect(load).toHaveBeenCalledTimes(1);
            expect(play).not.toHaveBeenCalled();

            // The workspace asks for it as it opens.
            expect(shell()).toMatch(
                /\n {8}warmPlayerSound\(router, inject\(DOCUMENT\)\);/
            );
        });

        it('starts the decoder at rest with a black picture, never shown, then let go', () => {
            Object.assign(window, { electron: {} });
            const scheduled = warmPicture();
            expect(scheduled).toHaveLength(1);
            expect(made(HTMLVideoElement)).toHaveLength(0);

            scheduled[0]();
            const [picture, ...others] = made(HTMLVideoElement);
            expect(others).toEqual([]);
            expect(picture.preload).toBe('auto');
            expect(picture.muted).toBe(true);
            expect(picture.isConnected).toBe(false);
            // H.264, and 360 lines: under them, the processor decodes.
            const mp4 = Buffer.from(picture.src.split('base64,')[1], 'base64');
            const track = mp4.lastIndexOf('avc1');
            expect(mp4.readUInt16BE(track + 28)).toBe(640);
            expect(mp4.readUInt16BE(track + 30)).toBe(360);

            picture.dispatchEvent(new Event('loadeddata'));
            expect(picture.hasAttribute('src')).toBe(false);
            expect(load).toHaveBeenCalledTimes(1);
            expect(play).not.toHaveBeenCalled();
            expect(shell()).toMatch(
                /\n {8}warmPlayerPicture\(\s+router,\s+inject\(DOCUMENT\),\s+inject\(STARTUP_INTRO_FINISHED, \{ optional: true \}\)\s+\);/
            );
        });

        // The graphics card draws every image of the startup intro, and gets
        // its decoder ready on the same thread.
        it('leaves the card to the startup intro until it has gone, even failed', async () => {
            Object.assign(window, { electron: {} });
            let gone: () => void = () => undefined;
            const intro = new Promise<void>((resolve) => (gone = resolve));
            const scheduled = warmPicture(intro);
            await Promise.resolve();
            expect(scheduled).toHaveLength(0);

            // Gone: the rest comes first, then the picture.
            gone();
            await intro;
            expect(scheduled).toHaveLength(1);
            expect(made(HTMLVideoElement)).toHaveLength(0);

            const failed = Promise.reject(new Error('no intro'));
            const after = warmPicture(failed);
            await failed.catch(() => undefined);
            expect(after).toHaveLength(1);
        });

        it('is left to the browser on a phone', () => {
            expect(warm()).toHaveLength(0);
            expect(warmPicture()).toHaveLength(0);
        });
    });

    // 5-PAGES-CODE-AU-REPOS-F3 (Hugo, 22 Dec 2026: « chaque temps de réponse
    // de l'application est réduit »): Films, the Settings and the Downloads
    // read their code from the disk once clicked.
    // Then their grid, drawn once (5-FILMS-1ER-CLIC-UN-BLOC-DE-120-MS-F3), and
    // the titles of « Nouveautés » (5-NOUVEAUTES-PRETES-AVANT-LE-CLIC-F7).
    it('loads the code of the bar’s pages after the first screen, by their routes', async () => {
        const events = new Subject<unknown>();
        const scheduled: Array<() => void> = [];
        const config = [{ path: 'workspace' }];
        const loaders = [async () => class {}];
        let loaded: () => void = () => undefined;
        let drawn: () => void = () => undefined;
        const xtream = {
            barPageLoaders: jest.fn(() => loaders),
            loadBarPages: jest.fn(
                () => new Promise<void>((done) => (loaded = done))
            ),
            drawGridAhead: jest.fn(
                (_: Injector) => new Promise<void>((done) => (drawn = done))
            ),
            keepNewTitlesReady: jest.fn(),
        };
        const injector = {} as Injector;
        const feature = jest.fn(async () => xtream);
        warmBarPages(
            { config, events, navigated: false } as unknown as Router,
            injector,
            feature,
            (run) => scheduled.push(run)
        );

        events.next(new NavigationEnd(1, '/', '/workspace/dashboard'));
        expect(scheduled).toHaveLength(1);
        expect(feature).not.toHaveBeenCalled();

        scheduled[0]();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(xtream.barPageLoaders).toHaveBeenCalledWith(config);
        expect(xtream.loadBarPages).toHaveBeenCalledWith(loaders);
        expect(xtream.drawGridAhead).not.toHaveBeenCalled();

        loaded();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(xtream.drawGridAhead.mock.calls).toEqual([[injector]]);
        expect(xtream.keepNewTitlesReady).not.toHaveBeenCalled();

        drawn();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(xtream.keepNewTitlesReady).toHaveBeenCalledTimes(1);
        expect(xtream.keepNewTitlesReady.mock.calls[0]).toEqual([injector]);

        // The workspace asks for it as it opens.
        const shell = readFileSync(
            join(__dirname, 'workspace-shell.component.ts'),
            'utf8'
        );
        expect(shell).toMatch(
            /\n {8}warmBarPages\(router, inject\(Injector\)\);/
        );
    });
});
