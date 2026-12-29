import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TrailerDialogComponent } from './trailer-dialog.component';
import {
    TRAILER_AHEAD_KEPT_MS,
    TrailerFrameAhead,
} from './trailer-frame-ahead';

const YOUTUBE = 'https://www.youtube-nocookie.com';
const TRAILER = `${YOUTUBE}/embed/abc123def`;

describe('TrailerDialogComponent', () => {
    const page = globalThis as { AuroraPhone?: unknown };
    const tell = jest.fn();
    const close = jest.fn();
    /** Stands for YouTube's window in the frame; jsdom loads nothing. */
    const youtube = { postMessage: jest.fn() };
    let fixture: ComponentFixture<TrailerDialogComponent>;

    beforeEach(() => {
        jest.useFakeTimers();
        TestBed.configureTestingModule({
            imports: [TrailerDialogComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        embedUrl: TRAILER,
                        title: 'Black Harbor',
                    },
                },
                { provide: MatDialogRef, useValue: { close } },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', {
            PORTALS: { DETAIL: { TRAILER_OF: '{{title}} · Bande-annonce' } },
        });
        translate.use('fr');
    });

    afterEach(() => {
        fixture?.destroy();
        delete page.AuroraPhone;
        jest.useRealTimers();
        jest.clearAllMocks();
    });

    /** Opens the modal; returns the address its frame asks for. */
    function open(): URL {
        fixture = TestBed.createComponent(TrailerDialogComponent);
        fixture.detectChanges();
        const frame = (fixture.nativeElement as HTMLElement).querySelector(
            'iframe'
        ) as HTMLIFrameElement;
        Object.defineProperty(frame, 'contentWindow', { value: youtube });
        return new URL(frame.src);
    }

    function hear(data: unknown, origin = YOUTUBE, source: unknown = youtube) {
        const message = new MessageEvent('message', {
            data: typeof data === 'string' ? data : JSON.stringify(data),
            origin,
        });
        Object.defineProperty(message, 'source', { value: source });
        window.dispatchEvent(message);
    }

    it('plays the plain embed in a browser, and leaves YouTube alone', () => {
        expect(open().search).toBe('?autoplay=1');
        jest.advanceTimersByTime(5000);
        hear({ event: 'onError', info: 150 });
        expect(youtube.postMessage).not.toHaveBeenCalled();
        expect(close).not.toHaveBeenCalled();
    });

    it('asks the frame until it answers, in the phone app', () => {
        page.AuroraPhone = { tell };
        const { searchParams } = open();
        expect(searchParams.get('autoplay')).toBe('1');
        expect(searchParams.get('enablejsapi')).toBe('1');
        expect(searchParams.get('origin')).toBe(window.location.origin);

        jest.advanceTimersByTime(600);
        expect(youtube.postMessage.mock.calls).toEqual([
            ['{"event":"listening"}', '*'],
            ['{"event":"listening"}', '*'],
        ]);
        hear({ event: 'initialDelivery', info: {} });
        jest.advanceTimersByTime(5000);
        expect(youtube.postMessage).toHaveBeenCalledTimes(2);
    });

    it('hands a refused trailer to the app, once, with where to find others', () => {
        page.AuroraPhone = { tell };
        open();
        hear({ event: 'onReady', info: null });
        // A playback error: YouTube says it in its frame, and may try again.
        hear({ event: 'onError', info: 5 });
        hear({ event: 'infoDelivery', info: 150 });
        hear('not JSON');
        hear('null');
        hear({ event: 'onError', info: 150 }, 'https://example.com');
        hear({ event: 'onError', info: 150 }, YOUTUBE, window);
        expect(close).not.toHaveBeenCalled();
        expect(tell).not.toHaveBeenCalled();

        hear({ event: 'onError', info: 150 });
        hear({ event: 'onError', info: 150 });
        expect(close).toHaveBeenCalledTimes(1);
        expect(tell.mock.calls).toEqual([
            [
                'openTrailer',
                'https://www.youtube.com/watch?v=abc123def',
                'https://www.youtube.com/results?search_query=Black%20Harbor%20%C2%B7%20Bande-annonce',
            ],
        ]);
    });

    it('does not leave a removed trailer in the frame either', () => {
        page.AuroraPhone = { tell };
        open();
        hear({ event: 'onError', info: 100 });
        expect(close).toHaveBeenCalledTimes(1);
        expect(tell).toHaveBeenCalledTimes(1);
    });

    it('hears nothing more once closed', () => {
        page.AuroraPhone = { tell };
        open();
        fixture.destroy();
        jest.advanceTimersByTime(5000);
        hear({ event: 'onError', info: 153 });
        expect(youtube.postMessage).not.toHaveBeenCalled();
        expect(tell).not.toHaveBeenCalled();
    });

    /** 5-BANDE-ANNONCE-DES-LE-SURVOL-F3 (24 Dec 2026). */
    describe('with a player made ready while the pointer rested on the button', () => {
        const prototype = HTMLElement.prototype as unknown as {
            moveBefore?: (node: Node, child: Node | null) => void;
        };
        const orders = () =>
            youtube.postMessage.mock.calls
                .map(([order]) => JSON.parse(order))
                .filter(({ func }) => func === 'playVideo').length;
        const frames = () => [...document.querySelectorAll('iframe')];

        beforeEach(() => {
            // jsdom has no moveBefore.
            prototype.moveBefore = function (this: Node, node, child) {
                this.insertBefore(node, child);
            };
        });

        afterEach(() => {
            jest.advanceTimersByTime(TRAILER_AHEAD_KEPT_MS);
            delete prototype.moveBefore;
        });

        function prepared(embedUrl = TRAILER): HTMLIFrameElement {
            TestBed.inject(TrailerFrameAhead).prepare(embedUrl, 'Black Harbor');
            const [frame] = frames();
            Object.defineProperty(frame, 'contentWindow', { value: youtube });
            return frame;
        }

        /** Closed, the modal leaves the page with its overlay. */
        function leave() {
            fixture.destroy();
            fixture.nativeElement.remove();
        }

        it('loads the player without playing it, and the modal takes that one', () => {
            const frame = prepared();
            const { searchParams } = new URL(frame.src);
            expect(searchParams.get('enablejsapi')).toBe('1');
            expect(searchParams.has('autoplay')).toBe(false);
            expect(frame.parentElement?.inert).toBe(true);
            expect(frame.parentElement?.style.opacity).toBe('0');
            expect(orders()).toBe(0);

            open();
            // The same frame, and no other: YouTube is asked once.
            expect(frames()).toEqual([frame]);
            expect(fixture.nativeElement.querySelector('.trailer__frame')).toBe(
                frame.parentElement
            );
            expect(orders()).toBe(1);
            leave();
        });

        it('asks it to play until it says it does, or he clicks in it', () => {
            const frame = prepared();
            open();
            jest.advanceTimersByTime(300);
            hear({ event: 'infoDelivery', info: { playerState: -1 } });
            hear({ event: 'onStateChange', info: 1 }, 'https://example.com');
            jest.advanceTimersByTime(100);
            expect(orders()).toBe(5);
            hear({ event: 'infoDelivery', info: { playerState: 3 } });
            // Paused at once by him: it stays so.
            hear({ event: 'onStateChange', info: 2 });
            jest.advanceTimersByTime(5000);
            expect(orders()).toBe(5);
            leave();
            expect(frame.isConnected).toBe(false);

            const other = prepared();
            open();
            window.dispatchEvent(new Event('blur'));
            jest.advanceTimersByTime(100);
            expect(orders()).toBe(7);
            other.focus();
            window.dispatchEvent(new Event('blur'));
            jest.advanceTimersByTime(5000);
            expect(orders()).toBe(7);
            leave();
        });

        it('stops asking once the modal is closed', () => {
            prepared();
            open();
            leave();
            jest.advanceTimersByTime(5000);
            expect(orders()).toBe(1);
        });

        it('lets a trailer he does not open go, and keeps one at a time', () => {
            const frame = prepared();
            jest.advanceTimersByTime(TRAILER_AHEAD_KEPT_MS - 1);
            // Back on the same button: the same frame, for as long again.
            TestBed.inject(TrailerFrameAhead).prepare(TRAILER, 'Black Harbor');
            jest.advanceTimersByTime(TRAILER_AHEAD_KEPT_MS - 1);
            expect(frames()).toEqual([frame]);

            TestBed.inject(TrailerFrameAhead).prepare(
                `${YOUTUBE}/embed/other`,
                ''
            );
            expect(frames()).toHaveLength(1);
            expect(frame.isConnected).toBe(false);

            // Another trailer opened: its own frame, playing by itself.
            open();
            expect(frames().map(({ src }) => src)).toEqual([
                `${TRAILER}?autoplay=1`,
            ]);
            leave();

            prepared();
            jest.advanceTimersByTime(TRAILER_AHEAD_KEPT_MS);
            expect(frames()).toEqual([]);
        });

        it('makes nothing ready in the phone app, nor where moving loads again', () => {
            const ahead = TestBed.inject(TrailerFrameAhead);
            page.AuroraPhone = { tell: jest.fn() };
            ahead.prepare(TRAILER, '');
            expect(frames()).toEqual([]);
            delete page.AuroraPhone;
            delete prototype.moveBefore;
            ahead.prepare(TRAILER, '');
            expect(frames()).toEqual([]);
            prototype.moveBefore = jest.fn();
            ahead.prepare('not an address', '');
            expect(frames()).toEqual([]);
        });
    });
});
