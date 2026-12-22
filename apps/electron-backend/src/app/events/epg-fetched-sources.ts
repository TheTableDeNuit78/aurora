/** How long an imported guide counts as up to date. */
export const EPG_FRESHNESS_MAX_AGE_HOURS = 12;

/**
 * The guides read while the app runs, each with the age of its data: asked for
 * again, one is skipped only until that data is due to be read anew. Without
 * the age, an app left open for days never read a guide twice.
 */
export class EpgFetchedSources {
    private readonly readAt = new Map<string, number>();

    add(url: string, at = Date.now()): void {
        this.readAt.set(url, at);
    }

    has(url: string): boolean {
        const at = this.readAt.get(url);
        return (
            at !== undefined &&
            Date.now() - at < EPG_FRESHNESS_MAX_AGE_HOURS * 60 * 60 * 1000
        );
    }

    delete(url: string): void {
        this.readAt.delete(url);
    }

    clear(): void {
        this.readAt.clear();
    }
}
