import { inject, Injectable } from '@angular/core';
import { USER_DATA_STORAGE } from '@iptvnator/services';
import type { XtreamSheetIdentity } from './xtream-content-metadata.util';

const KEY = 'xtream-clicked-stars';
/** Not written after a week of starts: its title or its account is gone. */
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;

/** A star just clicked: its title, and what it shows since. */
export interface ClickedStar {
    readonly playlistId: string;
    readonly type: 'live' | 'movie' | 'series';
    readonly xtreamId: number;
    readonly starred: boolean;
    readonly backdropUrl?: string;
    readonly identity?: XtreamSheetIdentity;
}

export type ClickedStarNote = ClickedStar & { readonly at: number };

const titleOf = (star: ClickedStar) =>
    `${star.playlistId}:${star.type}:${star.xtreamId}`;

/**
 * The stars clicked and not written yet, noted where a closing page leaves
 * them (5-ETOILE-CLIC-PERDU-SI-PAGE-REFERMEE-F2). A star shows its click at
 * once and the base follows it, behind an import, a search or the phone's
 * catalog: Aurora closed or reloaded meanwhile lost it without a word. The
 * next start writes what is left here (`clicked-star-replay.ts`).
 */
@Injectable({ providedIn: 'root' })
export class ClickedStarNotes {
    private readonly storage = inject(USER_DATA_STORAGE);
    /** A closing page breaks off its own writes: that is no refusal. */
    private leaving = false;

    constructor() {
        window.addEventListener('pagehide', () => (this.leaving = true));
        window.addEventListener('pageshow', () => (this.leaving = false));
    }

    /** Note a click; call what it gives back once written, or refused. */
    note(star: ClickedStar): () => void {
        const note = { ...star, at: Date.now() };
        this.change((notes) => (notes[titleOf(note)] = note));
        return () => {
            if (!this.leaving) this.forget(note);
        };
    }

    /** What an earlier visit left, the oldest first. */
    left(): ClickedStarNote[] {
        const notes = Object.values(this.read());
        const old = Date.now() - KEPT_MS;
        notes.filter((note) => note.at < old).forEach((n) => this.forget(n));
        return notes
            .filter((note) => note.at >= old)
            .sort((a, b) => a.at - b.at);
    }

    /** No click on the same title since. */
    stands(note: ClickedStarNote): boolean {
        return (
            JSON.stringify(this.read()[titleOf(note)]) === JSON.stringify(note)
        );
    }

    forget(note: ClickedStarNote): void {
        if (!this.stands(note)) return;
        this.change((notes) => delete notes[titleOf(note)]);
    }

    private read(): Record<string, ClickedStarNote> {
        try {
            return JSON.parse(this.storage.getItem(KEY) ?? '{}') ?? {};
        } catch {
            return {};
        }
    }

    private change(edit: (notes: Record<string, ClickedStarNote>) => unknown) {
        const notes = this.read();
        edit(notes);
        try {
            if (Object.keys(notes).length)
                this.storage.setItem(KEY, JSON.stringify(notes));
            else this.storage.removeItem(KEY);
        } catch {
            // Storage full or denied: the click is written all the same.
        }
    }
}
