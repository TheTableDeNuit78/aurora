import { inject, Injectable, signal } from '@angular/core';
import type {
    PcLibraryBridge,
    PcLibraryContents,
    PcLibraryPlace,
} from '@iptvnator/shared/interfaces';
import { PcLibraryPhone } from './pc-library-phone';

/**
 * « Mes fichiers » (Hugo, 25 Dec 2026 at 16:08), as a page shows it: on the PC
 * through Electron, on its phone through the PC's server.
 */
@Injectable({ providedIn: 'root' })
export class PcLibraryService {
    private readonly phone = inject(PcLibraryPhone);
    /** The same files read again: nothing that shows them is drawn again. */
    private readonly known = signal<PcLibraryContents | null>(null, {
        equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    });
    /** Where he is in each film since the page opened: ahead of the disk's. */
    private readonly places = new Map<string, PcLibraryPlace>();
    private asked = 0;
    private shown = 0;
    private listening = false;

    /** `null` until it has been read once. */
    readonly contents = this.known.asReadonly();

    available(): boolean {
        return this.can('pcLibraryGet');
    }

    /** What this page can do of it: a phone adds no folder of the PC. */
    can(what: keyof PcLibraryBridge): boolean {
        return !!this.bridge()?.[what];
    }

    /** `false` when the PC did not answer; what was known stays. */
    load(): Promise<boolean> {
        this.listen();
        return this.take(() => this.bridge()?.pcLibraryGet?.());
    }

    /** « Rescanner »: answers once the disk has been read. */
    rescan(): Promise<boolean> {
        this.listen();
        return this.take(() => this.bridge()?.pcLibraryRescan?.());
    }

    /** `false` when he closed Windows' dialog without choosing. */
    addFolder(): Promise<boolean> {
        return this.take(() => this.bridge()?.pcLibraryAddFolder?.());
    }

    /** Its files leave the list; nothing on the disk is touched. */
    removeFolder(path: string): Promise<boolean> {
        return this.take(() => this.bridge()?.pcLibraryRemoveFolder?.(path));
    }

    /** The address the app's own player reads it at; `null`: it is gone. */
    open(id: string): Promise<string | null> {
        return this.ask(() => this.bridge()?.pcLibraryOpen?.(id), null);
    }

    /** In the system's player. */
    openOutside(id: string): Promise<boolean> {
        return this.ask(() => this.bridge()?.pcLibraryOpenOutside?.(id), false);
    }

    /** Its folder, in the Explorer. */
    reveal(id: string): Promise<boolean> {
        return this.ask(() => this.bridge()?.pcLibraryReveal?.(id), false);
    }

    /** Kept on the PC; the page's own list follows at once. */
    async savePlace(
        id: string,
        place: Pick<PcLibraryPlace, 'durationSeconds' | 'positionSeconds'>
    ): Promise<void> {
        this.places.set(id, { ...place, at: Date.now() });
        this.known.update((contents) => contents && this.withPlaces(contents));
        try {
            await this.bridge()?.pcLibrarySavePlace?.(id, place);
        } catch (error) {
            console.error('[Mes fichiers] The place was not kept:', error);
        }
    }

    private async take(
        ask: () => Promise<PcLibraryContents | null> | undefined
    ): Promise<boolean> {
        const turn = ++this.asked;
        const contents = await this.ask(ask, null);
        if (!contents) return false;
        // One asked later has already answered.
        if (turn < this.shown) return true;
        this.shown = turn;
        this.known.set(this.withPlaces(contents));
        return true;
    }

    /** A PC that does not answer, or refuses, is no error of the page's. */
    private async ask<T>(
        question: () => Promise<T> | undefined,
        otherwise: T
    ): Promise<T> {
        try {
            return (await question()) ?? otherwise;
        } catch {
            return otherwise;
        }
    }

    /** An answer that left before his last second does not take it back. */
    private withPlaces(contents: PcLibraryContents): PcLibraryContents {
        if (this.places.size === 0) return contents;
        return {
            ...contents,
            files: contents.files.map((file) => {
                const place = this.places.get(file.id);
                return place && place.at > (file.place?.at ?? 0)
                    ? { ...file, place }
                    : file;
            }),
        };
    }

    /** For the life of the page: the PC says when its disks changed. */
    private listen(): void {
        if (this.listening) return;
        const stop = this.bridge()?.onPcLibraryChanged?.(
            () => void this.load()
        );
        this.listening = stop !== undefined;
    }

    private bridge(): PcLibraryBridge | null {
        const own = typeof window === 'undefined' ? undefined : window.electron;
        return own?.pcLibraryGet ? own : this.phone.bridge();
    }
}
