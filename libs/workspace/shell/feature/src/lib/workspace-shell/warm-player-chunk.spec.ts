import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Injector } from '@angular/core';
import { NavigationEnd, NavigationStart, type Router } from '@angular/router';
import { Subject } from 'rxjs';
import { paintPostersAhead } from './poster-paint-ahead';
import {
    warmBarPages,
    warmPlayerChunk,
    warmPlayerPicture,
    warmPlayerSound,
    warmPosterPaint,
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

        // 5-MOLETTE-FILMS-1RE-DESCENTE-CARTE-F8 (Hugo, 26 Dec 2026).
        it('gets the drawing programs of the posters ready at rest, after the intro, on the PC only', async () => {
            const paint = jest.fn(async (_: Document) => undefined);
            const code = jest.fn(async () => ({ paintPostersAhead: paint }));
            const posters = (intro: Promise<unknown> | null = null) =>
                warm((router, doc, schedule) =>
                    warmPosterPaint(router, doc, intro, schedule, code)
                );
            expect(posters()).toHaveLength(0);

            Object.assign(window, { electron: {} });
            let gone: () => void = () => undefined;
            const intro = new Promise<void>((resolve) => (gone = resolve));
            const scheduled = posters(intro);
            await Promise.resolve();
            expect(scheduled).toHaveLength(0);
            gone();
            await intro;
            expect(scheduled).toHaveLength(1);
            // Its code too waits for that rest: nothing more at startup.
            expect(code).not.toHaveBeenCalled();

            scheduled[0]();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(paint.mock.calls).toEqual([[document]]);
            expect(shell()).toMatch(
                /\n {8}warmPosterPaint\(\s+router,\s+inject\(DOCUMENT\),\s+inject\(STARTUP_INTRO_FINISHED, \{ optional: true \}\)\s+\);/
            );
        });
    });

    it('draws one poster at a time, out of reach, and leaves nothing behind, even after a failure', async () => {
        // What each picture found: judged after, a failure here is swallowed.
        const seen: unknown[] = [];
        const paint = (name: string) => (frame: HTMLElement) => {
            frame.dataset['name'] = name;
        };
        const picture = async () => {
            const box = document.body.lastElementChild as HTMLElement;
            const names = Array.from(box.children)
                .map((child) => (child as HTMLElement).dataset['name'])
                .filter(Boolean);
            const strokes = box.querySelectorAll('path[fill="none"][stroke]');
            const hidden = box.getAttribute('aria-hidden');
            seen.push([names.join('+'), box.inert, hidden, strokes.length]);
        };
        // Six strokes beside the card: under six, Chromium paints the box
        // with other programs than the list's (poster-paint-ahead.ts).
        const drawn = (name: string) => [name, true, 'true', 6];
        const idle = jest.fn(async () => undefined);
        const before = document.body.childElementCount;

        // One that fails takes no other with it.
        const broken = () => Promise.reject(new Error('no picture'));
        const three = [paint('a'), broken, paint('b')];
        await paintPostersAhead(document, three, idle, picture);
        // Two pictures each: laid out, then painted.
        expect(seen).toEqual([drawn('a'), drawn('a'), drawn('b'), drawn('b')]);
        expect(idle).toHaveBeenCalledTimes(2);
        expect(document.body.childElementCount).toBe(before);

        await paintPostersAhead(document, [paint('a')], idle, broken);
        expect(document.body.childElementCount).toBe(before);

        // The real list, read in its own bytes: a card in wait, then lossy
        // posters cut on their sides, one of them of an odd height, one with a
        // colour profile, the HDR tag, and two things half seen. Without one
        // of them, the first wheel asks for its program again.
        const posters = new Set<string>();
        const read = async () => {
            const box = document.body.lastElementChild;
            const src = box?.querySelector('img')?.src;
            const word = box?.querySelector(
                'span[style*="opacity"] > span + span'
            )
                ? 'two half seen'
                : box?.querySelector('span')?.textContent;
            const bytes = Buffer.from(src?.split(',')[1] ?? '', 'base64');
            const at = bytes.indexOf('VP8 ');
            const side = (from: number) =>
                bytes.readUInt16LE(at + from) & 0x3fff;
            const profile = bytes.includes('ICCP') ? ' with a profile' : '';
            posters.add(
                src ? `${side(14)}x${side(16)}${profile}` : word || 'none yet'
            );
        };
        // jsdom decodes no picture.
        const decode = async () => undefined;
        Object.assign(HTMLImageElement.prototype, { decode });
        await paintPostersAhead(document, undefined, idle, read);
        Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
        expect([...posters]).toEqual([
            'none yet',
            '342x456',
            '342x453',
            '342x456 with a profile',
            'HDR',
            'two half seen',
        ]);
    });

    // 5-PAGES-CODE-AU-REPOS-F3 (Hugo, 22 Dec 2026: « chaque temps de réponse
    // de l'application est réduit »): Films, the Settings and the Downloads
    // read their code from the disk once clicked.
    // Then their grid, drawn once (5-FILMS-1ER-CLIC-UN-BLOC-DE-120-MS-F3), the
    // player, once too (5-FICHE-PREMIER-FILM-OUVERT-120MS-F5), and the titles
    // of « Nouveautés » (5-NOUVEAUTES-PRETES-AVANT-LE-CLIC-F7).
    it('loads the code of the bar’s pages after the first screen, by their routes', async () => {
        const events = new Subject<unknown>();
        const scheduled: Array<() => void> = [];
        const config = [{ path: 'workspace' }];
        const loaders = [async () => class {}];
        let loaded: () => void = () => undefined;
        let drawn: () => void = () => undefined;
        let played: () => void = () => undefined;
        const xtream = {
            barPageLoaders: jest.fn(() => loaders),
            loadBarPages: jest.fn(
                () => new Promise<void>((done) => (loaded = done))
            ),
            drawGridAhead: jest.fn(
                (_: Injector) => new Promise<void>((done) => (drawn = done))
            ),
            drawPlayerAhead: jest.fn(
                (_: Injector) => new Promise<void>((done) => (played = done))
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
        expect(xtream.drawPlayerAhead).not.toHaveBeenCalled();

        drawn();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(xtream.drawPlayerAhead.mock.calls).toEqual([[injector]]);
        expect(xtream.keepNewTitlesReady).not.toHaveBeenCalled();

        played();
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
