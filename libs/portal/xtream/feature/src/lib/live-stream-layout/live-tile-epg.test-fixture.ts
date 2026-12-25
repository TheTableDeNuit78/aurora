import type { Provider } from '@angular/core';
import { EpgQueueService } from '@iptvnator/portal/xtream/data-access';
import type { EpgItem } from '@iptvnator/shared/interfaces';
import { Subject } from 'rxjs';

/**
 * Direct's tiles ask the guide queue for their programme (C88 A,
 * `live-tile-epg.ts`). The layout's specs mock the channel list, so nothing
 * else provides the real queue and its HTTP chain: an empty queue that never
 * answers, for every spec that mounts the layout.
 */
export function provideEmptyLiveTileEpgQueue(): Provider {
    return {
        provide: EpgQueueService,
        useValue: {
            enterAccount: (): void => undefined,
            getCached: (): EpgItem[] | null => null,
            recall: (): EpgItem[] | null => null,
            showFromThisPc: (): Promise<ReadonlyMap<number, EpgItem[]>> =>
                Promise.resolve(new Map()),
            awaitsProvider: (): boolean => false,
            enqueue: (): Promise<void> => Promise.resolve(),
            invalidate: (): void => undefined,
            forgetVisible: (): void => undefined,
            epgResult$: new Subject<{ streamId: number; items: EpgItem[] }>(),
        },
    };
}
