import { MINI_FLOAT_FRAME_NAME } from '@iptvnator/shared/interfaces';
import {
    addPictureCue,
    markPictureSubtitleTrack,
} from '../web-video-support/web-video-subtitle-pictures';
import {
    MINI_FLOAT_FEATURES,
    MINI_FLOAT_REDRAW_MS,
    MiniFloat,
    MiniFloatActions,
    MiniFloatView,
} from './inline-player-mini-float';
import {
    MiniFloatTexts,
    miniFloatContain,
    miniFloatFontFaces,
} from './inline-player-mini-float-page';

/** The little window: its own document, its frames run by hand. */
function fakeChild() {
    const doc = document.implementation.createHTMLDocument('');
    const frames: FrameRequestCallback[] = [];
    const listeners = new Map<string, Set<() => void>>();
    const child = {
        document: doc,
        closed: false,
        innerWidth: 400,
        innerHeight: 316,
        devicePixelRatio: 1,
        requestAnimationFrame: jest.fn((callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        }),
        close: jest.fn(() => {
            child.closed = true;
        }),
        addEventListener: (type: string, listener: () => void) => {
            const set = listeners.get(type) ?? new Set();
            set.add(listener);
            listeners.set(type, set);
        },
        removeEventListener: (type: string, listener: () => void) => {
            listeners.get(type)?.delete(listener);
        },
        fire(type: string) {
            for (const listener of Array.from(listeners.get(type) ?? [])) {
                listener();
            }
        },
        /** The next frame of the little window. */
        frame() {
            frames.shift()?.(0);
        },
        get waiting() {
            return frames.length;
        },
        part(testId: string): HTMLElement {
            const found = doc.querySelector<HTMLElement>(
                `[data-testid="${testId}"]`
            );
            if (!found) {
                throw new Error(`no ${testId}`);
            }
            return found;
        },
    };
    return child;
}

const TEXTS: MiniFloatTexts = {
    live: 'Direct',
    play: 'Lecture',
    pause: 'Pause',
    mute: 'Muet',
    unmute: 'Activer le son',
    onTop: 'Toujours au-dessus',
    openApp: 'Ouvrir Aurora',
    close: 'Fermer le lecteur',
    back: 'Reculer de 10 secondes',
    forward: 'Avancer de 10 secondes',
    nextEpisode: 'Épisode suivant',
    nextChannel: 'Chaîne suivante',
    subtitles: 'Sous-titres',
};

describe('MiniFloat (4b-1 b, mini.html frame 2)', () => {
    let child: ReturnType<typeof fakeChild>;
    let view: MiniFloatView;
    let video: {
        paused: boolean;
        muted: boolean;
        currentTime: number;
        readyState: number;
        videoWidth: number;
        videoHeight: number;
        textTracks?: { mode: string; cues: object[] }[];
    };
    let tellPointer: ((over: boolean) => void) | null;
    const stopPointer = jest.fn();
    let actions: jest.Mocked<MiniFloatActions>;
    let context: { clearRect: jest.Mock; drawImage: jest.Mock };
    let opener: { open: jest.Mock; document: Document };
    const getContext = HTMLCanvasElement.prototype.getContext;

    beforeEach(() => {
        child = fakeChild();
        view = {
            title: 'Championnat — Nord / Ouest',
            line: 'FR · Arène Sport 1',
            live: false,
            showProgress: true,
            progress: 0.47,
            time: '58:12 / 2:05:00',
            canSeek: true,
            next: 'episode',
            subtitles: false,
        };
        tellPointer = null;
        stopPointer.mockClear();
        video = {
            paused: false,
            muted: false,
            currentTime: 10,
            readyState: 4,
            videoWidth: 1920,
            videoHeight: 1080,
        };
        actions = {
            togglePlay: jest.fn(),
            close: jest.fn(),
            openApp: jest.fn(),
            pin: jest.fn(async (onTop: boolean) => onTop),
            seekBy: jest.fn(),
            next: jest.fn(),
            toggleSubtitles: jest.fn(),
        };
        context = { clearRect: jest.fn(), drawImage: jest.fn() };
        HTMLCanvasElement.prototype.getContext = jest.fn(
            () => context
        ) as unknown as typeof getContext;
        opener = { open: jest.fn(() => child), document };
    });

    afterEach(() => {
        HTMLCanvasElement.prototype.getContext = getContext;
        document.head
            .querySelectorAll('style[data-mini-float-spec]')
            .forEach((style) => style.remove());
    });

    const start = (progressColor = '', fontFamily = '') =>
        MiniFloat.open({
            opener: opener as unknown as Window,
            video: () => video as unknown as HTMLVideoElement,
            read: () => view,
            texts: TEXTS,
            actions,
            progressColor,
            fontFamily,
            onPointer: (tell) => {
                tellPointer = tell;
                return stopPointer;
            },
        });

    it('opens about:blank under its name and size, and nothing when refused', () => {
        expect(start()).not.toBeNull();
        expect(opener.open).toHaveBeenCalledWith(
            'about:blank',
            MINI_FLOAT_FRAME_NAME,
            MINI_FLOAT_FEATURES
        );
        expect(MINI_FLOAT_FEATURES).toBe('popup,width=400,height=316');

        opener.open.mockReturnValue(null);
        expect(start()).toBeNull();
    });

    it('draws the mock-up: « Aurora », the pin, ✕, the words, the bar and the row', () => {
        start('#957bff', "'Familjen Grotesk', sans-serif");
        const doc = child.document;
        expect(doc.title).toBe('Aurora');
        expect(doc.querySelector('.marque')?.textContent).toBe('Aurora');
        const pin = child.part('mini-float-pin');
        expect(pin.textContent).toBe('Toujours au-dessus');
        expect(pin.getAttribute('aria-pressed')).toBe('true');
        expect(child.part('mini-float-close').getAttribute('aria-label')).toBe(
            'Fermer le lecteur'
        );
        expect(child.part('mini-float-title').textContent).toBe(
            'Championnat — Nord / Ouest'
        );
        expect(child.part('mini-float-line').textContent).toBe(
            'FR · Arène Sport 1'
        );
        expect(child.part('mini-float-live').hidden).toBe(true);
        expect(child.part('mini-float-progress').style.transform).toBe(
            'scaleX(0.47)'
        );
        expect(child.part('mini-float-time').textContent).toBe(
            '58:12 / 2:05:00'
        );
        const row = Array.from(
            doc.querySelectorAll<HTMLElement>('.rangee button')
        ).map((button) => button.dataset['testid']);
        expect(row).toEqual([
            'mini-float-toggle',
            'mini-float-sound',
            'mini-float-open-app',
        ]);
        expect(child.part('mini-float-open-app').textContent).toBe(
            'Ouvrir Aurora'
        );
        expect(doc.body.style.getPropertyValue('--pc-progress')).toBe(
            '#957bff'
        );
        expect(doc.body.style.fontFamily).toContain('Familjen Grotesk');
        const style = doc.head.querySelector('style')?.textContent ?? '';
        expect(style).toContain('height:38px');
        expect(style).toContain('height:56px');
        // Idea 2: the picture takes the rest, whatever the window's size.
        expect(style).toMatch(/\.image\{[^}]*flex:1;/);
        expect(style).not.toContain('height:220px');
    });

    it('shows the « Direct » pill, and neither bar, time nor line when there are none', () => {
        view = { ...view, live: true, showProgress: false, line: null };
        start();
        expect(child.part('mini-float-live').hidden).toBe(false);
        expect(child.part('mini-float-live').textContent).toBe('Direct');
        expect(child.part('mini-float-progress').parentElement?.hidden).toBe(
            true
        );
        expect(child.part('mini-float-time').textContent).toBe('');
        expect(child.part('mini-float-line').hidden).toBe(true);
    });

    it('pulls what it shows at each of its frames', () => {
        start();
        view = { ...view, title: 'Un autre titre', time: '58:13 / 2:05:00' };
        expect(child.part('mini-float-title').textContent).toBe(
            'Championnat — Nord / Ouest'
        );
        child.frame();
        expect(child.part('mini-float-title').textContent).toBe(
            'Un autre titre'
        );
        expect(child.part('mini-float-time').textContent).toBe(
            '58:13 / 2:05:00'
        );
        expect(child.waiting).toBe(1);
    });

    it('copies the picture whole, once per new image, at the screen pixels', () => {
        start();
        const canvas = child.part('mini-float-picture') as HTMLCanvasElement;
        expect([canvas.width, canvas.height]).toEqual([398, 220]);
        const place = miniFloatContain(1920, 1080, 398, 220);
        expect(place.height).toBe(220);
        expect(place.width).toBeCloseTo(391.11, 2);
        expect(place.x).toBeCloseTo(3.44, 2);
        expect(context.drawImage).toHaveBeenCalledTimes(1);
        expect(context.drawImage).toHaveBeenLastCalledWith(
            video,
            place.x,
            place.y,
            place.width,
            place.height
        );

        child.frame();
        expect(context.drawImage).toHaveBeenCalledTimes(1);
        video.currentTime = 10.04;
        child.frame();
        expect(context.drawImage).toHaveBeenCalledTimes(2);

        child.devicePixelRatio = 2;
        child.frame();
        expect([canvas.width, canvas.height]).toEqual([796, 440]);
        expect(context.drawImage).toHaveBeenCalledTimes(3);

        // Idea 2 — the window pulled bigger: the picture alone grows.
        child.devicePixelRatio = 1;
        child.innerWidth = 640;
        child.innerHeight = 449;
        child.frame();
        expect([canvas.width, canvas.height]).toEqual([638, 353]);
        expect(context.drawImage).toHaveBeenCalledTimes(4);
    });

    it('draws a paused film again every 2 s: Chromium drops the picture of one left undrawn for 5 s', () => {
        let now = 1_000;
        const clock = jest.spyOn(performance, 'now').mockImplementation(() => {
            return now;
        });
        try {
            video.paused = true;
            start();
            expect(context.drawImage).toHaveBeenCalledTimes(1);

            now += MINI_FLOAT_REDRAW_MS - 1;
            child.frame();
            expect(context.drawImage).toHaveBeenCalledTimes(1);
            now += 1;
            child.frame();
            expect(context.drawImage).toHaveBeenCalledTimes(2);
            child.frame();
            expect(context.drawImage).toHaveBeenCalledTimes(2);
            now += MINI_FLOAT_REDRAW_MS;
            child.frame();
            expect(context.drawImage).toHaveBeenCalledTimes(3);
            // Well under Chromium's 5 s, a late frame included.
            expect(MINI_FLOAT_REDRAW_MS).toBeLessThanOrEqual(2_500);
        } finally {
            clock.mockRestore();
        }
    });

    it('draws nothing before the video has a picture', () => {
        video.readyState = 1;
        start();
        child.frame();
        expect(context.drawImage).not.toHaveBeenCalled();
    });

    // Idea 2 (« Dessus : reculer et avancer de 10 secondes, la chaîne ou
    // l'épisode d'après, et les sous-titres »).
    it('draws four more buttons on its picture, each only while it serves', () => {
        start();
        const extras = Array.from(
            child.document.querySelectorAll<HTMLElement>('.image button')
        );
        const shown = () =>
            extras
                .filter((button) => !button.hidden)
                .map((button) => button.getAttribute('aria-label'));
        expect(shown()).toEqual([
            'Reculer de 10 secondes',
            'Avancer de 10 secondes',
            'Épisode suivant',
            'Sous-titres',
        ]);
        extras.forEach((button) => button.click());
        expect(actions.seekBy.mock.calls).toEqual([[-10], [10]]);
        expect(actions.next).toHaveBeenCalledTimes(1);
        expect(actions.toggleSubtitles).toHaveBeenCalledTimes(1);

        const subtitles = child.part('mini-float-subtitles');
        expect(subtitles.getAttribute('aria-pressed')).toBe('false');
        view = { ...view, canSeek: false, next: 'channel', subtitles: true };
        child.frame();
        expect(shown()).toEqual(['Chaîne suivante', 'Sous-titres']);
        expect(subtitles.getAttribute('aria-pressed')).toBe('true');

        view = { ...view, next: null, subtitles: null };
        child.frame();
        expect(shown()).toEqual([]);
    });

    it('shows them while the mouse is over the window, told from outside, until it is gone', () => {
        const float = start();
        const root = child.document.documentElement;
        const style =
            child.document.head.querySelector('style')?.textContent ?? '';
        expect(style).toMatch(/\.gestes\{[^}]*opacity:0/);
        expect(style).toMatch(/\.souris \.gestes,[^}]*\{opacity:1\}/);
        expect(root.classList).not.toContain('souris');
        tellPointer?.(true);
        expect(root.classList).toContain('souris');
        tellPointer?.(false);
        expect(root.classList).not.toContain('souris');

        expect(stopPointer).not.toHaveBeenCalled();
        float?.close();
        child.fire('pagehide');
        expect(stopPointer).toHaveBeenCalledTimes(1);
    });

    it('writes the subtitles shown over the picture, at the film’s own time and in the style chosen', () => {
        localStorage.setItem(
            'subtitleStyle',
            JSON.stringify({ sizePercent: 150, color: '#ffe94f' })
        );
        let now = 1_000;
        const clock = jest
            .spyOn(performance, 'now')
            .mockImplementation(() => now);
        const at = (seconds: number) => {
            video.currentTime = seconds;
            now += 100;
            child.frame();
        };
        const said = document.createElement('i');
        said.textContent = 'Où es-tu ?';
        const cue = (startTime: number, endTime: number, text: string) => ({
            startTime,
            endTime,
            text,
        });
        video.textTracks = [
            { mode: 'hidden', cues: [cue(0, 99, 'Where are you?')] },
            {
                mode: 'showing',
                cues: [
                    cue(8, 11, '— Bonjour.'),
                    {
                        ...cue(9, 12, '<i>Où es-tu ?</i>'),
                        getCueAsHTML: () => {
                            const lines = document.createDocumentFragment();
                            lines.append(said.cloneNode(true));
                            return lines;
                        },
                    },
                    cue(20, 22, 'Plus tard.'),
                ],
            },
        ];
        try {
            start();
            const lines = child.part('mini-float-lines');
            const read = () =>
                Array.from(lines.children).map((line) => line.innerHTML);
            expect(read()).toEqual(['— Bonjour.', '<i>Où es-tu ?</i>']);
            expect(lines.style.getPropertyValue('--taille')).toBe('1.5');
            expect(lines.style.getPropertyValue('--couleur')).toBe('#ffe94f');

            const first = lines.firstChild;
            at(10.5);
            // The same lines: the page is not touched.
            expect(lines.firstChild).toBe(first);
            at(11);
            expect(read()).toEqual(['<i>Où es-tu ?</i>']);
            at(21);
            expect(read()).toEqual(['Plus tard.']);
            // Turned off in Aurora: gone here too.
            video.textTracks[1].mode = 'disabled';
            at(21.2);
            expect(read()).toEqual([]);

            // Idea 17: the subtitles that are pictures, the last one alone.
            const cues: VTTCue[] = [];
            const pictures = {
                mode: 'showing',
                cues,
                addCue: (added: VTTCue) => cues.push(added),
            } as unknown as TextTrack;
            markPictureSubtitleTrack(pictures);
            [1, 2].forEach((id) =>
                addPictureCue(
                    pictures,
                    jest.fn(cue) as never,
                    {
                        track: 0,
                        startSeconds: 29 + id,
                        endSeconds: 60,
                        text: '',
                        picture: {
                            id,
                            planeWidth: 1920,
                            planeHeight: 1080,
                            x: 480,
                            y: 900,
                            width: 960,
                            height: 108,
                        },
                    },
                    0,
                    'http://127.0.0.1:4100/film'
                )
            );
            video.textTracks = [pictures as never];
            at(32);
            const [shown, ...others] = Array.from(
                lines.children
            ) as HTMLImageElement[];
            expect(others).toEqual([]);
            const alt = shown.getAttribute('alt');
            expect([shown.tagName, shown.src, alt]).toEqual([
                'IMG',
                'http://127.0.0.1:4100/film/subtitle/2.png',
                '',
            ]);
            // Half of a film 16:9, a tenth of its height.
            const share = (name: string) =>
                Number(shown.style.getPropertyValue(name));
            expect(share('--film')).toBeCloseTo(16 / 9);
            expect(share('--part')).toBeCloseTo(8 / 9);
            expect(share('--forme')).toBeCloseTo(80 / 9);
        } finally {
            clock.mockRestore();
            localStorage.removeItem('subtitleStyle');
        }
    });

    it('reads pause and sound straight from the video, and its buttons act', () => {
        video.paused = true;
        start();
        const toggle = child.part('mini-float-toggle');
        const sound = child.part('mini-float-sound');
        expect(toggle.getAttribute('aria-label')).toBe('Lecture');
        expect(toggle.innerHTML).toContain('M8 5v14l11-7z');
        expect(sound.getAttribute('aria-label')).toBe('Muet');
        expect(sound.getAttribute('aria-pressed')).toBe('false');

        toggle.click();
        expect(actions.togglePlay).toHaveBeenCalledTimes(1);
        video.paused = false;
        child.frame();
        expect(toggle.getAttribute('aria-label')).toBe('Pause');

        sound.click();
        expect(video.muted).toBe(true);
        child.frame();
        expect(sound.getAttribute('aria-label')).toBe('Activer le son');
        expect(sound.getAttribute('aria-pressed')).toBe('true');
        expect(sound.innerHTML).toContain('M16 9.5l5 5');

        child.part('mini-float-open-app').click();
        expect(actions.openApp).toHaveBeenCalledTimes(1);
        child.part('mini-float-close').click();
        expect(actions.close).toHaveBeenCalledTimes(1);
    });

    it('lets its pin go and puts it back, as the window answers', async () => {
        start();
        const pin = child.part('mini-float-pin');
        const settle = () => new Promise((done) => setTimeout(done, 0));
        pin.click();
        // A second click while the window answers: one request only.
        pin.click();
        expect(actions.pin).toHaveBeenCalledTimes(1);
        expect(actions.pin).toHaveBeenLastCalledWith(false);
        await settle();
        expect(pin.getAttribute('aria-pressed')).toBe('false');

        pin.click();
        expect(actions.pin).toHaveBeenLastCalledWith(true);
        await settle();
        expect(pin.getAttribute('aria-pressed')).toBe('true');
    });

    it('closes itself without stopping the player, and draws no more', () => {
        const float = start();
        float?.close();
        expect(child.close).toHaveBeenCalledTimes(1);
        expect(float?.closed).toBe(true);
        child.fire('pagehide');
        child.frame();
        expect(actions.close).not.toHaveBeenCalled();
        expect(child.waiting).toBe(0);
    });

    it('closed by Windows (Alt+F4): as its ✕, the player stops', () => {
        const float = start();
        child.fire('pagehide');
        expect(actions.close).toHaveBeenCalledTimes(1);
        expect(float?.closed).toBe(true);
        child.fire('pagehide');
        child.frame();
        expect(actions.close).toHaveBeenCalledTimes(1);
    });

    it('takes Aurora’s fonts with their addresses made whole', () => {
        const style = document.createElement('style');
        style.setAttribute('data-mini-float-spec', '');
        style.textContent =
            "@font-face{font-family:'Familjen Grotesk';src:url(fonts/latin.woff2) format('woff2')}" +
            "@font-face{font-family:Petite;src:url('data:font/woff2;base64,AAAA')}" +
            '.autre{color:red}';
        document.head.appendChild(style);
        const faces = miniFloatFontFaces(document);
        expect(faces).toContain(
            `url("${new URL('fonts/latin.woff2', document.baseURI).href}")`
        );
        expect(faces).toContain('data:font/woff2;base64,AAAA');
        expect(faces).not.toContain('.autre');
        start();
        expect(
            child.document.head.querySelector('style')?.textContent
        ).toContain(new URL('fonts/latin.woff2', document.baseURI).href);
    });
});
