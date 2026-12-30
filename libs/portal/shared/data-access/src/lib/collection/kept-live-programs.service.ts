import { Injectable } from '@angular/core';
import {
    collectionEpgKey,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { EpgProgram, isCatalogUnavailable } from '@iptvnator/shared/interfaces';

/** Past this many channels, the one heard of longest ago goes. */
export const KEPT_LIVE_PROGRAMS_LIMIT = 500;

/**
 * What the last answers had on air, per live channel: a page that opens shows
 * it in its first picture, while it asks again
 * (5-FAVORIS-DIRECT-EN-COURS-DES-LA-1RE-IMAGE-F4). `StreamResolverService`
 * fills it, whoever asked, and empties it when a guide changes.
 */
@Injectable({ providedIn: 'root' })
export class KeptLiveProgramsService {
    private programs = new Map<string, EpgProgram>();

    /**
     * Keeps what one load learns, `null` forgetting the channel. Taken as the
     * load starts: `clear` begins another map, so what a load still learns
     * from the previous guides reaches nobody.
     */
    keeper(): (answers: ReadonlyMap<string, EpgProgram | null>) => void {
        const programs = this.programs;
        return (answers) => {
            for (const [key, program] of answers) {
                programs.delete(key);
                if (program) programs.set(key, program);
            }
            for (const key of programs.keys()) {
                if (programs.size <= KEPT_LIVE_PROGRAMS_LIMIT) break;
                programs.delete(key);
            }
        };
    }

    clear(): void {
        this.programs = new Map();
    }

    /** What is kept for these rows and still on at this provider clock. */
    onAir(
        items: readonly UnifiedCollectionItem[],
        clockMs: number
    ): Map<string, EpgProgram> {
        const onAir = new Map<string, EpgProgram>();
        for (const item of items) {
            const key = isCatalogUnavailable(item)
                ? null
                : collectionEpgKey(item);
            const program = key ? this.programs.get(key) : undefined;
            if (
                key &&
                program &&
                Date.parse(program.start) <= clockMs &&
                clockMs < Date.parse(program.stop)
            ) {
                onAir.set(key, program);
            }
        }
        return onAir;
    }
}
