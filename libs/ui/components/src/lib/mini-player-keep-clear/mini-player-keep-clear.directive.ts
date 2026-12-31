import {
    DestroyRef,
    Directive,
    ElementRef,
    Injectable,
    OnInit,
    inject,
    input,
} from '@angular/core';

/**
 * How an element is kept clear: its own box; `parts`, what it holds, one by
 * one (a row as wide as its column, whose buttons are not); `bar`, its own
 * box, which a phone's mini keeps clear of too: the one with « Enregistrer ».
 */
export type MiniPlayerMark = '' | 'parts' | 'bar';

/** The marks, as a mini-player follows them. */
export type MiniPlayerMarks = Pick<
    MiniPlayerObstacles,
    'elements' | 'rows' | 'watch'
>;

/**
 * 4b-1 — what the PC's mini-player must never cover while it shows. The
 * marks are kept here, below the player's library: the sheets and the
 * Settings mark their buttons without loading it, and the mini reads them
 * only while it is small (`mini-player-obstacle-watch.ts`).
 */
@Injectable({ providedIn: 'root' })
export class MiniPlayerObstacles {
    private readonly marked = new Map<HTMLElement, MiniPlayerMark>();
    private readonly watchers = new Set<() => void>();
    private telling = false;

    /**
     * For a phone's mini, the bars alone: it stays where a finger puts it,
     * and a phone's page scrolls all the time. Kept clear of every button of
     * a sheet, it would never hold still.
     */
    readonly bars: MiniPlayerMarks = {
        elements: () => this.markedAs('bar'),
        rows: () => [],
        watch: (changed) => this.watch(changed),
    };

    /** `element` is kept clear until the answer is called. */
    add(element: HTMLElement, mark: MiniPlayerMark = ''): () => void {
        this.marked.set(element, mark);
        this.tell();
        return () => {
            this.marked.delete(element);
            this.tell();
        };
    }

    /** What to keep clear now: each mark, or its children. */
    elements(): HTMLElement[] {
        const all: HTMLElement[] = [];
        for (const [element, mark] of Array.from(this.marked)) {
            if (mark === 'parts') {
                all.push(...(Array.from(element.children) as HTMLElement[]));
            } else {
                all.push(element);
            }
        }
        return all;
    }

    /** The marks whose children come and go (« Bande-annonce » arrives late). */
    rows(): HTMLElement[] {
        return this.markedAs('parts');
    }

    /** `changed` at each mark that comes or goes, until the answer is called. */
    watch(changed: () => void): () => void {
        this.watchers.add(changed);
        return () => {
            this.watchers.delete(changed);
        };
    }

    private markedAs(mark: MiniPlayerMark): HTMLElement[] {
        return Array.from(this.marked.keys()).filter(
            (element) => this.marked.get(element) === mark
        );
    }

    /**
     * Once for a whole page of marks, and never inside the change detection
     * that is drawing them or taking them away.
     */
    private tell(): void {
        if (this.telling || this.watchers.size === 0) {
            return;
        }
        this.telling = true;
        queueMicrotask(() => {
            this.telling = false;
            for (const changed of Array.from(this.watchers)) {
                changed();
            }
        });
    }
}

/**
 * 4b-1 — the PC's mini-player never covers this while it shows: it stands
 * over it, its corner and width kept, and comes back once it is gone. On the
 * Settings' save bar (18 Dec 2026: « Enregistrer » was under it, and the mini
 * took the click), on the cards of their summary and, with `parts`, on the
 * rows of buttons of a film's and a series' sheet. With `bar`, the phone's
 * mini stands over it too (31 Dec 2026: the same, under a finger).
 */
@Directive({ selector: '[appMiniPlayerKeepClear]' })
export class MiniPlayerKeepClearDirective implements OnInit {
    readonly appMiniPlayerKeepClear = input<MiniPlayerMark>('');

    private readonly element =
        inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    private readonly obstacles = inject(MiniPlayerObstacles);
    private readonly destroyRef = inject(DestroyRef);

    ngOnInit(): void {
        this.destroyRef.onDestroy(
            this.obstacles.add(this.element, this.appMiniPlayerKeepClear())
        );
    }
}
