import {
    createPlaybackDiagnostic,
    createPlaybackSourceMetadata,
    InlinePlaybackPlayer,
    type PlaybackDiagnostic,
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
} from '@iptvnator/playback/util';
import {
    forgetSoundlessFilms,
    isSoundlessFilm,
    rememberSoundlessFilm,
} from '../html-video-player/html-video-audio-relay-sound';
import type { HtmlVideoMpegTsConfig } from '../html-video-player/html-video-mpegts';
import { applyPictureFormat } from '../player-controls/picture-format';
import { LONG_PAUSE_MS } from '../web-video-support/long-pause';
import { NOTHING_RECEIVED } from '../web-video-support/mpegts-live-recovery';
import { SILENT_S, SILENT_SOON_S } from '../web-video-support/silent-stream';
import { WebVideoSourceTracks } from '../web-video-support/web-video-source-tracks';
import { WebVideoSubtitleStyle } from '../web-video-support/web-video-subtitle-style';
import { HtmlVideoPhone } from './html-video-phone';
import {
    HtmlVideoPhoneFilms,
    type PhoneFilmsPlayer,
} from './html-video-phone-films';
import { forgetPhoneFilms } from './phone-films';
import type {
    PhoneVideoFilm,
    PhoneVideoReport,
    PhoneVideoTrack,
} from './phone-video.model';
import { holeIn } from './phone-video-window';

const FILM = 'http://provider.test/movie/film.mkv';

const track = (
    id: number,
    language: string,
    more: Partial<PhoneVideoTrack> = {}
): PhoneVideoTrack => ({ id, label: '', language, on: false, ...more });

describe('HtmlVideoPhone: the phone app’s player, and its tracks in our menus (4.19)', () => {
    const page = globalThis as { AuroraPhone?: unknown };
    const lang = document.documentElement.lang;
    const observer = globalThis.ResizeObserver;
    let tell: jest.Mock;
    let load: jest.SpyInstance;
    /** The phone's player, as it is laid out: its box, its stage, its video. */
    let shell: HTMLElement;
    let stage: HTMLElement;
    let video: HTMLVideoElement;
    let phone: HtmlVideoPhone;
    let menus: WebVideoSourceTracks;
    let refresh: jest.Mock;
    let showCaptions: boolean;
    let android: Partial<PhoneVideoReport>;
    let last: { film: number; order: number };
    /** What the player around it is asked, a channel's alone but the first. */
    let live: boolean;
    let another: boolean;
    let paused: jest.Mock;
    let askPlace: jest.Mock;
    let onHeld: jest.Mock;
    let onReconnecting: jest.Mock;
    let issues: PlaybackDiagnostic[];
    let config: HtmlVideoMpegTsConfig;

    beforeEach(() => {
        live = another = false;
        paused = jest.fn(() => video.paused);
        askPlace = jest.fn().mockResolvedValue('free');
        onHeld = jest.fn();
        onReconnecting = jest.fn();
        issues = [];
        document.documentElement.lang = 'fr';
        tell = jest.fn();
        page.AuroraPhone = { tell, player: true };
        // jsdom has none.
        load = jest
            .spyOn(HTMLMediaElement.prototype, 'load')
            .mockImplementation(() => undefined);
        globalThis.ResizeObserver = class {
            observe = () => undefined;
            unobserve = () => undefined;
            disconnect = () => undefined;
        };
        shell = document.createElement('section');
        shell.className = 'player-shell player-shell--phone';
        stage = shell.appendChild(document.createElement('div'));
        video = stage.appendChild(document.createElement('video'));
        document.body
            .appendChild(document.createElement('app-root'))
            .append(shell);
        config = {
            video: () => video,
            play: () => void video.play().catch(() => undefined),
            isLive: () => live,
            emitPlaybackIssue: (issue) => issues.push(issue),
            onReconnecting,
            askPlace: () => askPlace,
            anotherVersion: () => another,
            paused,
            onHeld,
        };
        phone = new HtmlVideoPhone(config);
        refresh = jest.fn();
        showCaptions = false;
        menus = new WebVideoSourceTracks({
            video,
            showCaptions: () => showCaptions,
            refresh,
        });
        android = {
            state: 'ready',
            wanted: true,
            moving: true,
            at: 0,
            duration: 100,
            seekable: true,
            heldFrom: 0,
            heldTo: 30,
            width: 1920,
            height: 1080,
            sounds: [],
            captions: [],
        };
    });

    afterEach(() => {
        menus.destroy();
        phone.stop();
        load.mockRestore();
        delete page.AuroraPhone;
        document.documentElement.lang = lang;
        document.body.replaceChildren();
        globalThis.ResizeObserver = observer;
    });

    function start(): void {
        const film = { url: FILM, at: 0, length: 0, language: 'fr' };
        // As one asked in the click, which no player emptied (`FilmAhead`).
        video.append(document.createElement('source'));
        phone.start(film, (session) => {
            // Before anything is asked of Android, nor left to the page.
            expect(tell).not.toHaveBeenCalled();
            expect(video.childElementCount).toBe(0);
            menus.setSource({ kind: 'phone', session });
        });
        asked();
    }

    /** What Android was asked since the last time, without the numbers. */
    function asked(): unknown[] {
        return tell.mock.calls.splice(0).map(([order, name, details]) => {
            const { film, order: number, ...rest } = details;
            last = { film, order: number };
            return [order, name, rest];
        });
    }

    /** Android answers, as `phone.js` hands it to the page. */
    function report(change: Partial<PhoneVideoReport>): void {
        android = { ...android, ...change };
        const detail = { order: 'engine', args: [{ ...android, ...last }] };
        window.dispatchEvent(new CustomEvent('aurora:app', { detail }));
    }

    const shown = () =>
        menus.getSubtitleTracks().find(({ selected }) => selected)?.id;

    it('is there only in an app that says it has one, and on a phone’s own player', () => {
        expect(phone.isThere()).toBe(true);
        // A tablet, or a phone unfolded.
        shell.classList.remove('player-shell--phone');
        expect(phone.isThere()).toBe(false);
        shell.classList.add('player-shell--phone');
        page.AuroraPhone = { tell };
        expect(phone.isThere()).toBe(false);
        delete page.AuroraPhone;
        expect(phone.isThere()).toBe(false);
    });

    it('lists the sounds by their names; the one picked is asked of Android, and checked once it plays', () => {
        start();
        expect(menus.getAudioTracks()).toEqual([]);
        // Nothing to ask before the film is read.
        menus.setAudioTrack(3);
        expect(asked()).toEqual([]);

        const sounds = [track(3, 'en', { on: true }), track(5, 'de')];
        report({ sounds });
        expect(menus.getAudioTracks()).toEqual([
            { id: 3, label: 'Anglais', selected: true, language: 'en' },
            { id: 5, label: 'Allemand', selected: false, language: 'de' },
        ]);
        expect(refresh).toHaveBeenCalledTimes(1);
        report({ at: 1 });
        expect(refresh).toHaveBeenCalledTimes(1);

        menus.setAudioTrack(9);
        expect(asked()).toEqual([]);
        menus.setAudioTrack(5);
        expect(asked()).toEqual([['engine', 'sound', { id: 5 }]]);
        report({ sounds: [track(3, 'en'), track(5, 'de', { on: true })] });
        expect(refresh).toHaveBeenCalledTimes(2);
        expect(menus.getAudioTracks().map((line) => line.selected)).toEqual([
            false,
            true,
        ]);
        expect(menus.getQualityLevels()).toEqual([]);
        expect(menus.isAutoQualityEnabled()).toBe(true);

        // One nothing here reads, and a picture the processor decodes.
        expect(menus.getDecoding()).toEqual({});
        report({ unheard: 'MP2', onProcessor: true });
        expect(refresh).toHaveBeenCalledTimes(3);
        expect(menus.getDecoding()).toEqual({
            unheardSound: 'MP2',
            pictureOnProcessor: true,
        });
    });

    it('shows by itself the subtitle that suits the sound, only with the setting, until one is picked', () => {
        const captions = [
            track(10, 'fr', { label: 'SDH' }),
            track(11, 'fr', { forced: true }),
            track(12, 'en', { picture: true }),
        ];
        const show = (id: number) =>
            report({
                captions: captions.map((line) => ({
                    ...line,
                    on: line.id === id,
                })),
            });
        start();
        report({ sounds: [track(3, 'en', { on: true })], captions });
        expect(asked()).toEqual([]);
        expect(menus.getSubtitleTracks()).toEqual([
            {
                id: 10,
                label: 'Français · SDH',
                selected: false,
                language: 'fr',
            },
            {
                id: 11,
                label: 'Français',
                selected: false,
                language: 'fr',
                forced: true,
            },
            {
                id: 12,
                label: 'Anglais',
                selected: false,
                language: 'en',
                picture: true,
            },
        ]);

        // A sound in another language: the whole one.
        showCaptions = true;
        menus.refreshInputs();
        expect(asked()).toEqual([['engine', 'caption', { id: 10 }]]);
        show(10);
        expect(shown()).toBe(10);
        expect(asked()).toEqual([]);

        // In ours: the forced one only.
        report({ sounds: [track(3, 'fr', { on: true })] });
        expect(asked()).toEqual([['engine', 'caption', { id: 11 }]]);
        show(11);
        showCaptions = false;
        menus.refreshInputs();
        expect(asked()).toEqual([['engine', 'caption', { id: -1 }]]);
        show(-1);

        // By the menu: the setting no longer counts, « none » included.
        menus.setSubtitleTrack(99);
        expect(asked()).toEqual([]);
        menus.setSubtitleTrack(12);
        expect(asked()).toEqual([['engine', 'caption', { id: 12 }]]);
        show(12);
        menus.refreshInputs();
        expect(asked()).toEqual([]);
        menus.setSubtitleTrack(-1);
        expect(asked()).toEqual([['engine', 'caption', { id: -1 }]]);
        show(-1);
        showCaptions = true;
        menus.refreshInputs();
        expect(asked()).toEqual([]);
    });

    it('from its first picture on, the page is seen through the player’s box: big, small, alone', async () => {
        const root = document.documentElement;
        const seen = () => root.getAttribute('data-phone-film');
        const glass = () => [
            ...document.querySelectorAll('[data-phone-film-glass]'),
        ];
        const hole = () =>
            document
                .querySelector<HTMLElement>('app-root')
                ?.style.getPropertyValue('clip-path');
        const smallWindow = (on: boolean) =>
            window.dispatchEvent(
                new CustomEvent('aurora:app', {
                    detail: { order: 'smallWindow', args: [on] },
                })
            );
        /** Its subtitles too, over a page the small window hides. */
        const linesOver = () =>
            document
                .querySelector('.phone-film-lines')
                ?.hasAttribute('popover');
        const places = jest.fn();
        window.addEventListener('aurora:place', places);
        try {
            start();
            // A sound alone keeps the player's black.
            report({ width: 0, height: 0 });
            expect([seen(), glass()]).toEqual([null, []]);

            report({ width: 1920, height: 1080 });
            expect(seen()).toBe('big');
            expect(glass()).toEqual([shell, stage, video]);
            report({ at: 1 });
            expect(places).toHaveBeenCalledTimes(1);

            // Made small: taken out of its page, then given its place.
            const parking = document.createElement('div');
            parking.className = 'mini-parking';
            document.body.append(parking);
            parking.append(shell);
            shell.style.left = '10px';
            await new Promise((resolve) => setTimeout(resolve));
            expect(seen()).toBe('mini');
            expect(hole()).toMatch(/^path\(evenodd/);
            // Nothing on `html`, at each frame under a finger: the whole page
            // would inherit it, and be restyled for it (41 ms a frame).
            expect(root.style).toHaveLength(0);
            expect(places).toHaveBeenCalledTimes(2);

            smallWindow(true);
            expect([seen(), linesOver(), hole()]).toEqual(['alone', true, '']);
            smallWindow(false);
            expect([seen(), linesOver()]).toEqual(['mini', false]);
            expect(hole()).toMatch(/^path\(evenodd/);

            smallWindow(true);
            phone.stop();
            expect([seen(), glass(), hole()]).toEqual([null, [], '']);
            expect(document.querySelector('.phone-film-lines')).toBeNull();
            expect(asked()).toEqual([['engine', 'close', {}]]);
            // The next film does not start in a window that is gone.
            start();
            report({ at: 0 });
            expect(seen()).toBe('mini');
            expect(hole()).toMatch(/^path\(evenodd/);
            // One that starts in it is alone before its first picture.
            phone.stop();
            expect(hole()).toBe('');
            asked();
            page.AuroraPhone = { tell, player: true, small: true };
            start();
            expect([seen(), glass()]).toEqual(['alone', [shell, stage, video]]);
            expect(linesOver()).toBe(true);
        } finally {
            window.removeEventListener('aurora:place', places);
        }
    });

    it('the hole is the small player’s own shape, wherever the page starts', () => {
        const page = { left: 0, top: 24, width: 390, height: 800 };
        const box = { left: 10, top: 124, width: 200, height: 112 };
        expect(holeIn(page, box, 12)).toBe(
            'path(evenodd, "M-9999 -9999H99999V99999H-9999Z' +
                'M22 100h176a12 12 0 0 1 12 12v88a12 12 0 0 1 -12 12' +
                'h-176a12 12 0 0 1 -12 -12v-88a12 12 0 0 1 12 -12Z")'
        );
    });

    it('stopped, or its source gone: nothing more is heard, the element is a plain one', () => {
        start();
        const sounds = [track(3, 'en', { on: true })];
        report({ sounds });
        refresh.mockClear();
        menus.clearSource();
        expect(menus.getAudioTracks()).toEqual([]);
        report({ sounds: [track(3, 'de', { on: true })] });
        expect(refresh).not.toHaveBeenCalled();

        phone.stop();
        expect(asked()).toEqual([['engine', 'close', {}]]);
        expect(phone.tracks()).toEqual({ sounds: [], captions: [] });
        expect(video.currentTime).toBe(0);
        report({ at: 50, sounds });
        expect(video.currentTime).toBe(0);
        expect(phone.tracks()).toEqual({ sounds: [], captions: [] });
    });

    describe('its subtitles, written over the picture', () => {
        /** Each time the lines of a loaded file are read. */
        let reads: jest.Mock;

        /** The browser's own, which jsdom has not. */
        class Cue {
            constructor(
                public startTime: number,
                public endTime: number,
                public text: string
            ) {}

            getCueAsHTML(): DocumentFragment {
                const words = document.createElement('template');
                words.innerHTML = this.text;
                return words.content;
            }
        }

        beforeEach(() => {
            jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
            (globalThis as { VTTCue?: unknown }).VTTCue = Cue;
            reads = jest.fn();
            const heard = new EventTarget();
            const list = Object.assign([] as unknown[], {
                addEventListener: heard.addEventListener.bind(heard),
                removeEventListener: heard.removeEventListener.bind(heard),
            });
            Object.defineProperty(video, 'textTracks', { value: list });
            video.addTextTrack = (_kind, label = '') => {
                const cues: Cue[] = [];
                let mode: TextTrackMode = 'hidden';
                const added = {
                    label,
                    get cues() {
                        reads();
                        return cues;
                    },
                    get mode() {
                        return mode;
                    },
                    set mode(next) {
                        mode = next;
                        heard.dispatchEvent(new Event('change'));
                    },
                    addCue: (cue: Cue) => void cues.push(cue),
                    removeCue: (cue: Cue) =>
                        void cues.splice(cues.indexOf(cue), 1),
                };
                list.push(added);
                return added as unknown as TextTrack;
            };
        });

        afterEach(() => {
            jest.useRealTimers();
            delete (globalThis as { VTTCue?: unknown }).VTTCue;
        });

        const box = () =>
            stage.querySelector('.phone-film-lines') as HTMLElement;
        const written = () =>
            [...box().querySelectorAll('span')].map((line) => line.innerHTML);

        it('those Android reads: each written once, its words alone if wanted, later or sooner, in the style picked', () => {
            const style = new WebVideoSubtitleStyle();
            const before = style.current();
            const lines = ['<i>Bonjour</i>', '[Musique]\nSalut'];
            showCaptions = true;
            start();
            expect(menus.canAdjustSubtitleDelay()).toBe(false);
            report({
                sounds: [track(3, 'en', { on: true })],
                captions: [track(10, 'fr', { on: true })],
                lines,
            });
            expect(box().previousElementSibling).toBe(video);
            expect(written()).toEqual(lines);
            // Over the buttons while they show: their room, held by
            // controls-caption-lift.spec.ts, is read by the lines' sheet.
            const sheet = document.getElementById('phone-film-lines');
            expect(sheet?.textContent).toMatch(
                /> \* \{\s*--lift: max\(\s*var\(--player-captions-lift, 0px\),/
            );
            expect(sheet?.textContent).toMatch(
                /> div \{[^}]*translateY\(calc\(-1 \* max\(3em, var\(--lift\)\)\)\)/
            );
            const first = box().querySelector('p');
            report({ at: 1 });
            expect(box().querySelector('p')).toBe(first);

            menus.setDialogueOnly(true);
            expect(written()).toEqual(['<i>Bonjour</i>', 'Salut']);
            expect(menus.canAdjustSubtitleDelay()).toBe(true);
            expect(asked()).toEqual([]);
            menus.setSubtitleDelay(1.5);
            expect(asked()).toEqual([['engine', 'delay', { delay: 1.5 }]]);

            try {
                style.attach(video);
                style.set({ ...before, color: '#ffff00' });
                const line = box().querySelector('p') as HTMLElement;
                expect(getComputedStyle(line).color).toBe('rgb(255, 255, 0)');
            } finally {
                style.set(before);
                style.destroy();
            }
            report({ lines: [] });
            expect(written()).toEqual([]);
        });

        it('those of a loaded file: on time, moved even in pause, read again only when they change', () => {
            start();
            report({ at: 0.5 });
            const file = {
                name: 'film.srt',
                format: 'srt' as const,
                content:
                    '1\n00:00:01,100 --> 00:00:01,600\nUn\n\n' +
                    '2\n00:00:05,000 --> 00:00:08,000\nDeux\n',
            };
            expect(menus.addExternalSubtitleFile(file)).toBe(true);
            // The first `timeupdate` after it starts is at 1.25 s.
            jest.advanceTimersByTime(595);
            expect(written()).toEqual([]);
            jest.advanceTimersByTime(10);
            expect(written()).toEqual(['Un']);
            jest.advanceTimersByTime(500);
            expect(written()).toEqual([]);

            jest.advanceTimersByTime(900);
            reads.mockClear();
            jest.advanceTimersByTime(1000);
            expect(reads).not.toHaveBeenCalled();

            // At 3.5 s: its second line now goes from 3 to 6.
            video.pause();
            menus.setSubtitleDelay(-2);
            expect(written()).toEqual(['Deux']);
            menus.setSubtitleTrack(-1);
            expect(written()).toEqual([]);
        });

        it('those that are pictures: where the disc put them, whatever the format', async () => {
            start();
            Object.defineProperties(box(), {
                clientWidth: { value: 1600 },
                clientHeight: { value: 450 },
            });
            const picture = {
                id: 1,
                url: 'data:image/png;base64,AA==',
                planeWidth: 1920,
                planeHeight: 1080,
                x: 480,
                y: 900,
                width: 960,
                height: 120,
            };
            report({ pictures: [picture] });
            const image = box().querySelector('img') as HTMLImageElement;
            const { style } = image;
            expect([style.left, style.top]).toEqual(['600px', '375px']);
            expect([style.width, style.height]).toEqual(['400px', '50px']);
            expect(style.getPropertyValue('--picture-below')).toBe('25px');
            report({ at: 1 });
            expect(box().querySelector('img')).toBe(image);

            applyPictureFormat(video, 'zoom');
            await Promise.resolve();
            expect(parseFloat(style.width)).toBeCloseTo(537.8, 1);
            report({ pictures: [] });
            expect(box().querySelector('img')).toBeNull();
        });
    });

    it('says whether it has a film, and whether Android could not open it', () => {
        const now = () => [phone.plays(), phone.refused()];
        expect(now()).toEqual([false, false]);
        start();
        expect(now()).toEqual([true, false]);
        report({ state: 'failed', error: { code: 4, message: 'picture' } });
        expect(now()).toEqual([true, true]);
        phone.stop();
        expect(now()).toEqual([false, false]);
    });

    // APK-MOBILE.md, 4.24: as a channel the page plays (`HtmlVideoMpegTs`).
    describe('a channel', () => {
        const CHANNEL = 'http://provider.test/live/1.ts';
        const refused = (status: number) => ({
            code: 2 as const,
            message: `ERROR_CODE_IO_BAD_HTTP_STATUS ${status}`,
        });
        const CUT = {
            code: 2 as const,
            message: 'ERROR_CODE_IO_NETWORK_CONNECTION_FAILED',
        };

        beforeEach(() => {
            jest.useFakeTimers();
            live = true;
            android = { ...android, duration: null, seekable: false };
        });

        afterEach(() => {
            forgetSoundlessFilms();
            jest.useRealTimers();
        });

        const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);
        /** A restart due at once, and the question before it. */
        const settle = () => wait(10);
        const fail = (error: PhoneVideoReport['error']) =>
            report({ state: 'failed', moving: false, error });
        const opens = () =>
            asked().filter((order) => (order as unknown[])[1] === 'open');
        /** How many times Android was asked to open it, since the last time. */
        const opened = () => opens().length;

        function tune(handedOver = false): void {
            // The film before it was watched faster: a channel never is.
            video.playbackRate = 1.5;
            const film = { url: CHANNEL, at: 0, length: 0, language: 'fr' };
            phone.start(film, () => undefined, handedOver);
            expect(opens()).toMatchObject([
                ['engine', 'open', { speed: 1, live: true }],
            ]);
        }

        /** Its picture moves for two seconds. */
        async function plays(): Promise<void> {
            report({ state: 'ready', moving: true, error: undefined });
            await wait(2_000);
        }

        it.each([
            ['cut', () => fail(CUT)],
            ['refused where it played', () => fail(refused(403))],
            ['broken', () => fail({ code: 3, message: 'Decoder' })],
            ['closed', () => report({ state: 'ended', moving: false })],
        ])(
            '%s, it opens again by itself, without a word to the page',
            async (how, stop) => {
                const heard = jest.fn();
                video.addEventListener('error', heard);
                video.addEventListener('ended', heard);
                tune();
                await plays();
                stop();
                await settle();
                expect(opened()).toBe(1);
                // A picture that broke lost no connection.
                const asks = how === 'broken' ? 0 : 1;
                expect(askPlace).toHaveBeenCalledTimes(asks);
                expect(onReconnecting).toHaveBeenCalledTimes(asks);
                await plays();
                expect(video.paused).toBe(false);
                expect(heard).not.toHaveBeenCalled();
                expect(issues).toEqual([]);
            }
        );

        it('its place taken: it opens nothing, and says so', async () => {
            askPlace.mockResolvedValue('full');
            tune();
            await plays();
            fail(refused(458));
            await wait(600_000);
            expect(opened()).toBe(0);
            expect(issues).toEqual([
                expect.objectContaining({ httpStatus: 458 }),
            ]);
        });

        const PROGRAMME = [{ title: '', startSeconds: 0, endSeconds: 3600 }];
        const WANTED = { http: { 'user-agent': 'MAG250' } };
        const headers = { 'User-Agent': 'MAG250' };
        const keys = { ['0'.repeat(32)]: 'f'.repeat(32) };
        const locked = (supported: boolean) => ({
            drm: { licenseType: 'clearkey', clearKeys: keys, supported },
        });
        /** What Android is told of the ones it plays, by the end of their address. */
        const SAID: Record<string, Partial<PhoneVideoFilm>> = {
            m3u8: { headers, list: true },
            mpd: { dash: true, keys },
        };
        const DOWNLOADED = `http://127.0.0.1:4500/film/${'a'.repeat(24)}/1.mkv`;
        it.each([
            [CHANNEL, true, Infinity, PROGRAMME, {}],
            ['http://provider.test/live/1.m3u8', false, NaN, PROGRAMME, {}],
            // Watched again (6.5): as long as its programme, or as it was before.
            ['http://provider.test/timeshift/1.ts', true, 3600, PROGRAMME, {}],
            ['http://provider.test/timeshift/1.ts', true, 900, null, {}],
            // The page cannot send what its provider wants (4.22), nor Android open what ClearKey did not lock (4.23).
            ['http://provider.test/live/2.m3u8', true, Infinity, null, WANTED],
            [
                'http://provider.test/live/2.mpd',
                true,
                Infinity,
                null,
                locked(true),
            ],
            [
                'http://provider.test/live/3.mpd',
                false,
                NaN,
                null,
                locked(false),
            ],
            [DOWNLOADED, true, 900, null, WANTED],
        ])('%s, seen mute, is Android’s to play: %s, %s s long', (...one) => {
            const [url, takes, length, segments, more] = one;
            live = url.includes('/live/');
            rememberSoundlessFilm(url);
            const player = {
                channel: { url, ...more },
                isLive: () => live,
                knownDurationSeconds: () => 900,
                timelineSegments: () => segments,
                audioCodec: () => null,
                videoNalLengthSize: () => null,
                startTime: () => 0,
                askPlace: () => null,
                playbackIssue: { emit: jest.fn() },
                playChannel: jest.fn(),
            } as unknown as PhoneFilmsPlayer;
            const films = new HtmlVideoPhoneFilms(
                config,
                player,
                null,
                () => undefined
            );
            expect(films.start(url)).toBe(takes);
            const said = opens().map((order) => {
                const [, , details] = order as [string, string, object];
                const { headers, list, dash, keys } = details as PhoneVideoFilm;
                return { headers, list, dash, keys };
            });
            const [end] = url.split('.').slice(-1);
            expect(said).toEqual(takes ? [SAID[end] ?? {}] : []);
            report({ at: 2 });
            expect(video.duration).toBe(length);
            films.destroy();
        });

        it('refused or closed before it ever played, it is said; just handed over by the page, it is tried again', async () => {
            tune();
            report({ state: 'ended', moving: false });
            await wait(60_000);
            expect(opened()).toBe(0);
            expect(issues.splice(0)).toEqual([
                expect.objectContaining({ code: 'network-error' }),
            ]);

            tune();
            fail(refused(403));
            await wait(60_000);
            expect(opened()).toBe(0);
            expect(issues).toEqual([
                expect.objectContaining({
                    code: 'network-error',
                    httpStatus: 403,
                }),
            ]);

            tune(true);
            fail(refused(403));
            await settle();
            expect(opened()).toBe(1);
            await plays();
            expect(issues).toHaveLength(1);
        });

        it.each([false, true])(
            'one Android cannot read is the page’s to try, at once (handed over: %s)',
            async (handedOver) => {
                const failed = jest.fn();
                video.addEventListener('error', failed);
                tune(handedOver);
                fail({ code: 4, message: 'picture video/mpeg2' });
                expect(failed).toHaveBeenCalledTimes(1);
                expect(phone.refused()).toBe(true);
                await wait(60_000);
                expect(opened()).toBe(0);
                expect(issues).toEqual([]);
            }
        );

        it('a picture that breaks again and again is said; minutes apart, it always comes back', async () => {
            const breaks = async () => {
                fail({ code: 3, message: 'Decoder' });
                await settle();
                return opened();
            };
            tune();
            for (let i = 0; i < 5; i += 1) {
                await plays();
                await wait(60_000);
                expect(await breaks()).toBe(1);
            }
            expect(issues).toEqual([]);
            // Without a picture in between: three in all, then its failure.
            expect(await breaks()).toBe(1);
            expect(await breaks()).toBe(1);
            expect(await breaks()).toBe(0);
            expect(issues).toEqual([
                expect.objectContaining({
                    code: PlaybackDiagnosticCode.MediaDecodeError,
                }),
            ]);
        });

        it.each([
            [true, SILENT_SOON_S],
            [false, SILENT_S],
        ])(
            'silent from its start (another version: %s), it is closed and said after %s s',
            async (other, seconds) => {
                rememberSoundlessFilm(CHANNEL);
                another = other;
                tune();
                await wait((seconds - 1) * 1_000);
                expect(asked()).toEqual([]);
                await wait(1_000);
                expect(asked()).toEqual([['engine', 'close', {}]]);
                expect(onHeld.mock.calls).toEqual([['silent']]);
                await wait(120_000);
                expect(issues).toHaveLength(1);
                expect(JSON.stringify(issues)).toContain('ConnectingTimeout');
                // Nothing of it ever came here: the page has the next try.
                expect(isSoundlessFilm(CHANNEL)).toBe(false);
            }
        );

        it('handed over by the page, then silent, it is closed as soon as one that played', async () => {
            tune(true);
            await wait((SILENT_SOON_S - 1) * 1_000);
            expect(asked()).toEqual([]);
            await wait(1_000);
            expect(asked()).toContainEqual(['engine', 'close', {}]);
            expect(onHeld.mock.calls).toEqual([['silent']]);
        });

        it('silent once it played, it opens again; what still comes is no silence', async () => {
            rememberSoundlessFilm(CHANNEL);
            tune();
            await plays();
            for (let heldTo = 31; heldTo < 91; heldTo += 1) {
                report({ state: 'waiting', moving: false, heldTo });
                await wait(1_000);
            }
            expect(opened()).toBe(0);
            await wait(SILENT_SOON_S * 1_000);
            await settle();
            expect(onHeld.mock.calls).toEqual([['silent']]);
            expect(askPlace).toHaveBeenCalledTimes(1);
            expect(opened()).toBe(1);
            expect(issues).toEqual([]);
            expect(isSoundlessFilm(CHANNEL)).toBe(true);
        });

        it('left in pause for three minutes, or cut in pause, its connection goes; « Lecture » asks for its place and opens it again', async () => {
            tune();
            await plays();
            video.pause();
            await wait(LONG_PAUSE_MS - 1);
            expect(asked()).toEqual([['engine', 'pause', {}]]);
            await wait(600_000);
            expect(asked()).toEqual([['engine', 'close', {}]]);
            expect(onHeld).toHaveBeenCalledTimes(1);
            expect(askPlace).not.toHaveBeenCalled();

            void video.play().catch(() => undefined);
            await settle();
            expect(askPlace).toHaveBeenCalledTimes(1);
            expect(opened()).toBe(1);

            await plays();
            video.pause();
            expect(asked()).toEqual([['engine', 'pause', {}]]);
            fail(CUT);
            await wait(60_000);
            expect(opened()).toBe(0);
            expect(onHeld).toHaveBeenCalledTimes(2);
            void video.play().catch(() => undefined);
            await settle();
            expect(askPlace).toHaveBeenCalledTimes(2);
            expect(opened()).toBe(1);
            expect(issues).toEqual([]);
        });

        it('« Revenir au direct » opens it again, at its present, and plays it', async () => {
            tune();
            await plays();
            phone.toPresent()?.();
            expect(opens()).toMatchObject([
                ['engine', 'open', { at: 0, speed: 1, live: true }],
            ]);
            // The place it left still counted: a cut, never a failure.
            fail(refused(403));
            await settle();
            expect(askPlace).toHaveBeenCalledTimes(1);
            expect(opened()).toBe(1);

            await plays();
            video.pause();
            phone.toPresent()?.();
            await settle();
            expect(opened()).toBe(1);
            expect(video.paused).toBe(false);
            expect(askPlace).toHaveBeenCalledTimes(1);
            expect(issues).toEqual([]);

            // A film has its own jumps.
            live = false;
            phone.start(
                { url: CHANNEL, at: 0, length: 0, language: 'fr' },
                () => undefined
            );
            expect(phone.toPresent()).toBeNull();
        });

        it.each([
            ['cut', async () => fail(CUT)],
            ['left for long', () => wait(LONG_PAUSE_MS)],
        ])(
            '%s in pause, « Revenir au direct » asks for its place and opens it once',
            async (how, leave) => {
                tune();
                await plays();
                video.pause();
                expect(asked()).toEqual([['engine', 'pause', {}]]);
                await leave();
                await settle();
                expect(opened()).toBe(0);

                phone.toPresent()?.();
                await settle();
                expect(askPlace).toHaveBeenCalledTimes(1);
                expect(opened()).toBe(1);
                await plays();
                expect(opened()).toBe(0);
            }
        );

        it('opens again with the sound picked in the menu, each time; the next one with its own', async () => {
            const inEnglish = [['engine', 'open', { language: 'en' }]];
            tune();
            const sounds = [track(1, 'fr', { on: true }), track(2, 'en')];
            report({ sounds });
            await plays();
            phone.pick('sound', 2);
            phone.pick('caption', 1);
            asked();
            fail(CUT);
            await settle();
            expect(opens()).toMatchObject(inEnglish);
            // Nothing read of it yet: no track says which one it was.
            phone.toPresent()?.();
            expect(opens()).toMatchObject(inEnglish);

            const next = { url: CHANNEL, at: 0, length: 0, language: 'fr' };
            phone.start(next, () => undefined);
            expect(opens()).toMatchObject([
                ['engine', 'open', { language: 'fr' }],
            ]);
        });

        it('opens again with the very sound and the subtitle picked in the menu; the next one without', () => {
            const sounds = [track(1, 'fr', { on: true }), track(2, 'fr')];
            const forced = track(3, 'fr', { forced: true });
            const captions = [forced, track(4, 'en'), track(5, 'en')];
            const watch = (url: string) =>
                phone.start(
                    { url, at: 0, length: 0, language: 'fr' },
                    (session) => menus.setSource({ kind: 'phone', session })
                );
            /** Android has read it, as it opens: what the menus then ask. */
            const read = (lines = captions) => {
                asked();
                report({ state: 'ready', sounds, captions: lines });
                return asked();
            };
            const theSound = ['engine', 'sound', { id: 2 }];
            watch(CHANNEL);
            expect(read()).toEqual([]);
            menus.setAudioTrack(2);
            menus.setSubtitleTrack(5);

            showCaptions = true;
            phone.toPresent()?.();
            expect(read()).toEqual([
                theSound,
                ['engine', 'caption', { id: 5 }],
            ]);
            // Numbered anew: the first that says the same of itself.
            phone.toPresent()?.();
            expect(read([forced, track(7, 'en')])).toEqual([
                theSound,
                ['engine', 'caption', { id: 7 }],
            ]);
            // « None » is a choice too.
            menus.setSubtitleTrack(-1);
            phone.toPresent()?.();
            expect(read()).toEqual([theSound]);

            watch('http://provider.test/live/2.ts');
            expect(read()).toEqual([['engine', 'caption', { id: 3 }]]);
        });

        describe('handed over by the page', () => {
            let films: HtmlVideoPhoneFilms;
            /** The page loads it. */
            let page: jest.Mock;
            let choose: (at?: number) => void;

            beforeEach(() => {
                page = jest.fn();
                // As the HTML5 player does (`playChannel`).
                choose = (at) => {
                    films.films.opens(at);
                    films.stop();
                    if (!films.start(CHANNEL)) page();
                };
                const player = {
                    channel: { url: CHANNEL },
                    isLive: () => true,
                    audioCodec: () => null,
                    videoNalLengthSize: () => null,
                    startTime: () => 0,
                    askPlace: () => null,
                    playbackIssue: { emit: jest.fn() },
                    playChannel: (_: unknown, at?: number) => choose(at),
                } as unknown as PhoneFilmsPlayer;
                films = new HtmlVideoPhoneFilms(
                    { ...config, phone: () => films.films },
                    player,
                    null,
                    () => undefined
                );
                choose();
                expect(page).toHaveBeenCalledTimes(1);
            });

            afterEach(() => {
                films.destroy();
                forgetPhoneFilms();
            });

            const silent = () => wait(SILENT_SOON_S * 1_000);
            const refuse = async () => fail(refused(403));

            const close = async () => report({ state: 'ended', moving: false });
            /** Lost so many times, each time opened again. */
            const losing = async (lose: () => Promise<void>, times: number) => {
                for (let i = 0; i < times; i += 1) {
                    expect(opened()).toBe(1);
                    await lose();
                    await wait(3_000);
                }
                expect(opened()).toBe(1);
                expect(page).toHaveBeenCalledTimes(1);
            };

            it.each([
                ['silent', 2, silent],
                ['refused', 4, refuse],
                ['closed', 4, close],
            ])(
                '%s %i times, it goes back to the page, mute, until it is chosen again',
                async (_how, tries, lose) => {
                    expect(films.films.playWhole('sound')).toBe(true);
                    await losing(lose, tries - 1);
                    await lose();
                    await wait(5_000);
                    expect(opened()).toBe(0);
                    expect(page).toHaveBeenCalledTimes(2);
                    expect(askPlace).toHaveBeenCalledTimes(tries);
                    // Still mute there: never round and round.
                    expect(films.films.playWhole('sound')).toBe(false);
                    await wait(600_000);
                    expect(opened()).toBe(0);
                    expect(issues).toEqual([]);

                    // The phone unlocked is no choice.
                    choose(films.films.keptAt());
                    expect(page).toHaveBeenCalledTimes(3);
                    expect(films.films.playWhole('sound')).toBe(false);

                    // The line may only have been down: Android has it again.
                    choose();
                    expect(page).toHaveBeenCalledTimes(4);
                    expect(films.films.playWhole('sound')).toBe(true);
                    expect(opened()).toBe(1);
                }
            );

            it('its place counted a few seconds more, Android has it; shown once, it stays there, however often it is cut', async () => {
                films.films.playWhole('sound');
                await losing(refuse, 3);
                await plays();
                for (let i = 0; i < 3; i += 1) {
                    fail(CUT);
                    await wait(10_000);
                    expect(opened()).toBe(1);
                }
                expect(page).toHaveBeenCalledTimes(1);
            });

            it('one the page cannot read has no way back: refused, it is tried again; silent, it is said', async () => {
                const unread = createPlaybackDiagnostic({
                    code: PlaybackDiagnosticCode.UnsupportedCodec,
                    source: PlaybackDiagnosticSource.MpegTs,
                    metadata: createPlaybackSourceMetadata({
                        url: CHANNEL,
                        player: InlinePlaybackPlayer.Html5,
                    }),
                });
                expect(films.films.makesUpFor(unread)).toBe(true);
                expect(opened()).toBe(1);
                for (let i = 0; i < 3; i += 1) {
                    await refuse();
                    await wait(5_000);
                    expect(opened()).toBe(1);
                }
                expect(issues).toEqual([]);
                await silent();
                await wait(10_000);
                expect(opened()).toBe(0);
                expect(issues).toEqual([
                    expect.objectContaining({
                        mpegTs: expect.objectContaining({
                            engineDetails: NOTHING_RECEIVED.details,
                        }),
                    }),
                ]);
                expect(page).toHaveBeenCalledTimes(1);
            });
        });

        it('left while a restart waits, it never opens again', async () => {
            tune();
            await plays();
            fail(CUT);
            phone.stop();
            // The next one plays in the page, on the same element.
            paused.mockReturnValue(false);
            await wait(600_000);
            expect(opened()).toBe(0);
            expect(issues).toEqual([]);
        });
    });
});
