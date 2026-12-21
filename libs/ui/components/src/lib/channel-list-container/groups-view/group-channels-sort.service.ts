import { Injectable } from '@angular/core';
import { ChannelSortStore } from '../channel-sort-store';

/** The sort of « Groupes »: one for every group, as before. */
@Injectable({ providedIn: 'root' })
export class GroupChannelsSortService extends ChannelSortStore {
    protected readonly storageKey = 'm3u-groups-channel-sort-mode';
}
