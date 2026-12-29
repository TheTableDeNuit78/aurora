import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import {
    InlinePlayerMiniDesktopComponent,
    miniDesktopGripSide,
    miniDesktopTime,
} from './inline-player-mini-desktop.component';
import { InlinePlayerMiniLink } from './inline-player-mini-link';
import { MINI_DESKTOP_STORAGE_KEY } from './mini-player-desktop-box';
import {
    DESKTOP_POINTER_MEDIA,
    MiniPlayerService,
} from './mini-player.service';

/** A PC's inline player reduced to what its mini touches. */
@Component({
    selector: 'app-mini-desktop-host',
    imports: [InlinePlayerMiniDesktopComponent],
    template: `
        <video></video>
        @if (link.desktopMini()) {
            <app-inline-player-mini-desktop
                [paused]="paused()"
                [progress]="0.47"
                [time]="time()"
                [title]="'Championnat — Nord / Ouest'"
                [line]="line()"
                [live]="live()"
                [showProgress]="showProgress()"
            />
        }
    `,
})
class MiniDesktopHostComponent {
    readonly paused = signal(false);
    readonly live = signal(false);
    readonly showProgress = signal(true);
    readonly line = signal<string | null>('FR · Arène Sport 1');
    readonly time = signal<{ current: number; duration: number } | null>({
        current: 58 * 60 + 12,
        duration: 2 * 3600 + 5 * 60,
    });
    readonly link = new InlinePlayerMiniLink(
        () => true,
        () => 'http://fournisseur/film-1',
        () => undefined
    );
}

function setScreen(width: number, height: number): void {
    for (const [key, value] of [
        ['innerWidth', width],
        ['innerHeight', height],
    ] as const) {
        Object.defineProperty(window, key, {
            configurable: true,
            writable: true,
            value,
        });
    }
}

/** jsdom has no PointerEvent: a mouse event with the pointer's id. */
function pointer(
    target: Element,
    type: string,
    x: number,
    y: number,
    id = 1
): void {
    const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
    });
    Object.defineProperty(event, 'pointerId', { value: id });
    target.dispatchEvent(event);
}

describe('InlinePlayerMiniDesktopComponent (4b-1, mini.html frame 1)', () => {
    const screen = { width: window.innerWidth, height: window.innerHeight };
    const hadMatchMedia = Object.prototype.hasOwnProperty.call(
        window,
        'matchMedia'
    );
    let fixture: ComponentFixture<MiniDesktopHostComponent>;
    let service: MiniPlayerService;

    beforeEach(() => {
        setScreen(1280, 800);
        localStorage.removeItem(MINI_DESKTOP_STORAGE_KEY);
        // A mouse: the PC's mini (`isDesktopPointer`).
        Object.defineProperty(window, 'matchMedia', {
            configurable: true,
            writable: true,
            value: (query: string) => ({
                matches: query === DESKTOP_POINTER_MEDIA,
                media: query,
            }),
        });
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [provideRouter([])],
        });
        service = TestBed.inject(MiniPlayerService);
        fixture = TestBed.createComponent(MiniDesktopHostComponent);
        document.body.appendChild(fixture.nativeElement);
        fixture.detectChanges();
        // jsdom's media never loads: a picture to show, by hand (only such a
        // player becomes the mini, `leavePage`).
        Object.defineProperty(
            fixture.nativeElement.querySelector('video'),
            'readyState',
            { configurable: true, value: 2 }
        );
        expect(service.page).not.toBeNull();
        expect(service.leavePage()).toBe(true);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        TestBed.resetTestingModule();
        document.querySelector('.mini-parking')?.remove();
        document.querySelector('app-workspace-shell-header')?.remove();
        localStorage.removeItem(MINI_DESKTOP_STORAGE_KEY);
        if (hadMatchMedia) {
            delete (window as { matchMedia?: unknown }).matchMedia;
        } else {
            delete (window as { matchMedia?: unknown }).matchMedia;
        }
        setScreen(screen.width, screen.height);
    });

    const mini = (): HTMLElement =>
        fixture.nativeElement.querySelector('app-inline-player-mini-desktop');
    const part = (selector: string): HTMLElement | null =>
        mini().querySelector(selector);

    it('draws the mock-up: the title, its line, the thin bar, the row with « 58:12 / 2:05:00 »', () => {
        expect(fixture.nativeElement.parentElement?.className).toBe(
            'mini-parking'
        );
        expect(part('[data-testid="mini-title"]')?.textContent?.trim()).toBe(
            'Championnat — Nord / Ouest'
        );
        expect(part('[data-testid="mini-line"]')?.textContent?.trim()).toBe(
            'FR · Arène Sport 1'
        );
        expect(part('.mini-desk__progress-fill')?.style.transform).toBe(
            'scaleX(0.47)'
        );
        expect(part('[data-testid="mini-time"]')?.textContent?.trim()).toBe(
            '58:12 / 2:05:00'
        );
        const row = Array.from(
            part('.mini-desk__row')?.querySelectorAll('button') ?? []
        ).map((button) => button.dataset['testid']);
        expect(row).toEqual(['mini-toggle', 'mini-expand', 'mini-close']);
        expect(part('[data-testid="mini-live"]')).toBeNull();
    });

    it('shows the « Direct » pill on a channel, and neither bar nor time without its guide', () => {
        fixture.componentInstance.live.set(true);
        fixture.componentInstance.showProgress.set(false);
        fixture.componentInstance.line.set(null);
        fixture.detectChanges();

        expect(part('[data-testid="mini-live"]')).not.toBeNull();
        expect(part('.mini-desk__progress')).toBeNull();
        expect(part('[data-testid="mini-time"]')?.textContent?.trim()).toBe('');
        expect(part('[data-testid="mini-line"]')).toBeNull();
    });

    it('answers its row: pause, « Agrandir », close', () => {
        const toggle = jest.spyOn(service, 'togglePlay');
        const expand = jest.spyOn(service, 'expand');
        const close = jest.spyOn(service, 'close');

        part('[data-testid="mini-toggle"]')?.click();
        expect(toggle).toHaveBeenCalledTimes(1);
        part('[data-testid="mini-expand"]')?.click();
        expect(expand).toHaveBeenCalledTimes(1);
        // Back in its page: the mini is gone; the ✕ of a new one closes.
        service.leavePage();
        fixture.detectChanges();
        part('[data-testid="mini-close"]')?.click();
        expect(close).toHaveBeenCalledTimes(1);
    });

    it('is held by its picture: the four corners in the parking, the nearest one aimed at and named, then it settles there', () => {
        const picture = part('.mini-desk__picture') as HTMLElement;
        const start = service.box();
        expect(start).not.toBeNull();

        pointer(mini(), 'pointerdown', 1000, 600);
        pointer(mini(), 'pointermove', 1002, 601);
        // A mouse that barely moved: no gesture yet.
        expect(service.pc.gesture()).toBeNull();
        pointer(picture, 'pointermove', 300, 200);
        fixture.detectChanges();

        expect(service.pc.gesture()).toBe('drag');
        expect(service.box()).toEqual({
            x: (start?.x ?? 0) - 700,
            y: (start?.y ?? 0) - 400,
            width: 392,
        });
        const parking = document.querySelector('.mini-parking') as HTMLElement;
        const guides = Array.from(
            parking.querySelectorAll<HTMLElement>('.mini-desk-guide')
        );
        expect(guides.map((guide) => guide.dataset['testid'])).toEqual([
            'mini-guide-top-left',
            'mini-guide-top-right',
            'mini-guide-bottom-left',
            'mini-guide-bottom-right',
        ]);
        // Under the mini: drawn before it.
        expect(
            guides[0].compareDocumentPosition(fixture.nativeElement) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(
            guides
                .filter((guide) =>
                    guide.classList.contains('mini-desk-guide--aimed')
                )
                .map((guide) => guide.dataset['testid'])
        ).toEqual(['mini-guide-top-left']);
        expect(guides[0].style.left).toBe('28px');
        expect(guides[0].style.top).toBe('28px');
        expect(guides[0].style.width).toBe('392px');
        const label = parking.querySelector<HTMLElement>(
            '[data-testid="mini-drop-label"]'
        );
        expect(label?.textContent?.trim()).toBe(
            'PORTALS.MINI_DESKTOP.DROP_HERE'
        );
        expect(label?.style.left).toBe('28px');

        pointer(mini(), 'pointerup', 300, 200);
        fixture.detectChanges();

        expect(parking.querySelector('.mini-desk-guide')).toBeNull();
        expect(
            parking.querySelector('[data-testid="mini-drop-label"]')
        ).toBeNull();
        expect(service.pc.kept()).toEqual({ corner: 'top-left', width: 392 });
        expect(service.box()).toEqual({ x: 28, y: 28, width: 392 });
    });

    it('moves « Direct » beside its grip on the left, back to its place on the right (3R-MINI-PC-POIGNEE-COUVRE-DIRECT-F4)', () => {
        fixture.componentInstance.live.set(true);
        fixture.detectChanges();
        const aside = () =>
            part('[data-testid="mini-live"]')?.classList.contains(
                'mini-desk__live--aside'
            );
        const gripOnTheLeft = () =>
            part('[data-testid="mini-resize"]')?.classList.contains(
                'mini-desk__grip--left'
            );
        expect([gripOnTheLeft(), aside()]).toEqual([true, true]);

        pointer(mini(), 'pointerdown', 1000, 600);
        pointer(mini(), 'pointermove', 300, 200);
        pointer(mini(), 'pointerup', 300, 200);
        fixture.detectChanges();

        expect([gripOnTheLeft(), aside()]).toEqual([false, false]);
    });

    it('never starts a drag from its row or another button', () => {
        pointer(
            part('[data-testid="mini-toggle"]') as HTMLElement,
            'pointerdown',
            900,
            760
        );
        pointer(mini(), 'pointermove', 200, 100);
        pointer(
            part('.mini-desk__row') as HTMLElement,
            'pointerdown',
            1000,
            760
        );
        pointer(mini(), 'pointermove', 200, 100);

        expect(service.pc.gesture()).toBeNull();
        expect(service.pc.kept()?.corner).toBe('bottom-right');
    });

    it('sizes by its grip, which faces the middle (left of a mini on the right), its corner kept', () => {
        const grip = part('[data-testid="mini-resize"]') as HTMLElement;
        expect(grip.classList.contains('mini-desk__grip--left')).toBe(true);

        pointer(grip, 'pointerdown', 900, 520);
        pointer(mini(), 'pointermove', 800, 520);
        fixture.detectChanges();
        expect(service.pc.gesture()).toBe('resize');
        expect(service.pc.kept()).toEqual({
            corner: 'bottom-right',
            width: 492,
        });
        expect(localStorage.getItem(MINI_DESKTOP_STORAGE_KEY)).toBeNull();

        pointer(mini(), 'pointerup', 800, 520);
        expect(service.pc.gesture()).toBeNull();
        expect(
            JSON.parse(localStorage.getItem(MINI_DESKTOP_STORAGE_KEY) ?? '')
        ).toEqual({ corner: 'bottom-right', width: 492 });
        // No guides for a size.
        expect(document.querySelector('.mini-desk-guide')).toBeNull();
    });

    // The lock of the cause (the player's gestures, series 5): each move of
    // the mouse asked the page again where its top bar is.
    it('reads where the top bar is as a gesture starts, not at each move; again once the window changed, and at the next gesture', () => {
        const bar = document.body.appendChild(
            document.createElement('app-workspace-shell-header')
        );
        const read = jest.fn(() => ({ height: 60, bottom: 60 }) as DOMRect);
        bar.getBoundingClientRect = read;
        const move = (...xs: number[]) => {
            read.mockClear();
            for (const x of xs) {
                pointer(mini(), 'pointermove', x, 500);
                fixture.detectChanges();
            }
        };

        // The grip first: nothing it read is kept for the picture after it.
        for (const held of ['[data-testid="mini-resize"]', null]) {
            const target = held ? part(held) : mini();
            pointer(target as HTMLElement, 'pointerdown', 900, 520);
            move(800);
            expect(read).toHaveBeenCalled();
            move(700, 600, 650);
            expect(read).not.toHaveBeenCalled();

            window.dispatchEvent(new Event('resize'));
            expect(read).toHaveBeenCalledTimes(1);
            move(640, 630);
            expect(read).not.toHaveBeenCalled();
            // Let go: it settles under the bar as it is now.
            pointer(mini(), 'pointerup', 630, 500);
            expect(read).toHaveBeenCalledTimes(1);
        }
    });
});

describe('the PC mini’s words (4b-1)', () => {
    it('writes the time as the dock does, nothing before a duration', () => {
        expect(miniDesktopTime({ current: 3492, duration: 7500 })).toBe(
            '58:12 / 2:05:00'
        );
        expect(miniDesktopTime({ current: 5, duration: 600 })).toBe(
            '0:05 / 10:00'
        );
        expect(miniDesktopTime(null)).toBe('');
    });

    it('puts the grip on the side facing the middle', () => {
        expect(miniDesktopGripSide('bottom-left')).toBe('right');
        expect(miniDesktopGripSide('top-left')).toBe('right');
        expect(miniDesktopGripSide('bottom-right')).toBe('left');
        expect(miniDesktopGripSide('top-right')).toBe('left');
    });
});
