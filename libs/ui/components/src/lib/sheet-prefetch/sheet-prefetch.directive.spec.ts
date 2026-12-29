import { Component, inject, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    SHEET_PREFETCH_DWELL_MS,
    SheetPrefetchDirective,
    SheetPrefetchWait,
} from './sheet-prefetch.directive';

@Component({
    imports: [SheetPrefetchDirective],
    template: `
        @for (card of cards(); track card) {
            <div
                class="card"
                tabindex="0"
                appSheetPrefetch
                [sheetPrefetchOff]="off()"
                (sheetPrefetch)="
                    asked.push({ card, urgent: $event.urgent });
                    still.push($event.still)
                "
                (keydown.enter)="opened.push(wait.lastPress())"
            ></div>
        }
        <a
            class="link"
            href="#"
            appSheetPrefetch
            (sheetPrefetch)="
                asked.push({ card: 'link', urgent: $event.urgent })
            "
            >link</a
        >
    `,
})
class HostComponent {
    readonly cards = signal(['a', 'b']);
    readonly off = signal(false);
    readonly asked: { card: string; urgent: boolean }[] = [];
    readonly still: (true | undefined)[] = [];
    readonly wait = inject(SheetPrefetchWait);
    /** `lastPress()` as the card's own Enter handler sees it. */
    readonly opened: number[] = [];
}

/**
 * A card whose own handlers cancel each gesture the directive also hears.
 * Under zone.js (loaded by these tests), an element gets one native listener
 * per event type, with the options of the first one added: a passive
 * listener from the directive made the card's preventDefault() a silent
 * no-op (ContentCard's Space, 28 Nov 2026).
 */
@Component({
    imports: [SheetPrefetchDirective],
    template: `
        <div
            class="card"
            tabindex="0"
            appSheetPrefetch
            (pointerenter)="$event.preventDefault()"
            (pointerleave)="$event.preventDefault()"
            (pointerdown)="$event.preventDefault()"
            (pointerup)="$event.preventDefault()"
            (focus)="$event.preventDefault()"
            (blur)="$event.preventDefault()"
            (keydown)="$event.preventDefault()"
        ></div>
    `,
})
class CancellingHostComponent {}

function key(
    name: string,
    init: { repeat?: boolean; ctrlKey?: boolean; shiftKey?: boolean } = {}
): KeyboardEvent {
    return new KeyboardEvent('keydown', { key: name, bubbles: true, ...init });
}

function pointer(
    type: string,
    init: { button?: number; isPrimary?: boolean; pointerType?: string } = {}
): Event {
    const event = new Event(type);
    Object.defineProperty(event, 'pointerType', {
        value: init.pointerType ?? 'mouse',
    });
    Object.defineProperty(event, 'button', { value: init.button ?? 0 });
    Object.defineProperty(event, 'isPrimary', {
        value: init.isPrimary ?? true,
    });
    return event;
}

describe('SheetPrefetchDirective (C145 d2)', () => {
    let fixture: ComponentFixture<HostComponent>;
    let host: HostComponent;
    let cards: HTMLElement[];

    beforeEach(() => {
        jest.useFakeTimers();
        fixture = TestBed.createComponent(HostComponent);
        host = fixture.componentInstance;
        fixture.detectChanges();
        cards = Array.from(
            fixture.nativeElement.querySelectorAll('.card')
        ) as HTMLElement[];
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('asks once the pointer has rested 0.15 s on a card, not before', () => {
        cards[0].dispatchEvent(pointer('pointerenter'));
        jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS - 1);
        expect(host.asked).toEqual([]);
        jest.advanceTimersByTime(1);
        expect(host.asked).toEqual([{ card: 'a', urgent: false }]);
    });

    it('asks nothing for a pointer that only crosses the card', () => {
        cards[0].dispatchEvent(pointer('pointerenter'));
        jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS - 50);
        cards[0].dispatchEvent(pointer('pointerleave'));
        jest.advanceTimersByTime(1_000);
        expect(host.asked).toEqual([]);
    });

    it('keeps one wait in the whole app: the next card ends the one before', () => {
        cards[0].dispatchEvent(pointer('pointerenter'));
        jest.advanceTimersByTime(100);
        // A pointer sliding along a row: the next card is entered before the
        // first one's leave is handled.
        cards[1].dispatchEvent(pointer('pointerenter'));
        cards[0].dispatchEvent(pointer('pointerleave'));
        jest.advanceTimersByTime(1_000);
        expect(host.asked).toEqual([{ card: 'b', urgent: false }]);
    });

    it('asks once per stay, and again after the pointer came back', () => {
        cards[0].dispatchEvent(pointer('pointerenter'));
        jest.advanceTimersByTime(1_000);
        cards[0].dispatchEvent(pointer('pointerenter'));
        jest.advanceTimersByTime(1_000);
        expect(host.asked).toHaveLength(1);
        cards[0].dispatchEvent(pointer('pointerleave'));
        cards[0].dispatchEvent(pointer('pointerenter'));
        jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS);
        expect(host.asked).toHaveLength(2);
        cards[0].dispatchEvent(pointer('pointerleave'));

        // 5-VITRINE-PLACE-DEMANDEE-AVANT-LE-CLIC-F5: a showcase that turns
        // brings its next button under a pointer that did not move.
        host.still.length = 0;
        for (const [card, screenX, screenY] of [
            [1, 7, 5],
            [0, 7, 5],
            [1, 8, 5],
            [0, 8, 6],
        ]) {
            cards[card].dispatchEvent(
                Object.assign(pointer('pointerenter'), { screenX, screenY })
            );
            jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS);
            cards[card].dispatchEvent(pointer('pointerleave'));
        }
        expect(host.still).toEqual([undefined, true, undefined, undefined]);
    });

    it('asks at once, urgent, when the main button goes down', () => {
        cards[0].dispatchEvent(pointer('pointerenter'));
        jest.advanceTimersByTime(40);
        cards[0].dispatchEvent(pointer('pointerdown'));
        expect(host.asked).toEqual([{ card: 'a', urgent: true }]);
        // The wait it cut short does not ask a second time.
        jest.advanceTimersByTime(1_000);
        expect(host.asked).toHaveLength(1);
    });

    // H26 4-9, C156 b: a series asked before the press was hovered, not pressed.
    it('notes when the main button goes down on a card with a sheet, and only then', () => {
        const wait = TestBed.inject(SheetPrefetchWait);
        expect(wait.lastPress()).toBe(-Infinity);
        cards[0].dispatchEvent(pointer('pointerdown', { button: 2 }));
        expect(wait.lastPress()).toBe(-Infinity);
        host.off.set(true);
        fixture.detectChanges();
        cards[0].dispatchEvent(pointer('pointerdown'));
        expect(wait.lastPress()).toBe(-Infinity);
        host.off.set(false);
        fixture.detectChanges();
        const before = performance.now();
        cards[0].dispatchEvent(pointer('pointerdown'));
        expect(wait.lastPress()).toBeGreaterThanOrEqual(before);
        expect(wait.lastPress()).toBeLessThanOrEqual(performance.now());
    });

    it('asks nothing for another button or a second finger', () => {
        cards[0].dispatchEvent(pointer('pointerdown', { button: 2 }));
        cards[0].dispatchEvent(pointer('pointerdown', { isPrimary: false }));
        expect(host.asked).toEqual([]);
    });

    // The mobile app: every scroll that started on a card asked for its sheet.
    describe('under a finger', () => {
        const finger = (type: string, isPrimary = true) =>
            cards[0].dispatchEvent(
                pointer(type, { pointerType: 'touch', isPrimary })
            );
        const land = () => {
            finger('pointerenter');
            finger('pointerdown');
        };

        it('asks when it lifts, just before the click, and once', () => {
            const wait = TestBed.inject(SheetPrefetchWait);
            const before = performance.now();
            land();
            jest.advanceTimersByTime(80);
            expect(host.asked).toEqual([]);
            // Noted as it lands: a sheet asked by this tap is not a hovered one.
            const landed = wait.lastPress();
            expect(landed).toBeGreaterThanOrEqual(before);

            finger('pointerup');
            expect(host.asked).toEqual([{ card: 'a', urgent: true }]);
            expect(wait.lastPress()).toBe(landed);
            finger('pointerleave');
            jest.advanceTimersByTime(1_000);
            expect(host.asked).toHaveLength(1);
        });

        it('asks nothing when it scrolls', () => {
            land();
            jest.advanceTimersByTime(80);
            finger('pointercancel');
            finger('pointerleave');
            jest.advanceTimersByTime(1_000);
            expect(host.asked).toEqual([]);
        });

        it('asks as the pointer does once it has rested 0.15 s', () => {
            land();
            jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS);
            expect(host.asked).toEqual([{ card: 'a', urgent: false }]);
        });

        it('asks nothing for a second finger, or a card without a sheet', () => {
            finger('pointerup', false);
            host.off.set(true);
            fixture.detectChanges();
            land();
            finger('pointerup');
            jest.advanceTimersByTime(1_000);
            expect(host.asked).toEqual([]);
            expect(TestBed.inject(SheetPrefetchWait).lastPress()).toBe(
                -Infinity
            );
        });
    });

    it('counts the keyboard frame as the pointer, not the focus a click gives', () => {
        const visible = jest.spyOn(cards[1], 'matches');
        visible.mockReturnValue(false);
        cards[1].dispatchEvent(new Event('focus'));
        jest.advanceTimersByTime(1_000);
        expect(host.asked).toEqual([]);
        cards[1].dispatchEvent(new Event('blur'));

        visible.mockImplementation((selector) => selector === ':focus-visible');
        cards[1].dispatchEvent(new Event('focus'));
        jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS);
        expect(visible).toHaveBeenCalledWith(':focus-visible');
        expect(host.asked).toEqual([{ card: 'b', urgent: false }]);
    });

    it('keeps waiting while the frame stays, even when the pointer leaves', () => {
        jest.spyOn(cards[0], 'matches').mockReturnValue(true);
        cards[0].dispatchEvent(new Event('focus'));
        cards[0].dispatchEvent(pointer('pointerenter'));
        cards[0].dispatchEvent(pointer('pointerleave'));
        jest.advanceTimersByTime(SHEET_PREFETCH_DWELL_MS);
        expect(host.asked).toEqual([{ card: 'a', urgent: false }]);
    });

    it('asks nothing for a card without a sheet (a channel)', () => {
        host.off.set(true);
        fixture.detectChanges();
        cards[0].dispatchEvent(pointer('pointerenter'));
        jest.advanceTimersByTime(1_000);
        cards[0].dispatchEvent(pointer('pointerdown'));
        expect(host.asked).toEqual([]);
    });

    it('ends its wait and its listeners with the card', () => {
        cards[0].dispatchEvent(pointer('pointerenter'));
        host.cards.set(['b']);
        fixture.detectChanges();
        jest.advanceTimersByTime(1_000);
        cards[0].dispatchEvent(pointer('pointerdown'));
        expect(host.asked).toEqual([]);
    });

    // H26 4-9, the keyboard (Hugo, 27 Nov 2026 at 16:16: « 156B A »).
    it('asks at once, urgent, and notes the press when Enter or Space opens a card', () => {
        const wait = TestBed.inject(SheetPrefetchWait);
        const before = performance.now();
        cards[0].dispatchEvent(key('Enter'));
        expect(host.asked).toEqual([{ card: 'a', urgent: true }]);
        expect(wait.lastPress()).toBeGreaterThanOrEqual(before);
        cards[1].dispatchEvent(key(' '));
        expect(host.asked).toEqual([
            { card: 'a', urgent: true },
            { card: 'b', urgent: true },
        ]);
    });

    it("notes the key's press before the card's own Enter handler opens it", () => {
        cards[0].dispatchEvent(key('Enter'));
        expect(host.opened).toHaveLength(1);
        expect(host.opened[0]).toBeGreaterThan(-Infinity);
    });

    it('notes no press for a held key, a modifier, another key, Space on a link, or a card without a sheet', () => {
        const wait = TestBed.inject(SheetPrefetchWait);
        cards[0].dispatchEvent(key('Enter', { repeat: true }));
        cards[0].dispatchEvent(key('Enter', { ctrlKey: true }));
        cards[0].dispatchEvent(key('Enter', { shiftKey: true }));
        cards[0].dispatchEvent(key('a'));
        cards[0].dispatchEvent(key('Tab'));
        const link = fixture.nativeElement.querySelector(
            '.link'
        ) as HTMLElement;
        link.dispatchEvent(key(' '));
        host.off.set(true);
        fixture.detectChanges();
        cards[0].dispatchEvent(key('Enter'));
        expect(host.asked).toEqual([]);
        expect(wait.lastPress()).toBe(-Infinity);
        // Enter opens a link: noted.
        link.dispatchEvent(key('Enter'));
        expect(host.asked).toEqual([{ card: 'link', urgent: true }]);
    });
});

describe("SheetPrefetchDirective beside the card's own handlers", () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    it.each([
        'pointerenter',
        'pointerleave',
        'pointerdown',
        'pointerup',
        'focus',
        'blur',
        'keydown',
    ])('leaves the card free to cancel its own %s', (type) => {
        jest.useFakeTimers();
        const fixture = TestBed.createComponent(CancellingHostComponent);
        fixture.detectChanges();
        const card = fixture.nativeElement.querySelector(
            '.card'
        ) as HTMLElement;
        const event =
            type === 'keydown'
                ? new KeyboardEvent('keydown', {
                      key: ' ',
                      bubbles: true,
                      cancelable: true,
                  })
                : new Event(type, { cancelable: true });
        Object.defineProperty(event, 'button', { value: 0 });
        Object.defineProperty(event, 'isPrimary', { value: true });

        card.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
    });
});
