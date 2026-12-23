import {
    createPlaybackDiagnostic,
    createPlaybackSourceMetadata,
    InlinePlaybackPlayer,
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
} from '@iptvnator/playback/util';
import {
    AUDIO_RELAY_SILENCE_SECONDS,
    HtmlVideoAudioRelay,
} from '../html-video-player/html-video-audio-relay';
import { forgetSoundlessFilms } from '../html-video-player/html-video-audio-relay-sound';
import {
    forgetNoPictureFilms,
    NO_PICTURE_GRACE_MS,
    NO_PICTURE_POLL_MS,
} from '../html-video-player/html-video-no-picture';
import { applyPictureFormat } from '../player-controls/picture-format';
import { WebVideoSourceTracks } from '../web-video-support/web-video-source-tracks';
import { WebVideoSubtitleStyle } from '../web-video-support/web-video-subtitle-style';
import { HtmlVideoPhone } from './html-video-phone';
import { forgetPhoneFilms, PHONE_FILMS_KEPT, PhoneFilms } from './phone-films';
import type { PhoneVideoReport, PhoneVideoTrack } from './phone-video.model';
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

    beforeEach(() => {
        document.documentElement.lang = 'fr';
        tell = jest.fn();
        page.AuroraPhone = { tell, player: true };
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
        phone = new HtmlVideoPhone({
            video: () => video,
            play: () => void video.play().catch(() => undefined),
        });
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
        delete page.AuroraPhone;
        document.documentElement.lang = lang;
        document.body.replaceChildren();
        globalThis.ResizeObserver = observer;
    });

    function start(): void {
        phone.start({ url: FILM, at: 0, language: 'fr' }, (session) => {
            // Before anything is asked of Android.
            expect(tell).not.toHaveBeenCalled();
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
        const hole = () => root.style.getPropertyValue('--phone-film-hole');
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
            expect(places).toHaveBeenCalledTimes(2);

            smallWindow(true);
            expect([seen(), linesOver()]).toEqual(['alone', true]);
            smallWindow(false);
            expect([seen(), linesOver()]).toEqual(['mini', false]);

            smallWindow(true);
            phone.stop();
            expect([seen(), glass(), hole()]).toEqual([null, [], '']);
            expect(document.querySelector('.phone-film-lines')).toBeNull();
            expect(asked()).toEqual([['engine', 'close', {}]]);
            // The next film does not start in a window that is gone.
            start();
            report({ at: 0 });
            expect(seen()).toBe('mini');
            // One that starts in it is alone before its first picture.
            phone.stop();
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
});

describe('PhoneFilms: which films Android’s player takes (4.19)', () => {
    /** Where the view above wants the film. */
    const WANTED = 42;
    let video: HTMLVideoElement;
    /** What the element says of itself. */
    let element: Record<string, unknown>;
    let film: string | null;
    let audioCodec: string | null;
    let videoNalLengthSize: number | null;
    let there: boolean;
    /** Who has the film now. */
    let by: 'page' | 'phone' | null;
    let refused: boolean;
    let askPlace: jest.Mock;
    let play: jest.Mock;
    let say: jest.Mock;
    let films: PhoneFilms;

    beforeEach(() => {
        video = document.createElement('video');
        element = { readyState: 0, currentTime: 0 };
        for (const name of [
            'readyState',
            'currentTime',
            'audioTracks',
            'videoWidth',
            'webkitAudioDecodedByteCount',
            'webkitVideoDecodedByteCount',
        ]) {
            Object.defineProperty(video, name, { get: () => element[name] });
        }
        film = FILM;
        audioCodec = null;
        videoNalLengthSize = null;
        there = true;
        by = null;
        refused = false;
        askPlace = jest.fn().mockResolvedValue('free');
        say = jest.fn();
        // As the player does, at each start of a film.
        play = jest.fn((at?: number) => {
            films.opens(at);
            by = films.takes() ? 'phone' : 'page';
            refused = false;
            element = { readyState: 0, currentTime: 0 };
        });
        films = new PhoneFilms({
            phone: {
                isThere: () => there,
                plays: () => by === 'phone',
                refused: () => refused,
            },
            video: () => video,
            film: () => film,
            audioCodec: () => audioCodec,
            videoNalLengthSize: () => videoNalLengthSize,
            startTime: () => WANTED,
            askPlace: () => askPlace,
            play,
            say,
        });
    });

    afterEach(() => {
        jest.useRealTimers();
        forgetPhoneFilms();
        forgetSoundlessFilms();
        forgetNoPictureFilms();
    });

    const failure = (code: PlaybackDiagnosticCode) =>
        createPlaybackDiagnostic({
            code,
            source: PlaybackDiagnosticSource.Native,
            metadata: createPlaybackSourceMetadata({
                url: FILM,
                player: InlinePlaybackPlayer.Html5,
            }),
        });
    const UNREADABLE = failure(PlaybackDiagnosticCode.UnsupportedContainer);

    /** The account answers in its own time. */
    const answered = () => new Promise((resolve) => setTimeout(resolve));

    it('takes the ones announced with a sound or a picture the page cannot read, and nothing else', () => {
        expect(films.takes()).toBe(false);
        audioCodec = 'aac';
        expect(films.takes()).toBe(false);
        audioCodec = 'dts';
        expect(films.takes()).toBe(true);

        // A channel; then a browser, or an app without a player.
        film = null;
        expect(films.takes()).toBe(false);
        film = FILM;
        there = false;
        expect(films.takes()).toBe(false);
        there = true;
        jest.spyOn(video, 'canPlayType').mockReturnValue('probably');
        expect(films.takes()).toBe(false);

        // Dragon Ball Z.
        videoNalLengthSize = 3;
        expect(films.takes()).toBe(true);
    });

    it('one the page cannot read opens again with Android where it was, its place asked for first', async () => {
        play();
        expect([by, films.startTime()]).toEqual(['page', WANTED]);
        element = { readyState: 4, currentTime: 62 };
        const broken = failure(PlaybackDiagnosticCode.MediaDecodeError);
        expect(films.makesUpFor(broken)).toBe(true);
        expect(askPlace).toHaveBeenCalledTimes(1);
        expect(play).toHaveBeenCalledTimes(1);
        await answered();
        expect(play).toHaveBeenLastCalledWith(62);
        expect([by, films.startTime()]).toEqual(['phone', 62]);
        expect(say).not.toHaveBeenCalled();

        // Opened again from its page: where the page says, by Android at once.
        play();
        expect([by, films.startTime()]).toEqual(['phone', WANTED]);

        // Android cannot either: it is said, and tried no more.
        refused = true;
        expect(films.makesUpFor(UNREADABLE)).toBe(false);
        expect(play).toHaveBeenCalledTimes(3);
        expect(films.takes()).toBe(false);
    });

    it.each(['full', 'unreachable'])(
        'its place not free (%s): nothing opens, and its failure is said',
        async (place) => {
            askPlace.mockResolvedValue(place);
            play();
            expect(films.makesUpFor(UNREADABLE)).toBe(true);
            await answered();
            expect(play).toHaveBeenCalledTimes(1);
            expect(say.mock.calls).toEqual([[UNREADABLE]]);
            expect(films.takes()).toBe(false);
        }
    );

    it('something else opened before the account answered: that film is forgotten', async () => {
        play();
        films.makesUpFor(UNREADABLE);
        film = 'http://provider.test/movie/other.mkv';
        play();
        await answered();
        expect(play).toHaveBeenCalledTimes(2);
        expect(say).not.toHaveBeenCalled();
    });

    it('a cut is no reason to change players', () => {
        const cut = failure(PlaybackDiagnosticCode.NetworkError);
        play();
        expect(films.makesUpFor(cut)).toBe(false);
        audioCodec = 'dts';
        play();
        expect(by).toBe('phone');
        expect(films.makesUpFor(cut)).toBe(false);
        expect(askPlace).not.toHaveBeenCalled();
        expect(play).toHaveBeenCalledTimes(2);
    });

    it('one Android cannot open goes back to the page, once', () => {
        audioCodec = 'dts';
        play();
        refused = true;
        expect(films.makesUpFor(UNREADABLE)).toBe(true);
        expect(play).toHaveBeenLastCalledWith(WANTED);
        expect(by).toBe('page');

        // Mute there, as before; and unreadable there too, it is said.
        expect(films.playWhole('sound')).toBe(false);
        expect(films.makesUpFor(UNREADABLE)).toBe(false);
        play();
        expect(by).toBe('page');
    });

    it('remembers so many films, the oldest forgotten', async () => {
        const url = (i: number) => `http://provider.test/movie/${i}.mkv`;
        for (let i = 0; i <= PHONE_FILMS_KEPT; i += 1) {
            film = url(i);
            play();
            films.makesUpFor(UNREADABLE);
            await answered();
        }
        film = url(0);
        expect(films.takes()).toBe(false);
        film = url(1);
        expect(films.takes()).toBe(true);
    });

    describe('one the page plays without its sound, or its picture', () => {
        let relay: HtmlVideoAudioRelay;

        beforeEach(() => {
            relay = new HtmlVideoAudioRelay({
                video,
                getStartTime: () => films.startTime(),
                onChange: () => undefined,
                play: () => undefined,
                // The phone app has no PC behind it.
                bridge: () => null,
                playElsewhere: (missing) => films.playWhole(missing),
            });
            relay.attach();
            play();
            relay.watch({ url: FILM });
        });

        afterEach(() => relay.destroy());

        const readAt = (currentTime: number, more = {}) => {
            element = { readyState: 4, currentTime, ...more };
            video.dispatchEvent(new Event('loadedmetadata'));
        };
        const goesOnTo = (currentTime: number) => {
            element['currentTime'] = currentTime;
            video.dispatchEvent(new Event('timeupdate'));
        };

        it('goes to Android as soon as it is read without a sound, and only where Android has a player', () => {
            there = false;
            readAt(WANTED, { audioTracks: { length: 0 } });
            expect(play).toHaveBeenCalledTimes(1);
            there = true;
            expect(films.takes()).toBe(false);

            readAt(WANTED, { audioTracks: { length: 0 } });
            expect(play).toHaveBeenLastCalledWith(WANTED);
            expect(by).toBe('phone');
            // Its next start too.
            play();
            expect(by).toBe('phone');
        });

        it('goes there after a few silent seconds, where the element lists no sound', () => {
            readAt(WANTED, {
                webkitAudioDecodedByteCount: 0,
                webkitVideoDecodedByteCount: 9000,
            });
            const heardBy = WANTED + AUDIO_RELAY_SILENCE_SECONDS;
            goesOnTo(heardBy - 1);
            expect(play).toHaveBeenCalledTimes(1);
            goesOnTo(heardBy);
            expect(play).toHaveBeenLastCalledWith(heardBy);
            expect(by).toBe('phone');
        });

        it('goes there when its picture never comes', () => {
            jest.useFakeTimers();
            video.getVideoPlaybackQuality = () => ({
                creationTime: 0,
                corruptedVideoFrames: 0,
                droppedVideoFrames: 0,
                totalVideoFrames: 0,
            });
            let bytes = 0;
            element = {
                readyState: 1,
                currentTime: WANTED,
                audioTracks: { length: 1 },
                videoWidth: 640,
                get webkitVideoDecodedByteCount() {
                    return (bytes += 1);
                },
            };
            video.dispatchEvent(new Event('loadedmetadata'));
            jest.advanceTimersByTime(NO_PICTURE_GRACE_MS);
            expect(play).toHaveBeenCalledTimes(1);
            jest.advanceTimersByTime(2 * NO_PICTURE_POLL_MS);
            expect(play).toHaveBeenLastCalledWith(WANTED);
            expect(by).toBe('phone');
        });
    });
});
