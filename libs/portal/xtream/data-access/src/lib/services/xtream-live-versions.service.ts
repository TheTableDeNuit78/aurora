import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    signal,
} from '@angular/core';
import { SettingsStore } from '@iptvnator/services';
import {
    AURORA_LISTS_TAKEN_EVENT,
    AURORA_LIVE_VERSIONS_STORAGE_KEY,
} from '@iptvnator/shared/interfaces';
import { liveTwinKeyOf } from '../live-twin-channels.util';
import { liveChannelKey, type LiveLineRow } from '../live-version-lines.util';

/** A list past this drops its oldest choices. */
export const MAX_LIVE_VERSIONS_KEPT = 2000;

function readChoices(): ReadonlyMap<string, string> {
    try {
        const saved = JSON.parse(
            localStorage.getItem(AURORA_LIVE_VERSIONS_STORAGE_KEY) ?? '[]'
        ) as unknown;
        if (!Array.isArray(saved)) return new Map();
        return new Map(
            (saved as unknown[]).filter(
                (entry): entry is [string, string] =>
                    Array.isArray(entry) &&
                    entry.length === 2 &&
                    entry.every((part) => typeof part === 'string' && !!part)
            )
        );
    } catch {
        return new Map();
    }
}

/**
 * Idea 44: which version of a channel its one line shows. The version chosen
 * in the menu is kept by its name, for the channel (`liveChannelKey`), every
 * account together: a provider that changes its stream ids, or an account
 * renewed, keeps the choice. One list for this device; the PC's backup keeps
 * it (`apps/web/src/app/backup-lists.ts`).
 */
@Injectable({ providedIn: 'root' })
export class XtreamLiveVersionsService {
    private readonly settings = inject(SettingsStore);
    private readonly choices = signal(readChoices());
    private readonly stars = signal<ReadonlySet<number>>(new Set());

    /** « Une seule ligne par chaîne », on unless he turned it off. */
    readonly oneLine = computed(
        () => this.settings.oneLinePerChannel?.() !== false
    );
    /** The name chosen (`liveTwinKey`), by channel, the oldest first. */
    readonly chosen = this.choices.asReadonly();
    /** The streams with a star, as Direct's screen knows them. */
    readonly starred = this.stars.asReadonly();

    constructor() {
        // A new PC took its list from the backup, this service already there.
        const again = () => this.choices.set(readChoices());
        window.addEventListener(AURORA_LISTS_TAKEN_EVENT, again);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(AURORA_LISTS_TAKEN_EVENT, again)
        );
    }

    /** Keeps `row` as the version its channel's line shows and plays. */
    choose(row: LiveLineRow): void {
        const channel = liveChannelKey(row);
        const name = liveTwinKeyOf(row);
        if (!channel || !name || this.choices().get(channel) === name) return;
        const choices = new Map(this.choices());
        choices.delete(channel);
        choices.set(channel, name);
        const kept = [...choices].slice(-MAX_LIVE_VERSIONS_KEPT);
        this.choices.set(new Map(kept));
        try {
            localStorage.setItem(
                AURORA_LIVE_VERSIONS_STORAGE_KEY,
                JSON.stringify(kept)
            );
        } catch {
            // A storage that refuses keeps the choice for the session only.
        }
    }

    setStarred(streamIds: ReadonlySet<number>): void {
        this.stars.set(streamIds);
    }
}
