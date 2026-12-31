import { type Signal, signal, untracked } from '@angular/core';
import { oncePainted } from './grid-first-screen';

/**
 * What the rows of `grid-near-rows.controller.ts` draw before a picture: the
 * screen. The rest of the near rows follows once that picture is painted.
 */
export class GridScreenFirst<T> {
    /**
     * 5-FILMS-GRILLE-L-ECRAN-D-ABORD-F3 (Hugo, 25 Dec 2026: what takes more
     * than 80 ms, as short as it can be). Films drew 32 cards before its first
     * picture, 6 to 18 of them on screen. True until that picture is painted:
     * the rows on screen alone, the near ones join them right after. Once per
     * grid, as Direct does (`grid-first-screen.ts`).
     */
    private readonly screenAlone = signal(true);
    readonly alone = this.screenAlone.asReadonly();
    private cancelAlone: (() => void) | null = null;
    /**
     * 5-TEL-FILMS-CATEGORIE-123MS-F1: by touch the rows go 1250px below the
     * screen, and a category tapped wrote its titles into all their cards
     * before its first picture. The list whose cards are all due: any other is
     * written on screen first, and the cards below keep the title they have
     * until that picture is painted.
     */
    private readonly settled = signal<readonly T[] | null>(null);
    private cancelSettled: (() => void) | null = null;

    constructor(
        private readonly items: Signal<readonly T[]>,
        private readonly touch: boolean
    ) {}

    /** True while the list is written in the screen's cards alone. */
    writing(): boolean {
        return this.touch && this.settled() !== this.items();
    }

    /** The page moved: its near rows are due. */
    moved(): void {
        this.screenAlone.set(false);
    }

    /** Every card of the list is due now. */
    settle(): void {
        this.settled.set(untracked(this.items));
    }

    /** Drawn: the rest joins once this picture is painted. */
    watch(view: Window): void {
        this.cancelAlone ??= oncePainted(view, () => this.moved());
        if (!untracked(() => this.writing())) return;
        this.cancelSettled ??= oncePainted(view, () => {
            this.cancelSettled = null;
            this.settle();
        });
    }

    stop(): void {
        this.cancelAlone?.();
        this.cancelSettled?.();
    }
}
