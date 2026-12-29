import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TrailerDialogComponent } from './trailer-dialog.component';

const YOUTUBE = 'https://www.youtube-nocookie.com';

describe('TrailerDialogComponent', () => {
    const page = globalThis as { AuroraPhone?: unknown };
    const tell = jest.fn();
    const close = jest.fn();
    /** Stands for YouTube's window in the frame; jsdom loads nothing. */
    const youtube = { postMessage: jest.fn() };
    let fixture: ComponentFixture<TrailerDialogComponent>;

    beforeEach(() => jest.useFakeTimers());

    afterEach(() => {
        fixture.destroy();
        delete page.AuroraPhone;
        jest.useRealTimers();
        jest.clearAllMocks();
    });

    /** Opens the modal; returns the address its frame asks for. */
    function open(): URL {
        TestBed.configureTestingModule({
            imports: [TrailerDialogComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        embedUrl: `${YOUTUBE}/embed/abc123def`,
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
});
