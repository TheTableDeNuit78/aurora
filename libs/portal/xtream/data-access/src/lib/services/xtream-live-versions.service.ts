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
    AURORA_OWN_LISTS_EVENT,
} from '@iptvnator/shared/interfaces';
import { liveTwinKeyOf } from '../live-twin-channels.util';
import { liveChannelKey, type LiveLineRow } from '../live-version-lines.util';
import { sameSet } from '../seen-favorites';

/** A list past this drops its oldest choices. */
export const MAX_LIVE_VERSIONS_KEPT = 2000;

const NONE: ReadonlySet<string> = new Set();

function readSaved(): readonly unknown[] {
    try {
        const saved: unknown = JSON.parse(
            localStorage.getItem(AURORA_LIVE_VERSIONS_STORAGE_KEY) ?? '[]'
        );
        return Array.isArray(saved) ? saved : [];
    } catch {
        return [];
    }
}

const isChoice = (entry: unknown): entry is [string, string] =>
    Array.isArray(entry) &&
    entry.length === 2 &&
    entry.every((part) => typeof part === 'string' && !!part);

/**
 * Idea 44: which version of a channel its one line shows. The version chosen
 * in the menu is kept by its name, for the channel (`liveChannelKey`), every
 * account together: a provider that changes its stream ids, or an account
 * renewed, keeps the choice. One list for this device; the backup merges it
 * with his other devices' (`apps/web/src/app/backup-lists.ts`): each choice,
 * `[channel, name]`, is followed by its date, `{channel, at}`
 * (`aurora-own-lists.ts`).
 */
@Injectable({ providedIn: 'root' })
export class XtreamLiveVersionsService {
    private readonly settings = inject(SettingsStore);
    /** When each version was chosen; none: by an app that did not say. */
    private dates = new Map<string, number>();
    private readonly choices = signal(this.read());
    /** Direct says them at each opening: the same ones remake no line. */
    private readonly stars = signal<ReadonlySet<number>>(new Set(), {
        equal: sameSet,
    });
    private readonly picks = signal(NONE);
    private word = '';

    /** « Une seule ligne par chaîne », on unless he turned it off. */
    readonly oneLine = computed(
        () => this.settings.oneLinePerChannel?.() !== false
    );
    /** The name chosen (`liveTwinKey`), by channel, the oldest first. */
    readonly chosen = this.choices.asReadonly();
    /**
     * The channels whose version was chosen since the word searched was
     * typed: their line shows it, though the word did not find it.
     */
    readonly picked = this.picks.asReadonly();
    /** The streams with a star, as Direct's screen knows them. */
    readonly starred = this.stars.asReadonly();

    constructor() {
        // The backup changed the list, this service already there.
        const again = () => this.choices.set(this.read());
        window.addEventListener(AURORA_LISTS_TAKEN_EVENT, again);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(AURORA_LISTS_TAKEN_EVENT, again)
        );
    }

    /** Keeps `row` as the version its channel's line shows and plays. */
    choose(row: LiveLineRow): void {
        const channel = liveChannelKey(row);
        const name = liveTwinKeyOf(row);
        if (!channel || !name) return;
        // His choice already, maybe, chosen again under a search.
        if (!this.picks().has(channel))
            this.picks.set(new Set(this.picks()).add(channel));
        if (this.choices().get(channel) === name) return;
        const choices = new Map(this.choices());
        choices.delete(channel);
        choices.set(channel, name);
        const kept = [...choices].slice(-MAX_LIVE_VERSIONS_KEPT);
        this.choices.set(new Map(kept));
        // Now, or right after the last choice a clock ahead of ours dated.
        const last = this.dates.get(channel) ?? 0;
        this.dates.set(channel, Math.max(Date.now(), last + 1));
        const entries: unknown[] = [];
        for (const choice of kept) {
            const at = this.dates.get(choice[0]);
            entries.push(choice);
            if (at) entries.push({ channel: choice[0], at });
        }
        try {
            localStorage.setItem(
                AURORA_LIVE_VERSIONS_STORAGE_KEY,
                JSON.stringify(entries)
            );
            window.dispatchEvent(new Event(AURORA_OWN_LISTS_EVENT));
        } catch {
            // A storage that refuses keeps the choice for the session only.
        }
    }

    private read(): ReadonlyMap<string, string> {
        const saved = readSaved();
        this.dates = new Map();
        for (const entry of saved) {
            const { channel, at } = (entry ?? {}) as Record<string, unknown>;
            if (typeof channel === 'string' && typeof at === 'number')
                this.dates.set(channel, at);
        }
        return new Map(saved.filter(isChoice));
    }

    /**
     * Another word is typed in Direct: its lines say what it finds, « canal
     * 4k » the 4K of a channel he watches in FHD. No word is none typed: a
     * category opened empties the store's, and the list keeps its own.
     */
    searchFor(word: string): void {
        const typed = word.trim();
        if (!typed || typed === this.word) return;
        this.word = typed;
        this.picks.set(NONE);
    }

    setStarred(streamIds: ReadonlySet<number>): void {
        this.stars.set(streamIds);
    }
}
