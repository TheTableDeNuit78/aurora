import { Injectable } from '@angular/core';
import { ChannelSortStore } from '../channel-sort-store';

/** The sort of « Toutes les chaînes ». */
@Injectable({ providedIn: 'root' })
export class AllChannelsSortService extends ChannelSortStore {
    protected readonly storageKey = 'm3u-all-channels-sort-mode';
}
