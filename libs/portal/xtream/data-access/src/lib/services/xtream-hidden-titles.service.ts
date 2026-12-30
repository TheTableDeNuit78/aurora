import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    signal,
} from '@angular/core';
import {
    AURORA_HIDDEN_TITLES_STORAGE_KEY,
    AURORA_LISTS_TAKEN_EVENT,
    AURORA_OWN_LISTS_EVENT,
} from '@iptvnator/shared/interfaces';
import {
    hiddenChannelKey,
    hiddenChannelName,
    hiddenChannelsOf,
    sameHiddenChannels,
} from '../hidden-channels.util';

/**
 * « Masquer ce titre » (C73 B, Hugo, 18 Nov 2026 at 20:05; the old card menu,
 * `films.md` § 3.2 point 6): titles hidden one by one from Films or Series.
 * Like the old app, a title is hidden by its exact name — case and accents
 * aside —, on every account: a provider that lists it again under a new id
 * does not bring it back. Films and Series keep apart lists. A channel of
 * Direct leaves with all its versions (C704 A, `hidden-channels.util`).
 */
export type HiddenTitleType = 'vod' | 'series' | 'live';

export interface HiddenTitle {
    readonly type: HiddenTitleType;
    /**
     * The name as the provider lists it, shown in the settings list; a
     * channel's without its quality, all its versions being hidden.
     */
    readonly name: string;
}

/**
 * One list for this device, every account together; the backup merges it with
 * his other devices' (`apps/web/src/app/backup-lists.ts`): each entry says
 * when it was hidden, `{type, name, at}`, and a title shown again leaves a
 * trace, `{off: type, name, at}` (`aurora-own-lists.ts`).
 */
export const HIDDEN_TITLES_STORAGE_KEY = AURORA_HIDDEN_TITLES_STORAGE_KEY;
/** A list past this drops its oldest entries. */
export const MAX_HIDDEN_TITLES = 5000;

/** What two names compare on: no accents, no case, single spaces. */
export function hiddenTitleKey(name: string): string {
    return name
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

const isHiddenType = (type: unknown): type is HiddenTitleType =>
    type === 'vod' || type === 'series' || type === 'live';

/** What tells an entry from the others of its type; '' for no name. */
const entryKey = ({ type, name }: HiddenTitle) =>
    type === 'live' ? hiddenChannelKey(name) : hiddenTitleKey(name);

const titleId = (title: HiddenTitle) => `${title.type}|${entryKey(title)}`;

/** The last dated gesture on a title: hidden, or shown again (`off`). */
interface Gesture {
    readonly at: number;
    readonly off?: HiddenTitle;
}

/** An entry as the storage may hold it. */
type Stored = Partial<Record<'type' | 'off' | 'name' | 'at', unknown>> | null;

interface HiddenList {
    readonly titles: readonly HiddenTitle[];
    /** By title (`titleId`); none: hidden by an app that did not say when. */
    readonly gestures: Map<string, Gesture>;
}

function readHiddenTitles(): HiddenList {
    const titles = new Map<string, HiddenTitle>();
    const gestures = new Map<string, Gesture>();
    let saved: unknown;
    try {
        saved = JSON.parse(
            localStorage.getItem(HIDDEN_TITLES_STORAGE_KEY) ?? '[]'
        );
    } catch {
        // Nothing it can read: no title hidden.
    }
    for (const entry of Array.isArray(saved) ? (saved as Stored[]) : []) {
        const type = entry?.type ?? entry?.off;
        const name = entry?.name;
        if (!isHiddenType(type) || typeof name !== 'string') continue;
        const title = { type, name };
        if (!entryKey(title)) continue;
        const id = titleId(title);
        const at = typeof entry?.at === 'number' ? entry.at : 0;
        const known = gestures.get(id);
        if (entry?.type === undefined) {
            // Another version of a channel may be the one shown again.
            if (at <= (known?.at ?? 0)) continue;
            gestures.set(id, { at, off: title });
            titles.delete(id);
        } else if (!known?.off || known.at <= at) {
            if (at && at >= (known?.at ?? 0)) gestures.set(id, { at });
            if (!titles.has(id)) titles.set(id, title);
        }
    }
    return {
        titles: Array.from(titles.values()).slice(-MAX_HIDDEN_TITLES),
        gestures,
    };
}

/**
 * The titles hidden by hand, oldest first, kept on this device. The Xtream
 * store filters Films, Series and Direct by them; the settings list them.
 */
@Injectable({ providedIn: 'root' })
export class XtreamHiddenTitlesService {
    private gestures = new Map<string, Gesture>();
    private readonly list = signal(this.read());
    readonly titles = this.list.asReadonly();
    /**
     * Direct's hidden channels: the same value as long as they are the same,
     * so a film hidden does not filter its whole list again.
     */
    readonly channels = computed(
        () =>
            hiddenChannelsOf(
                this.list()
                    .filter(({ type }) => type === 'live')
                    .map(({ name }) => name)
            ),
        { equal: sameHiddenChannels }
    );

    constructor() {
        // The backup changed the list, this service already there.
        const again = () => this.list.set(this.read());
        window.addEventListener(AURORA_LISTS_TAKEN_EVENT, again);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(AURORA_LISTS_TAKEN_EVENT, again)
        );
    }

    /** Hides `name` from `type`; null for a name with nothing to compare. */
    hide<T extends HiddenTitleType>(
        type: T,
        name: string
    ): (HiddenTitle & { readonly type: T }) | null {
        const trimmed = name.trim();
        const title = {
            type,
            name: type === 'live' ? hiddenChannelName(trimmed) : trimmed,
        };
        if (!entryKey(title)) return null;
        const id = titleId(title);
        this.date(id);
        this.save([
            ...this.list().filter((entry) => titleId(entry) !== id),
            title,
        ]);
        return title;
    }

    unhide(title: HiddenTitle): void {
        const id = titleId(title);
        this.showAgain((entry) => titleId(entry) === id);
    }

    unhideAll(type: HiddenTitleType): void {
        this.showAgain((entry) => entry.type === type);
    }

    private showAgain(shown: (entry: HiddenTitle) => boolean): void {
        const kept: HiddenTitle[] = [];
        for (const entry of this.list()) {
            if (shown(entry)) this.date(titleId(entry), entry);
            else kept.push(entry);
        }
        if (kept.length < this.list().length) this.save(kept);
    }

    private read(): readonly HiddenTitle[] {
        const { titles, gestures } = readHiddenTitles();
        this.gestures = gestures;
        return titles;
    }

    /** Now, or right after the last gesture a clock ahead of ours dated. */
    private date(id: string, off?: HiddenTitle): void {
        const last = this.gestures.get(id)?.at ?? 0;
        this.gestures.set(id, { at: Math.max(Date.now(), last + 1), off });
    }

    private save(titles: readonly HiddenTitle[]): void {
        const kept = titles.slice(-MAX_HIDDEN_TITLES);
        this.list.set(kept);
        const traces: { off: HiddenTitleType; name: string; at: number }[] = [];
        this.gestures.forEach(({ at, off }) => {
            if (off) traces.push({ off: off.type, name: off.name, at });
        });
        traces.sort((a, b) => b.at - a.at);
        const entries = [
            ...kept.map((title) => {
                const at = this.gestures.get(titleId(title))?.at;
                return at ? { ...title, at } : title;
            }),
            ...traces.slice(0, MAX_HIDDEN_TITLES),
        ];
        try {
            localStorage.setItem(
                HIDDEN_TITLES_STORAGE_KEY,
                JSON.stringify(entries)
            );
            window.dispatchEvent(new Event(AURORA_OWN_LISTS_EVENT));
        } catch {
            // A storage that refuses keeps the list for the session only.
        }
    }
}
