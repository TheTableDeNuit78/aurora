import { signal } from '@angular/core';

interface ClickedStar {
    readonly shown: boolean;
    readonly clicks: number;
}

/**
 * The stars a page shows from the click on (5-GESTES-F1): writing one takes
 * three round trips to the base, each waiting its turn behind an import or a
 * search. A star stays as clicked until its last click is over; then the
 * page's saved ones speak again, so a refused write takes it back.
 */
export class ClickedStars {
    private readonly stars = signal<ReadonlyMap<string, ClickedStar>>(
        new Map()
    );

    /** What the clicks not over yet show for this title, if any. */
    shown(key: string): boolean | undefined {
        return this.stars().get(key)?.shown;
    }

    /** The saved ids, as the clicks not over yet leave them. */
    over(saved: ReadonlySet<string>, prefix = ''): ReadonlySet<string> {
        const stars = this.stars();
        if (!stars.size) return saved;
        const ids = new Set(saved);
        for (const [key, star] of stars) {
            if (!key.startsWith(prefix)) continue;
            const id = key.slice(prefix.length);
            if (star.shown) ids.add(id);
            else ids.delete(id);
        }
        return ids;
    }

    /** Shows the star so; call what it gives back once the click is over. */
    click(key: string, shown: boolean): () => void {
        this.change(key, (clicks) => ({ shown, clicks: clicks + 1 }));
        return () =>
            this.change(key, (clicks, star) =>
                star && clicks > 1 ? { ...star, clicks: clicks - 1 } : null
            );
    }

    private change(
        key: string,
        next: (clicks: number, star?: ClickedStar) => ClickedStar | null
    ): void {
        this.stars.update((stars) => {
            const changed = new Map(stars);
            const star = next(stars.get(key)?.clicks ?? 0, stars.get(key));
            if (star) changed.set(key, star);
            else changed.delete(key);
            return changed;
        });
    }
}
