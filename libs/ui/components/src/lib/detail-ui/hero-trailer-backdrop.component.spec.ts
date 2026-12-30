import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    buildLoopingEmbedUrl,
    canAutoplayTrailer,
    HeroTrailerBackdropComponent,
    TRAILER_BACKDROP_IDLE_MS,
} from './hero-trailer-backdrop.component';
import { TrailerDialogState } from './trailer-dialog-state';

const YOUTUBE = 'https://www.youtube-nocookie.com';
const EMBED = `${YOUTUBE}/embed/abc123def`;

describe('HeroTrailerBackdropComponent', () => {
    let fixture: ComponentFixture<HeroTrailerBackdropComponent>;
    let reducedMotion: boolean;
    const originalMatchMedia = window.matchMedia;

    beforeEach(async () => {
        jest.useFakeTimers();
        reducedMotion = false;
        window.matchMedia = jest.fn().mockImplementation(() => ({
            matches: reducedMotion,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        }));
        await create();
    });

    async function create(): Promise<void> {
        await TestBed.configureTestingModule({
            imports: [HeroTrailerBackdropComponent, TranslateModule.forRoot()],
        }).compileComponents();
        fixture = TestBed.createComponent(HeroTrailerBackdropComponent);
        fixture.componentRef.setInput('embedUrl', EMBED);
        fixture.componentRef.setInput('title', 'Black Harbor');
    }

    afterEach(() => {
        jest.useRealTimers();
        window.matchMedia = originalMatchMedia;
    });

    function host(): HTMLElement {
        return fixture.nativeElement as HTMLElement;
    }

    /** jsdom reports an unfocused document until something is focused. */
    function renderFocused(): void {
        fixture.detectChanges();
        window.dispatchEvent(new Event('focus'));
        fixture.detectChanges();
    }

    /** The idle delay, whole; answers the frame, or null. */
    function idle(): HTMLIFrameElement | null {
        jest.advanceTimersByTime(TRAILER_BACKDROP_IDLE_MS);
        fixture.detectChanges();
        return host().querySelector('iframe');
    }

    it('starts the muted loop after the idle delay and toggles the sound', () => {
        renderFocused();
        expect(host().querySelector('iframe')).toBeNull();

        jest.advanceTimersByTime(TRAILER_BACKDROP_IDLE_MS);
        fixture.detectChanges();
        const frame = host().querySelector('iframe');
        expect(frame).not.toBeNull();
        expect(frame?.getAttribute('src')).toContain('autoplay=1');
        expect(frame?.getAttribute('src')).toContain('mute=1');
        expect(frame?.getAttribute('src')).toContain('playlist=abc123def');
        expect(frame?.getAttribute('src')).toContain('loop=1');

        const postMessage = jest.fn();
        Object.defineProperty(frame, 'contentWindow', {
            value: { postMessage },
            configurable: true,
        });
        fixture.componentInstance.toggleMute();
        fixture.detectChanges();
        expect(postMessage).toHaveBeenCalledWith(
            expect.stringContaining('"unMute"'),
            '*'
        );
        expect(fixture.componentInstance.muted()).toBe(false);
    });

    it('never starts under reduced motion', () => {
        reducedMotion = true;
        renderFocused();
        jest.advanceTimersByTime(TRAILER_BACKDROP_IDLE_MS * 2);
        fixture.detectChanges();
        expect(host().querySelector('iframe')).toBeNull();
    });

    it('drops the frame and waits again, muted, when the trailer changes', () => {
        renderFocused();
        jest.advanceTimersByTime(TRAILER_BACKDROP_IDLE_MS);
        fixture.detectChanges();
        fixture.componentInstance.toggleMute();
        fixture.detectChanges();
        expect(fixture.componentInstance.muted()).toBe(false);

        fixture.componentRef.setInput(
            'embedUrl',
            'https://www.youtube-nocookie.com/embed/next456'
        );
        fixture.detectChanges();
        // No mounted frame may autoplay the next URL at once.
        expect(host().querySelector('iframe')).toBeNull();

        jest.advanceTimersByTime(TRAILER_BACKDROP_IDLE_MS);
        fixture.detectChanges();
        expect(host().querySelector('iframe')?.getAttribute('src')).toContain(
            'playlist=next456'
        );
        expect(fixture.componentInstance.muted()).toBe(true);
    });

    it('stops while the document is hidden', () => {
        renderFocused();
        jest.advanceTimersByTime(TRAILER_BACKDROP_IDLE_MS);
        fixture.detectChanges();
        expect(host().querySelector('iframe')).not.toBeNull();

        const visibility = jest
            .spyOn(document, 'visibilityState', 'get')
            .mockReturnValue('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        fixture.detectChanges();
        expect(host().querySelector('iframe')).toBeNull();
        visibility.mockRestore();
    });

    it('stops while the trailer modal is open and waits again afterwards', () => {
        renderFocused();
        jest.advanceTimersByTime(TRAILER_BACKDROP_IDLE_MS);
        fixture.detectChanges();
        expect(host().querySelector('iframe')).not.toBeNull();

        // The modal plays its own copy; an unmuted backdrop would sound
        // underneath it.
        const dialogs = TestBed.inject(TrailerDialogState);
        dialogs.opened();
        fixture.detectChanges();
        expect(host().querySelector('iframe')).toBeNull();

        dialogs.closed();
        fixture.detectChanges();
        expect(host().querySelector('iframe')).toBeNull();
        jest.advanceTimersByTime(TRAILER_BACKDROP_IDLE_MS);
        fixture.detectChanges();
        expect(host().querySelector('iframe')).not.toBeNull();
        expect(fixture.componentInstance.muted()).toBe(true);
    });

    it('stops when the window loses focus', () => {
        renderFocused();
        jest.advanceTimersByTime(TRAILER_BACKDROP_IDLE_MS);
        fixture.detectChanges();
        expect(host().querySelector('iframe')).not.toBeNull();

        window.dispatchEvent(new Event('blur'));
        fixture.detectChanges();
        expect(host().querySelector('iframe')).toBeNull();
    });

    describe('in the phone app (4.62)', () => {
        const page = globalThis as { AuroraPhone?: unknown };
        const WIFI = { state: 'internet', counted: false, abroad: false };
        const MOBILE = { ...WIFI, counted: true };
        /** Stands for YouTube's window in the frame; jsdom loads nothing. */
        const youtube = { postMessage: jest.fn() };

        beforeEach(async () => {
            page.AuroraPhone = { tell: jest.fn(), calm: false, network: WIFI };
            TestBed.resetTestingModule();
            await create();
        });

        afterEach(() => {
            fixture.destroy();
            delete page.AuroraPhone;
            jest.clearAllMocks();
        });

        /** Android's word: what changed, then the event the app sends. */
        function appSays(order: string, change: object): void {
            Object.assign(page.AuroraPhone as object, change);
            window.dispatchEvent(
                new CustomEvent('aurora:app', { detail: { order } })
            );
            fixture.detectChanges();
        }

        function youtubeSays(said: object, origin = YOUTUBE): void {
            const message = new MessageEvent('message', {
                data: JSON.stringify(said),
                origin,
            });
            Object.defineProperty(message, 'source', { value: youtube });
            window.dispatchEvent(message);
            fixture.detectChanges();
        }

        /** The trailer on, its frame's window replaced. */
        function play(): HTMLIFrameElement {
            renderFocused();
            const frame = idle() as HTMLIFrameElement;
            Object.defineProperty(frame, 'contentWindow', { value: youtube });
            return frame;
        }

        it.each([
            ['on a network paid by the gigabyte', 'network', MOBILE],
            ['abroad', 'network', { ...WIFI, abroad: true }],
            ['hot or short of battery', 'calm', true],
        ])('%s, it waits, or stops at once', (_, order, value) => {
            const before = { calm: false, network: WIFI };
            appSays(order, { [order]: value });
            renderFocused();
            expect(idle()).toBeNull();
            // Over: the trailer has its one time.
            appSays(order, before);
            expect(idle()).not.toBeNull();

            appSays(order, { [order]: value });
            expect(host().querySelector('iframe')).toBeNull();
            appSays(order, before);
            expect(idle()).toBeNull();
        });

        it.each([
            ['its state', { event: 'onStateChange', info: 0 }],
            ['its news', { event: 'infoDelivery', info: { playerState: 0 } }],
            ['a refusal', { event: 'onError', info: 150 }],
        ])('plays once, to the end YouTube says by %s', (_, end) => {
            const { searchParams } = new URL(play().src);
            expect(searchParams.has('loop')).toBe(false);
            expect(searchParams.has('playlist')).toBe(false);
            expect(searchParams.get('mute')).toBe('1');
            expect(searchParams.get('enablejsapi')).toBe('1');
            expect(searchParams.get('origin')).toBe(window.location.origin);
            jest.advanceTimersByTime(1000);
            expect(youtube.postMessage).toHaveBeenCalledWith(
                JSON.stringify({ event: 'listening' }),
                '*'
            );

            youtubeSays({ event: 'infoDelivery', info: { playerState: 1 } });
            youtubeSays({ event: 'infoDelivery', info: null });
            youtubeSays(end, 'https://example.com');
            expect(host().querySelector('iframe')).not.toBeNull();

            youtubeSays(end);
            expect(host().querySelector('iframe')).toBeNull();
            expect(fixture.componentInstance.playing()).toBe(false);
            expect(idle()).toBeNull();
        });

        it('never starts again on a return, another sheet’s does', () => {
            play();
            window.dispatchEvent(new Event('blur'));
            fixture.detectChanges();
            expect(host().querySelector('iframe')).toBeNull();
            window.dispatchEvent(new Event('focus'));
            fixture.detectChanges();
            expect(idle()).toBeNull();

            fixture.componentRef.setInput(
                'embedUrl',
                `${YOUTUBE}/embed/next456`
            );
            fixture.detectChanges();
            expect(idle()?.src).toContain('/embed/next456');
        });
    });
});

describe('trailer backdrop helpers', () => {
    it('builds a looping, muted, controls-free embed with the JS API', () => {
        const url = new URL(buildLoopingEmbedUrl(EMBED));
        expect(url.searchParams.get('loop')).toBe('1');
        expect(url.searchParams.get('controls')).toBe('0');
        expect(url.searchParams.get('enablejsapi')).toBe('1');
        expect(url.searchParams.get('playlist')).toBe('abc123def');
    });

    it('respects a metered connection', () => {
        const original = Object.getOwnPropertyDescriptor(
            navigator,
            'connection'
        );
        Object.defineProperty(navigator, 'connection', {
            value: { saveData: true },
            configurable: true,
        });
        expect(canAutoplayTrailer()).toBe(false);
        if (original) {
            Object.defineProperty(navigator, 'connection', original);
        } else {
            delete (navigator as { connection?: unknown }).connection;
        }
    });
});
