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
 * One list for this device, every account together; the PC's backup keeps it
 * (`apps/web/src/app/backup-lists.ts`).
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

const sameTitle = (a: HiddenTitle, b: HiddenTitle) =>
    a.type === b.type && entryKey(a) === entryKey(b);

function readHiddenTitles(): HiddenTitle[] {
    try {
        const saved = JSON.parse(
            localStorage.getItem(HIDDEN_TITLES_STORAGE_KEY) ?? '[]'
        ) as unknown;
        if (!Array.isArray(saved)) return [];
        const titles: HiddenTitle[] = [];
        const seen = new Set<string>();
        for (const entry of saved as Partial<HiddenTitle>[]) {
            const type = entry?.type;
            const name = entry?.name;
            if (!isHiddenType(type) || typeof name !== 'string') continue;
            const key = entryKey({ type, name });
            if (!key || seen.has(`${type}|${key}`)) continue;
            seen.add(`${type}|${key}`);
            titles.push({ type, name });
        }
        return titles.slice(-MAX_HIDDEN_TITLES);
    } catch {
        return [];
    }
}

/**
 * The titles hidden by hand, oldest first, kept on this device. The Xtream
 * store filters Films, Series and Direct by them; the settings list them.
 */
@Injectable({ providedIn: 'root' })
export class XtreamHiddenTitlesService {
    private readonly list = signal<readonly HiddenTitle[]>(readHiddenTitles());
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
        // A new PC took its list from the backup, this service already there.
        const again = () => this.list.set(readHiddenTitles());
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
        this.save([
            ...this.list().filter((entry) => !sameTitle(entry, title)),
            title,
        ]);
        return title;
    }

    unhide(title: HiddenTitle): void {
        this.save(this.list().filter((entry) => !sameTitle(entry, title)));
    }

    unhideAll(type: HiddenTitleType): void {
        this.save(this.list().filter((entry) => entry.type !== type));
    }

    private save(titles: readonly HiddenTitle[]): void {
        const kept = titles.slice(-MAX_HIDDEN_TITLES);
        const current = this.list();
        if (
            kept.length === current.length &&
            kept.every((title, index) => title === current[index])
        ) {
            return;
        }
        this.list.set(kept);
        try {
            localStorage.setItem(
                HIDDEN_TITLES_STORAGE_KEY,
                JSON.stringify(kept)
            );
        } catch {
            // A storage that refuses keeps the list for the session only.
        }
    }
}
