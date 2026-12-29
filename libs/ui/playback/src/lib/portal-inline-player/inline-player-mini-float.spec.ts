import { MINI_FLOAT_FRAME_NAME } from '@iptvnator/shared/interfaces';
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
    };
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
        };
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
        expect(style).toContain('width:400px;height:316px');
        expect(style).toContain('height:38px');
        expect(style).toContain('height:220px');
        expect(style).toContain('height:56px');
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

    it('undoes the page zoom: the mock-up at the pixel', () => {
        child.innerWidth = 320;
        start();
        expect(child.part('mini-float-zoom').textContent).toBe(
            'html{zoom:0.8}'
        );
        child.innerWidth = 400;
        child.frame();
        expect(child.part('mini-float-zoom').textContent).toBe('html{zoom:1}');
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
