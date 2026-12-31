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
 * 4b-1 — what the PC's mini-player must never cover while it shows. The
 * marks are kept here, below the player's library: the sheets and the
 * Settings mark their buttons without loading it, and the mini reads them
 * only while it is small (`mini-player-obstacle-watch.ts`).
 */
@Injectable({ providedIn: 'root' })
export class MiniPlayerObstacles {
    private readonly marked = new Map<HTMLElement, boolean>();
    private readonly watchers = new Set<() => void>();
    private telling = false;

    /**
     * `element` is kept clear until the answer is called; with `parts`, its
     * children are (a row as wide as its column, whose buttons are not).
     */
    add(element: HTMLElement, parts = false): () => void {
        this.marked.set(element, parts);
        this.tell();
        return () => {
            this.marked.delete(element);
            this.tell();
        };
    }

    /** What to keep clear now: each mark, or its children. */
    elements(): HTMLElement[] {
        const all: HTMLElement[] = [];
        for (const [element, parts] of Array.from(this.marked)) {
            if (parts) {
                all.push(...(Array.from(element.children) as HTMLElement[]));
            } else {
                all.push(element);
            }
        }
        return all;
    }

    /** The marks whose children come and go (« Bande-annonce » arrives late). */
    rows(): HTMLElement[] {
        return Array.from(this.marked.keys()).filter((element) =>
            this.marked.get(element)
        );
    }

    /** `changed` at each mark that comes or goes, until the answer is called. */
    watch(changed: () => void): () => void {
        this.watchers.add(changed);
        return () => {
            this.watchers.delete(changed);
        };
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
 * rows of buttons of a film's and a series' sheet.
 */
@Directive({ selector: '[appMiniPlayerKeepClear]' })
export class MiniPlayerKeepClearDirective implements OnInit {
    /** `parts`: what it holds, one by one, not its own box. */
    readonly appMiniPlayerKeepClear = input<'' | 'parts'>('');

    private readonly element =
        inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    private readonly obstacles = inject(MiniPlayerObstacles);
    private readonly destroyRef = inject(DestroyRef);

    ngOnInit(): void {
        this.destroyRef.onDestroy(
            this.obstacles.add(
                this.element,
                this.appMiniPlayerKeepClear() === 'parts'
            )
        );
    }
}
