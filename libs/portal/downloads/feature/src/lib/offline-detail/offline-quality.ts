import {
    computed,
    effect,
    inject,
    Injectable,
    signal,
    type Signal,
    untracked,
} from '@angular/core';
import type {
    DownloadMetadataSnapshot,
    PcLibraryVideoSize,
} from '@iptvnator/shared/interfaces';
import {
    downloadedFilmWanted,
    pcLibraryQuality,
    type PcLibraryWanted,
} from '../pc-library/pc-library-better-quality';
import type { DownloadOfflineDetail } from './download-offline-detail.viewmodel';

/** The size of each film's picture, read once: its sheet opened again has it. */
@Injectable({ providedIn: 'root' })
export class DownloadVideoSizes {
    private readonly sizes = signal<ReadonlyMap<number, PcLibraryVideoSize>>(
        new Map()
    );

    of(id: number): PcLibraryVideoSize | null {
        return this.sizes().get(id) ?? null;
    }

    async read(id: number, filePath: string): Promise<void> {
        const ask = window.electron?.downloadsVideoSize;
        if (!ask || this.of(id)) return;
        const size = await ask(filePath).catch(() => null);
        if (size) this.sizes.update((known) => new Map(known).set(id, size));
    }
}

const sameValue = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);

export interface OfflineQuality {
    /** « 1080p », read in the film's file, never from its name. */
    readonly quality: Signal<string | null>;
    /** What a better copy of it is looked for with; null: nothing is. */
    readonly wanted: Signal<PcLibraryWanted | null>;
}

/**
 * A film Aurora downloaded is offered in a better quality as one of « Mes
 * fichiers » is (Hugo, 25 Dec 2026 at 20:04: « me proposer sur ceux que j'ai
 * dl si meilleure qualité »), once `page` has said its title and its year. A
 * list read again while another download goes on asks nothing again.
 */
export function injectOfflineQuality(
    detail: Signal<DownloadOfflineDetail | undefined>,
    page: Signal<DownloadMetadataSnapshot | undefined>
): OfflineQuality {
    const sizes = inject(DownloadVideoSizes);
    const film = computed(() => {
        const its = detail();
        return its?.kind === 'movie' ? its.item : null;
    });
    const file = computed(
        () => {
            const item = film();
            return item?.filePath ? { id: item.id, path: item.filePath } : null;
        },
        { equal: sameValue }
    );
    const size = computed(() => {
        const read = file();
        return read && sizes.of(read.id);
    });
    effect(() => {
        const read = file();
        if (read) untracked(() => void sizes.read(read.id, read.path));
    });
    return {
        quality: computed(() => {
            const its = size();
            return its && pcLibraryQuality(its);
        }),
        wanted: computed(
            () => {
                const [item, its, said] = [film(), size(), page()];
                return item && its && said
                    ? downloadedFilmWanted(item, said, its)
                    : null;
            },
            { equal: sameValue }
        ),
    };
}
