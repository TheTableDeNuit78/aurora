import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Injector } from '@angular/core';
import { NavigationEnd, NavigationStart, type Router } from '@angular/router';
import { Subject } from 'rxjs';
import { paintPostersAhead } from './poster-paint-ahead';
import {
    keepPostersPainted,
    LATE_LIST_LOOKS,
    POSTERS_STILL_MS,
} from './poster-places';
import {
    afterPhoneRests,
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
            const paint = jest.fn(async (..._: unknown[]) => undefined);
            const zone = { runOutsideAngular: jest.fn() };
            const code = jest.fn(async () => ({ keepPostersPainted: paint }));
            const posters = (intro: Promise<unknown> | null = null) =>
                warm((router, doc, schedule) =>
                    warmPosterPaint(router, doc, intro, zone, schedule, code)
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
            expect(paint.mock.calls).toEqual([
                [document, expect.any(Subject), zone],
            ]);
            expect(shell()).toMatch(
                /\n {8}warmPosterPaint\(\s+router,\s+inject\(DOCUMENT\),\s+inject\(STARTUP_INTRO_FINISHED, \{ optional: true \}\),\s+inject\(NgZone\)\s+\);/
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
            const at = Array.from(
                box.querySelectorAll<HTMLElement>('[data-name]'),
                ({ style }) =>
                    [style.left, style.top, style.width, style.height].join(' ')
            );
            const wheel = box.style.getPropertyValue('pointer-events');
            seen.push([
                names.join('+'),
                box.inert,
                hidden,
                strokes.length,
                at,
                wheel,
            ]);
        };
        // Six strokes beside the card: under six, Chromium paints the box
        // with other programs than the list's (poster-paint-ahead.ts).
        // One card in each place, to the hundredth of a pixel; the box covers
        // the whole window, and lets the wheel through.
        const drawn = (name: string) => [
            `${name}+${name}`,
            true,
            'true',
            6,
            [
                '340px 210.5px 158.2px 237.3px',
                '514.2px 210.5px 158.2px 237.3px',
            ],
            'none',
        ];
        const idle = jest.fn(async () => undefined);
        const before = document.body.childElementCount;

        // One that fails takes no other with it.
        const broken = () => Promise.reject(new Error('no picture'));
        const three = [paint('a'), broken, paint('b')];
        const places = [340, 514.2].map((left) => ({
            left,
            top: 210.5,
            width: 158.2,
            height: 237.3,
        }));
        const draw = (
            paints: Parameters<typeof paintPostersAhead>[3],
            each: () => Promise<void>,
            stopped?: () => boolean
        ) => paintPostersAhead(document, places, stopped, paints, idle, each);
        await draw(three, picture);
        // Two pictures each: laid out, then painted.
        expect(seen).toEqual([drawn('a'), drawn('a'), drawn('b'), drawn('b')]);
        expect(idle).toHaveBeenCalledTimes(2);
        expect(document.body.childElementCount).toBe(before);

        await draw([paint('a')], broken);
        expect(document.body.childElementCount).toBe(before);

        // The list moves: what comes next is left for later, and the box goes
        // without another idle moment; or before the first, nothing is drawn.
        seen.length = 0;
        idle.mockClear();
        await draw([paint('a'), paint('b')], picture, () => seen.length > 0);
        expect(seen).toEqual([drawn('a'), drawn('a')]);
        expect(idle).toHaveBeenCalledTimes(1);
        const moves = () => idle.mock.calls.length > 1;
        await draw([paint('c')], picture, moves);
        expect(seen).toHaveLength(2);
        expect(document.body.childElementCount).toBe(before);

        // The real list, read in its own bytes: a card in wait, then lossy
        // posters cut on their sides, one of them of an odd height, one with a
        // colour profile, the HDR tag, and two things half seen. Without one
        // of them, the first wheel asks for its program again. Then what the
        // window draws around the first tile raised in Direct: the same there.
        // jsdom drops `object-view-box`, so who asks for it is noted: the one
        // cut on its four sides, for the posters from elsewhere than TMDB.
        const posters = new Set<string>();
        const decoded = new Set<unknown>();
        const styled = jest.spyOn(CSSStyleDeclaration.prototype, 'setProperty');
        const cutBothWays = (style?: CSSStyleDeclaration) =>
            styled.mock.calls.some(
                ([name, value], n) =>
                    styled.mock.contexts[n] === style &&
                    name === 'object-view-box' &&
                    value === 'inset(1%)'
            );
        const read = async () => {
            const box = document.body.lastElementChild;
            const src = box?.querySelector('img')?.src;
            const style = box?.querySelector('img')?.style;
            const opacity = style?.opacity;
            const cut = cutBothWays(style) ? ' cut both ways' : '';
            const seenAt = opacity === '1' ? '' : ` at ${opacity}`;
            const word = box?.querySelector(
                'span[style*="opacity"] > span + span'
            )
                ? 'two half seen'
                : box?.querySelector('span[style*="height: 5px"] > span')
                  ? 'how far'
                  : box?.querySelector('span')?.textContent;
            const bytes = Buffer.from(src?.split(',')[1] ?? '', 'base64');
            // A piece of the window: its own style alone, none of a card's.
            const frame = (box?.firstElementChild as HTMLElement).style;
            const piece = /radial-gradient|mask-image/.exec(frame.cssText);
            const corner = frame.borderRadius && ` in ${frame.borderRadius}`;
            const at0 = [frame.left, frame.top].every((side) => side === '0px');
            const inCorner = at0 ? corner : `${corner} at a card's place`;
            const at = bytes.indexOf('VP8 ');
            const side = (from: number) =>
                bytes.readUInt16LE(at + from) & 0x3fff;
            const profile = bytes.includes('ICCP') ? ' with a profile' : '';
            // A logo is a PNG with nothing around its colour (tRNS). Read ahead
            // by `decode()`, it asks for other programs than Direct's do.
            const early = decoded.has(box?.querySelector('img'));
            const fit = style?.objectFit === 'contain' ? ' whole' : '';
            const whole = early ? `${fit} read ahead` : fit;
            const logo = bytes.includes('tRNS')
                ? `logo ${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}${whole}${inCorner}`
                : piece && `${piece[0]}${inCorner}`;
            posters.add(
                logo ||
                    (src
                        ? `${side(14)}x${side(16)}${profile}${cut}${seenAt}`
                        : word || 'none yet')
            );
        };
        // jsdom decodes no picture, and loads none.
        async function decode(this: HTMLImageElement) {
            decoded.add(this);
        }
        Object.assign(HTMLImageElement.prototype, { decode });
        const loads = jest
            .spyOn(HTMLImageElement.prototype, 'src', 'set')
            .mockImplementation(function (this: HTMLImageElement, src) {
                this.setAttribute('src', src);
                queueMicrotask(() => this.dispatchEvent(new Event('load')));
            });
        await draw(undefined, read);
        loads.mockRestore();
        Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
        styled.mockRestore();
        expect([...posters]).toEqual([
            '342x513',
            '342x513 cut both ways',
            'none yet',
            '342x456',
            '342x453',
            '342x456 with a profile',
            'HDR',
            'two half seen',
            '342x513 with a profile',
            '342x513 at 0.55',
            'how far',
            'radial-gradient',
            'mask-image',
            'logo 100x56 whole in 12px',
            'logo 100x56 whole in 12px 12px 0 0',
        ]);
    });

    // Each column cuts its posters to the pixel in its own way.
    describe('the places of the posters', () => {
        const { innerWidth } = window;
        afterEach(() => {
            Object.assign(window, { innerWidth });
            document.body.replaceChildren();
            Reflect.deleteProperty(globalThis, 'ResizeObserver');
            jest.useRealTimers();
        });

        it('draws the posters where the cards are once they are still, and there at the next launch', async () => {
            jest.useFakeTimers();
            localStorage.clear();
            let resized: () => void = () => undefined;
            // As a real one, it tells once at first, whatever the size.
            const observe = jest.fn((_: Element) => {
                setTimeout(() => resized(), 16);
            });
            const disconnect = jest.fn();
            Object.assign(globalThis, {
                ResizeObserver: class {
                    observe = observe;
                    disconnect = disconnect;
                    constructor(told: () => void) {
                        resized = told;
                    }
                },
            });
            // The showcase leaves no card on screen in this window (768 px). Two
            // columns: the mouse is on the second film, 4 px higher than its row,
            // and the third one is a row lower. In a category of one film, one.
            let films = 1;
            let width = 158.2;
            const listAt = (at: () => object[]) => {
                const list = document.createElement('app-grid-list');
                list.className = 'grid-list--aurora';
                const card = '<i class="card-thumbnail-container"></i>';
                list.innerHTML = `<div class="grid-list__grid">${card.repeat(3)}</div>`;
                list.querySelectorAll('i').forEach((one, n) => {
                    one.getBoundingClientRect = () => at()[n] as DOMRect;
                });
                const grid = list.firstElementChild as HTMLElement;
                grid.getBoundingClientRect = () =>
                    ({ width: 2 * width + 16, height: 300 * films }) as DOMRect;
                return list;
            };
            let top = 790.5;
            const places = () =>
                [0, 1, 2].map((n) => ({
                    left: 340 + (n % 2) * (width + 16),
                    top: top + [0, -4, 281.3][n],
                    width: n < films ? width : 0,
                    height: width * 1.5,
                }));
            // Each column at both roundings of its height: a lower row is cut
            // another way.
            const onScreen = (second = 298.5) =>
                [40.484375, 40.484375, second, second]
                    .map((at, n) => ({ ...places()[n % 2], top: at }))
                    .filter((one) => one.width > 0);
            const paint = jest.fn<
                Promise<void>,
                Parameters<typeof paintPostersAhead>
            >(async () => undefined);
            /** The next painting lasts until it is told. */
            const held = () => {
                let done: () => void = () => undefined;
                paint.mockImplementationOnce(
                    () => new Promise<void>((resolve) => (done = resolve))
                );
                return () => done();
            };
            let events = new Subject<unknown>();
            const launch = (
                zone: Parameters<typeof keepPostersPainted>[2] = {
                    runOutsideAngular: (run) => run(),
                }
            ) => {
                events = new Subject<unknown>();
                keepPostersPainted(document, events, zone, paint);
            };
            const open = () =>
                events.next(new NavigationEnd(2, '/films', '/films'));
            const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);
            const drawn = () => paint.mock.calls.map((call) => call[1]);
            const move = (kind: string) =>
                document.dispatchEvent(new Event(kind));
            // Beside the shell, the list drawn ahead (`rehearseGrid`): not his.
            const shell = document.createElement('app-workspace-shell');
            const ahead = listAt(() =>
                [8, 128, 248].map((left) => ({
                    left,
                    top: 9,
                    width: 112,
                    height: 168,
                }))
            );
            document.body.append(shell, ahead);

            // All of it outside Angular: each turn of the wheel would check the
            // whole page again. A zone that runs nothing: nothing is heard.
            const heard = jest.spyOn(document, 'addEventListener');
            launch({ runOutsideAngular: jest.fn() });
            open();
            expect(heard).not.toHaveBeenCalled();
            expect(jest.getTimerCount()).toBe(0);
            expect(paint).not.toHaveBeenCalled();
            heard.mockRestore();

            // The wheel may be turning at the launch: still first. Nothing known
            // yet: anywhere. A wheel at Home stops it: once still, it starts again.
            let done = held();
            launch();
            await wait(1);
            move('wheel');
            await wait(POSTERS_STILL_MS - 1);
            expect(paint).not.toHaveBeenCalled();
            await wait(1);
            expect(drawn()).toEqual([undefined]);
            move('wheel');
            expect(paint.mock.calls[0][2]?.()).toBe(true);
            done();
            await wait(POSTERS_STILL_MS);
            expect(drawn()).toEqual([undefined, undefined]);
            // Home has no list: looked for, then left.
            await wait(POSTERS_STILL_MS * LATE_LIST_LOOKS);
            expect(jest.getTimerCount()).toBe(0);

            // Films open, its list after its categories: once still, the wheel
            // first.
            open();
            await wait(POSTERS_STILL_MS * 2.5);
            shell.append(listAt(places));
            move('wheel');
            await wait(POSTERS_STILL_MS - 1);
            expect(paint).toHaveBeenCalledTimes(2);
            done = held();
            await wait(1);
            expect(drawn().slice(2)).toEqual([onScreen()]);
            const grid = shell.querySelector('.grid-list__grid');
            expect(observe.mock.calls).toEqual([[grid]]);
            // What the observer tells at first is no news: it stops nothing.
            await wait(16);
            expect(paint.mock.calls[2][2]?.()).toBe(false);
            done();
            await wait(0);

            // Its column is drawn, then a second one comes beside it: both.
            films = 3;
            open();
            await wait(POSTERS_STILL_MS);
            expect(drawn().slice(3)).toEqual([onScreen()]);
            expect(onScreen()).toHaveLength(4);

            // Its rows moved, or one film again: every program is there.
            move('scroll');
            top = 12.5;
            open();
            await wait(POSTERS_STILL_MS);
            films = 1;
            open();
            await wait(POSTERS_STILL_MS);
            expect(paint).toHaveBeenCalledTimes(4);
            films = 3;

            // Other columns, and the wheel while they are drawn: stopped, then
            // drawn again once still.
            width = 171.4;
            done = held();
            resized();
            await wait(POSTERS_STILL_MS);
            const stopped = paint.mock.calls[4][2];
            expect(stopped?.()).toBe(false);
            move('wheel');
            expect(stopped?.()).toBe(true);
            done();
            await wait(POSTERS_STILL_MS);
            const last = onScreen(318.5);
            expect(drawn().slice(4)).toEqual([last, last]);

            // The column dragged back: every program is there. Then dragged again,
            // a category of one film: its column alone.
            width = 158.2;
            resized();
            await wait(POSTERS_STILL_MS);
            expect(paint).toHaveBeenCalledTimes(6);
            films = 1;
            width = 180.4;
            resized();
            await wait(POSTERS_STILL_MS);
            expect(drawn().slice(6)).toEqual([onScreen(331.5)]);

            // Films left: its list is not held in memory.
            expect(disconnect).toHaveBeenCalledTimes(1);
            shell.replaceChildren();
            open();
            await wait(POSTERS_STILL_MS);
            expect(disconnect).toHaveBeenCalledTimes(2);

            // The next launch, at Home: there, where the last full row was.
            // Another window: anywhere.
            films = 3;
            width = 158.2;
            launch();
            await wait(POSTERS_STILL_MS);
            expect(drawn().slice(7)).toEqual([onScreen()]);
            Object.assign(window, { innerWidth: innerWidth + 1 });
            launch();
            await wait(POSTERS_STILL_MS);
            expect(drawn().slice(8)).toEqual([undefined]);
        });
    });

    // 5-PAGES-CODE-AU-REPOS-F3 (Hugo, 22 Dec 2026: « chaque temps de réponse
    // de l'application est réduit »): Films, the Settings and the Downloads
    // read their code from the disk once clicked.
    // Then their grid, drawn once (5-FILMS-1ER-CLIC-UN-BLOC-DE-120-MS-F3), the
    // player, once too (5-FICHE-PREMIER-FILM-OUVERT-120MS-F5), and the titles
    // of « Nouveautés » (5-NOUVEAUTES-PRETES-AVANT-LE-CLIC-F7), then a phone's
    // « Catégories à afficher » (5-TEL-FILMS-BOITE-CATEGORIES-177MS-F6).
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
            drawCategoriesAhead: jest.fn(async (_: Injector) => undefined),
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
        expect(xtream.drawCategoriesAhead).not.toHaveBeenCalled();

        played();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(xtream.keepNewTitlesReady).toHaveBeenCalledTimes(1);
        expect(xtream.keepNewTitlesReady.mock.calls[0]).toEqual([injector]);
        expect(xtream.drawCategoriesAhead.mock.calls).toEqual([[injector]]);

        // The workspace asks for it as it opens.
        const shell = readFileSync(
            join(__dirname, 'workspace-shell.component.ts'),
            'utf8'
        );
        expect(shell).toMatch(
            /\n {8}warmBarPages\(router, inject\(Injector\)\);/
        );
    });

    // 5-FILMS-1ER-CLIC-PROFIL-NEUF-F7: a line of the column in a file of its
    // own came after the list at the first click of every launch, its file
    // loaded ahead or not: a deferred block asks `import()` again.
    it('loads the lines of the column at rest, which never defers them again', () => {
        const read = (file: string) =>
            readFileSync(join(__dirname, file), 'utf8');
        expect(read('workspace-shell.component.ts')).toMatch(
            /\n {8}warmPlayerChunk\(router, loadColumnLines\);/
        );
        expect(
            read(
                '../workspace-context-panel/workspace-context-panel.component.html'
            )
        ).not.toContain('@defer');
    });

    // The mobile app, 4.76. Without its showcase there, Films would push its
    // title and its cards down.
    it('gets nothing ready on a phone hot or short of battery, but the showcase', () => {
        const phone = globalThis as { AuroraPhone?: unknown };
        const say = (calm: boolean) => {
            phone.AuroraPhone = { tell: jest.fn(), calm };
            window.dispatchEvent(
                new CustomEvent('aurora:app', { detail: { order: 'calm' } })
            );
        };
        const router = {
            config: [],
            events: new Subject<unknown>(),
            navigated: true,
        } as unknown as Router;
        const players = jest.fn(async () => undefined);
        const showcase = jest.fn(async () => undefined);
        const feature = jest.fn(() => new Promise<never>(() => undefined));
        jest.useFakeTimers();
        try {
            say(true);
            warmPlayerChunk(router, players, afterPhoneRests);
            warmPlayerChunk(router, showcase);
            warmBarPages(router, {} as Injector, feature);
            jest.advanceTimersByTime(10_000);
            expect(showcase).toHaveBeenCalledTimes(1);
            expect(players).not.toHaveBeenCalled();
            expect(feature).not.toHaveBeenCalled();

            // Then as after a first screen: a second later.
            say(false);
            jest.advanceTimersByTime(999);
            expect(feature).not.toHaveBeenCalled();
            jest.advanceTimersByTime(1);
            expect(players).toHaveBeenCalledTimes(1);
            expect(feature).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
            delete phone.AuroraPhone;
        }

        const shell = readFileSync(
            join(__dirname, 'workspace-shell.component.ts'),
            'utf8'
        );
        expect(shell).toMatch(
            /\n {8}warmPlayerChunk\(router, undefined, afterPhoneRests\);/
        );
        expect(shell).toMatch(/\n {12}warmPlayerChunk\(router, showcase\);/);
    });
});
