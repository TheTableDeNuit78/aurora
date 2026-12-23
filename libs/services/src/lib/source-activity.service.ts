import { Injectable, signal } from '@angular/core';

/** Shared renderer work that source cleanup must not interrupt. */
@Injectable({ providedIn: 'root' })
export class SourceActivityService {
    private readonly counts = signal<ReadonlyMap<string, number>>(new Map());
    private readonly waiters = new Set<() => void>();
    private readonly leaving = signal<ReadonlySet<string>>(new Set());
    private readonly emptied = new Set<string>();

    /**
     * Idea 111: a refresh is about to empty this source's finished catalog.
     * Its import statuses then read like a new source's, but its pages stay
     * free: the loading screen is for a first import only.
     */
    markCatalogEmptied(id: string): void {
        this.emptied.add(id);
    }

    /** Whether the source had a finished catalog earlier in this session. */
    hadCatalog(id: string): boolean {
        return this.emptied.has(id);
    }

    /**
     * 3B-SUPPR-COMPTE-BLOQUE (Hugo, 3 Dec 2026 at 19:25: « c'est pas instant
     * quand je sup mon compte »): the sources the user deleted, from
     * « Supprimer » until they are gone or come back (Undo, Stop, a failed
     * delete). Meanwhile no screen makes one active, opens its catalog or
     * shows it on the home page: the app looks as it will once it is gone.
     */
    readonly leavingIds = this.leaving.asReadonly();

    isLeaving(id: string): boolean {
        return this.leaving().has(id);
    }

    setLeaving(id: string, leaving: boolean): void {
        this.leaving.update((current) => {
            if (current.has(id) === leaving) return current;
            const next = new Set(current);
            if (leaving) next.add(id);
            else next.delete(id);
            return next;
        });
    }

    /** Subscribe to completed activity holds; callers can recheck availability. */
    onRelease(check: () => void): () => void {
        this.waiters.add(check);
        return () => this.waiters.delete(check);
    }

    isBusy(id: string, ownHolds = 0): boolean {
        return (this.counts().get(id) ?? 0) > ownHolds;
    }
    begin(ids: readonly string[]): () => void {
        const unique = [...new Set(ids)];
        this.adjust(unique, 1);
        let released = false;
        return () => {
            if (released) return;
            released = true;
            this.adjust(unique, -1);
            this.waiters.forEach((check) => check());
        };
    }

    private adjust(ids: readonly string[], delta: number): void {
        this.counts.update((value) => {
            const next = new Map(value);
            for (const id of ids) {
                const remaining = (next.get(id) ?? 0) + delta;
                if (remaining) next.set(id, remaining);
                else next.delete(id);
            }
            return next;
        });
    }
}
