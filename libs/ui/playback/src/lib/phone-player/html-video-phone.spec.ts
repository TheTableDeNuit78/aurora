import { WebVideoSourceTracks } from '../web-video-support/web-video-source-tracks';
import { HtmlVideoPhone } from './html-video-phone';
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
            expect(seen()).toBe('alone');
            smallWindow(false);
            expect(seen()).toBe('mini');

            smallWindow(true);
            phone.stop();
            expect([seen(), glass(), hole()]).toEqual([null, [], '']);
            // The next film does not start in a window that is gone.
            start();
            report({ at: 0 });
            expect(seen()).toBe('mini');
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
});
