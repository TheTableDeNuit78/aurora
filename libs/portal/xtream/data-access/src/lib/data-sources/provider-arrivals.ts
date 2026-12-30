import {
    heavyWaits,
    phoneApp,
    XTREAM_CONTENT_TYPES,
    type AuroraCatalogType,
} from '@iptvnator/shared/interfaces';
import {
    PHONE_ARRIVALS,
    type PhoneArrivalsCheck,
    type PhoneNews,
} from './phone-arrivals.token';
import type { ProviderListsOwner } from './provider-catalog-kept';
import { untouched } from './provider-catalog-quiet';
import type { PwaCatalogStore } from './pwa-catalog-cache';

/**
 * The mobile app, 4.47: the searches he waits for and the series he started,
 * looked at after each update of the lists the phone makes by itself, or by
 * « Préparer ». Once for all the lists that came, not one by one: they are
 * read once, and one message says it all.
 *
 * The lists not looked at yet are written on the phone: closed in between, the
 * app looks at them the next time. Without it they would be, to the letter,
 * the ones he has (`sameAsKept`), and nothing would ever be said.
 */
export const PHONE_ARRIVALS_DUE_KEY = 'aurora-phone-arrivals-due';

/** When each list came. */
type Marks = Partial<Record<AuroraCatalogType, number>>;
/** By account. */
type Due = Record<string, Marks>;

interface MarkedNews extends PhoneNews {
    readonly marks: Marks;
}

interface Looking {
    busy: boolean;
    /** Asked meanwhile: looked at once more. */
    again: boolean;
    /** « Préparer »: he asks, on any network. */
    asked: boolean;
    /** What an earlier opening found, and he has not seen, was said. */
    opened: boolean;
    /** What could not be read, once an opening. */
    readonly tried: Set<string>;
    /** The end of the last look, the page's own or the night's (6.2). */
    turn: Promise<void>;
}

const lookings = new WeakMap<ProviderListsOwner, Looking>();

function lookingOf(owner: ProviderListsOwner): Looking {
    const looking = lookings.get(owner) ?? {
        busy: false,
        again: false,
        asked: false,
        opened: false,
        tried: new Set<string>(),
        turn: Promise.resolve(),
    };
    lookings.set(owner, looking);
    return looking;
}

/** Never two looks at once: the same titles would be said twice. */
function inTurn(looking: Looking, look: () => Promise<void>): Promise<void> {
    const looked = looking.turn.then(look);
    looking.turn = looked.catch(() => undefined);
    return looked;
}

function readDue(): Due {
    try {
        const due: unknown = JSON.parse(
            localStorage.getItem(PHONE_ARRIVALS_DUE_KEY) ?? '{}'
        );
        return due && typeof due === 'object' ? (due as Due) : {};
    } catch {
        return {};
    }
}

function writeDue(due: Due): void {
    try {
        if (Object.keys(due).length > 0)
            localStorage.setItem(PHONE_ARRIVALS_DUE_KEY, JSON.stringify(due));
        else localStorage.removeItem(PHONE_ARRIVALS_DUE_KEY);
    } catch {
        // No room: looked at with the next lists.
    }
}

const markOf = (
    playlistId: string,
    type: AuroraCatalogType,
    at: number | undefined
): string => `${playlistId}:${type}:${at}`;

/** New lists are about to be kept. */
export function markArrivalsDue(
    playlistId: string,
    type: AuroraCatalogType
): void {
    const due = readDue();
    writeDue({
        ...due,
        [playlistId]: { ...due[playlistId], [type]: Date.now() },
    });
}

/** An account that leaves. */
export function forgetArrivalsDue(playlistId: string): void {
    const due = readDue();
    if (!(playlistId in due)) return;
    delete due[playlistId];
    writeDue(due);
}

function newsDue(tried: ReadonlySet<string>): MarkedNews[] {
    const due = readDue();
    const news: MarkedNews[] = [];
    for (const playlistId of Object.keys(due)) {
        const marks = due[playlistId];
        const types = XTREAM_CONTENT_TYPES.filter(
            (type) =>
                marks[type] !== undefined &&
                !tried.has(markOf(playlistId, type, marks[type]))
        );
        if (types.length > 0) news.push({ playlistId, types, marks });
    }
    return news;
}

/** Their marks go once they were looked at, never before. */
function lookedAt(
    news: readonly MarkedNews[],
    failed: ReadonlySet<string>,
    tried: Set<string>
): void {
    const due = readDue();
    for (const { playlistId, types, marks } of news) {
        const now = due[playlistId] ?? {};
        for (const type of types) {
            const at = marks[type];
            if (failed.has(playlistId)) tried.add(markOf(playlistId, type, at));
            // Newer lists came meanwhile: theirs stays.
            else if (now[type] === at) delete now[type];
        }
        if (Object.keys(now).length === 0) delete due[playlistId];
    }
    writeDue(due);
}

/** His network makes what is heavy wait, or the phone is hot or low (C641). */
const isSpared = (): boolean => heavyWaits() || phoneApp()?.calm === true;

/**
 * Neither under a film nor under his finger; not where he or Android spares
 * the phone (`isSpared`), unless he asked: looked at again once it no longer
 * does, by whoever then asks for the lists. Never throws.
 */
export async function lookForArrivals(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    asked = false
): Promise<void> {
    const check = owner.injector.get(PHONE_ARRIVALS, null);
    if (!check) return;
    const looking = lookingOf(owner);
    if (asked) looking.asked = true;
    if (looking.busy) {
        looking.again = true;
        return;
    }
    looking.busy = true;
    try {
        do {
            looking.again = false;
            await lookOnce(owner, store, check, looking);
        } while (looking.again);
    } catch {
        // The marks stay: looked at the next time.
    } finally {
        looking.busy = false;
        looking.asked = false;
    }
}

/**
 * At night (6.2), before the page that nobody sees goes: what came is told to
 * Android. Neither his finger, his network nor the phone's heat is looked at
 * (`provider-night`), nor a film left open, which the page's own look waits
 * for. In the morning the app says it itself, as after an opening. Never throws.
 */
export async function lookForArrivalsByNight(
    owner: ProviderListsOwner,
    store: PwaCatalogStore
): Promise<void> {
    const check = owner.injector.get(PHONE_ARRIVALS, null);
    if (!check) return;
    const looking = lookingOf(owner);
    // A look that fails leaves its marks: done again the next time.
    await inTurn(looking, async () => {
        const news = newsDue(looking.tried);
        if (news.length > 0)
            await lookAt(owner, store, check, looking, news, true);
    }).catch(() => undefined);
}

async function lookOnce(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    check: PhoneArrivalsCheck,
    looking: Looking
): Promise<void> {
    const { tried } = looking;
    if (looking.opened && newsDue(tried).length === 0) return;
    await untouched(owner.catalogReloadGate);
    await inTurn(looking, async () => {
        // Read again: during a whole film, other lists may have come, and the
        // night may have looked at them (6.2): what it found is to be said.
        const news = isSpared() && !looking.asked ? [] : newsDue(tried);
        looking.asked = false;
        if (looking.opened && news.length === 0) return;
        await lookAt(owner, store, check, looking, news);
    });
}

async function lookAt(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    check: PhoneArrivalsCheck,
    looking: Looking,
    news: readonly MarkedNews[],
    byNight = false
): Promise<void> {
    const failed = new Set<string>();
    const { keptListsReader } = await import('./provider-kept-view');
    try {
        await check(
            news.map(({ playlistId, types }) => ({ playlistId, types })),
            keptListsReader(owner, store, (playlistId) =>
                failed.add(playlistId)
            ),
            byNight
        );
        looking.opened = true;
    } catch {
        for (const { playlistId } of news) failed.add(playlistId);
    }
    // Nobody saw it: the page says it in the morning, as after an opening.
    if (byNight) looking.opened = false;
    lookedAt(news, failed, looking.tried);
}
