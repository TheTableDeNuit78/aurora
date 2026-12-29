import {
    DestroyRef,
    Directive,
    ElementRef,
    Injectable,
    inject,
    input,
    output,
} from '@angular/core';

/**
 * How long a card must hold the pointer or the keyboard frame before its sheet
 * is fetched (C145 d2, Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur
 * possible ect »): a pointer that only crosses the grid, or a wheel that
 * scrolls cards under a still pointer, stays under it for less.
 */
export const SHEET_PREFETCH_DWELL_MS = 150;

/**
 * The one wait of the whole app: a card that starts waiting ends the wait of
 * the one before, so a pointer sliding over a row fetches at most the card it
 * stops on.
 */
@Injectable({ providedIn: 'root' })
export class SheetPrefetchWait {
    private owner: object | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private pressAt = -Infinity;
    /** Where the pointer entered the last card it entered, on the screen. */
    private enteredAt: readonly [number, number] | null = null;

    /**
     * H26 4-9, C156 b (Hugo, 27 Nov 2026 at 12:45: « Le choix 156 B »): when
     * a card with a sheet was last pressed — its main button down, or Enter or
     * Space on it (Hugo, 16:16: « 156B A ») — (`performance.now()`);
     * -Infinity before any. A sheet asked before it was asked by the rest of
     * the pointer or the keyboard frame, not by the press.
     */
    lastPress(): number {
        return this.pressAt;
    }

    /** Notes a card with a sheet pressed: its main button, Enter or Space. */
    pressed(): void {
        this.pressAt = performance.now();
    }

    /**
     * 5-VITRINE-PLACE-DEMANDEE-AVANT-LE-CLIC-F5: notes where the pointer
     * enters a card; `true` when it entered the one before at the same point.
     * The page then changed under a pointer that never moved: a showcase that
     * turns, a wheel that scrolls.
     */
    entered({ screenX, screenY }: PointerEvent): boolean {
        const last = this.enteredAt;
        this.enteredAt = [screenX, screenY];
        return last !== null && last[0] === screenX && last[1] === screenY;
    }

    start(owner: object, fire: () => void): void {
        this.end();
        this.owner = owner;
        this.timer = setTimeout(() => {
            this.owner = null;
            this.timer = null;
            fire();
        }, SHEET_PREFETCH_DWELL_MS);
    }

    /** Ends the wait if it is this owner's. */
    cancel(owner: object): void {
        if (this.owner === owner) this.end();
    }

    private end(): void {
        if (this.timer !== null) clearTimeout(this.timer);
        this.owner = null;
        this.timer = null;
    }
}

/** What a card asks: `urgent` once it is pressed (main button, Enter or Space). */
export interface SheetPrefetchEvent {
    readonly urgent: boolean;
    /** Said when the page brought the card under a pointer that did not move. */
    readonly still?: true;
}

/**
 * Asks for a card's sheet before it is opened (C145 d2: « au survol (0,15 s),
 * le détail ET TMDB, pris sur le disque s'ils y sont, sinon demandés, 2 à la
 * fois au plus, et tout de suite à l'appui du bouton »): `appSheetPrefetch`
 * emits `{ urgent: false }` once the pointer or the keyboard frame has rested on the card
 * for 0.15 s, and `{ urgent: true }` at once when the main button goes down on it — the
 * click that opens the sheet comes only when the button is released — or when Enter or
 * Space is pressed on it, which opens the sheet in the same keydown.
 *
 * A finger that lands on a card may only be about to scroll: the card is chosen
 * when it lifts, just before its click. A scroll takes the finger over
 * (`pointercancel`) and asks nothing, unless it had rested 0.15 s first.
 *
 * The listeners are the element's own, not Angular's: an Angular listener
 * marks its view dirty, so every card the pointer crosses would cost the app a
 * change detection; here nothing runs in Angular until a card is chosen.
 */
@Directive({
    selector: '[appSheetPrefetch]',
})
export class SheetPrefetchDirective {
    /** True for cards without a sheet to fetch (a channel). */
    readonly sheetPrefetchOff = input(false);
    /** `urgent`: the button is down, the sheet opens next. */
    readonly sheetPrefetch = output<SheetPrefetchEvent>();

    private readonly wait = inject(SheetPrefetchWait);
    private hovered = false;
    private framed = false;
    /** Sent once per stay: leaving the card (pointer and frame) resets it. */
    private sent = false;

    constructor() {
        const card = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
        const listeners: [string, (event: Event) => void][] = [
            [
                'pointerenter',
                (event) =>
                    this.enter(
                        'hovered',
                        this.wait.entered(event as PointerEvent)
                    ),
            ],
            ['pointerleave', () => this.leave('hovered')],
            [
                'focus',
                () => card.matches(':focus-visible') && this.enter('framed'),
            ],
            ['blur', () => this.leave('framed')],
            ['pointerdown', (event) => this.press(event as PointerEvent)],
            ['pointerup', (event) => this.lift(event as PointerEvent)],
            // Added here, before the template's own (keydown.enter) on the
            // same element: the press is noted before the card opens.
            ['keydown', (event) => this.key(event as KeyboardEvent, card)],
        ];
        // Not passive: none of these events holds the scroll back, and under
        // zone.js an element gets one native listener per event type, with
        // the options of the first one added — a passive one here made the
        // card's own preventDefault() (Space, in content-card) a no-op.
        for (const [type, listener] of listeners) {
            card.addEventListener(type, listener);
        }
        inject(DestroyRef).onDestroy(() => {
            this.wait.cancel(this);
            for (const [type, listener] of listeners) {
                card.removeEventListener(type, listener);
            }
        });
    }

    private enter(how: 'hovered' | 'framed', still = false): void {
        this[how] = true;
        if (this.sent || this.sheetPrefetchOff()) return;
        this.wait.start(this, () => {
            this.sent = true;
            this.sheetPrefetch.emit(
                still ? { urgent: false, still } : { urgent: false }
            );
        });
    }

    private leave(how: 'hovered' | 'framed'): void {
        this[how] = false;
        if (this.hovered || this.framed) return;
        this.sent = false;
        this.wait.cancel(this);
    }

    private press(event: PointerEvent): void {
        if (event.button !== 0 || !event.isPrimary) return;
        if (event.pointerType !== 'touch') this.choose();
        else if (!this.sheetPrefetchOff()) this.wait.pressed();
    }

    /** A finger lifted without having scrolled: its click comes next. */
    private lift(event: PointerEvent): void {
        if (event.pointerType === 'touch' && event.isPrimary) this.ask();
    }

    /**
     * H26 4-9, the keyboard (Hugo, 27 Nov 2026 at 16:16: « 156B A »): Enter or
     * Space opens a framed card in the same keydown (grid-list and
     * content-card: `keydown.enter`, `keydown.space`; a link or a button:
     * natively), so it is noted as the main button is. Not a press: a held
     * key's repeats, a key with a modifier (which those handlers ignore), and
     * Space on a link (which does not open it).
     */
    private key(event: KeyboardEvent, card: HTMLElement): void {
        if (event.repeat) return;
        if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey)
            return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        if (event.key === ' ' && card instanceof HTMLAnchorElement) return;
        this.choose();
    }

    /** The card is chosen: its sheet opens next. */
    private choose(): void {
        if (this.sheetPrefetchOff()) return;
        this.wait.pressed();
        this.ask();
    }

    private ask(): void {
        if (this.sheetPrefetchOff()) return;
        this.wait.cancel(this);
        this.sent = true;
        this.sheetPrefetch.emit({ urgent: true });
    }
}
