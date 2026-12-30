import { SettingsStore } from '@iptvnator/services';
import {
    frenchAudioVerdict,
    heardAsFrench,
    heardFrenchKey,
    heavyWaits,
    nameSaysFrenchAudio,
    needsListening,
    sheetAudio,
    shownAsFrench,
    titleTwinKey,
    type HeardFrenchEntry,
} from '@iptvnator/shared/interfaces';
import { frenchOnlyStreams } from './french-only-rows';
import { frenchOnlyBox } from './pc-catalog-language';
import { credentialsOf } from './provider-catalog-head';
import {
    readProviderLists,
    sourceOf,
    type ProviderListsOwner,
} from './provider-catalog-kept';
import { providerCategoryChoices } from './provider-category-choices';
import { addedAt } from './provider-recent';
import type { PwaCatalogStore } from './pwa-catalog-cache';

/**
 * The titles arrived since Hugo's PCs last listened, listened to by the phone
 * app itself (the mobile app, 4.8; Hugo, 23 Dec 2026 at 03:22: « Je ne veux
 * plus du tout que l'application mobile passe par le PC »). His PCs heard the
 * whole catalog, and the phone takes what they found (4.7, `phone-heard.ts`,
 * apps/web); with the PC off, a film in French that arrives under « EN - … »
 * stayed hidden until it was on again.
 *
 * By the PC's own rule (`french-audio-listening.service.ts`): a name that says
 * French shows at once, then its sheet is read — never its stream —, two at a
 * time, 400 ms after each, one at a time from the first failure on, none after
 * five in a row. The phone's own limits: only what arrived these last 30 days
 * and no PC read under this name, the newest first, so many a day; on Wi-Fi
 * (`heavyWaits`), the app on the screen, nothing playing — asked again before
 * each sheet.
 */
export const LISTEN_DAYS = 30;
export const LISTEN_PER_DAY = 200;
export const LISTEN_PAUSE_MS = 400;
export const LISTEN_MAX_FAILURES = 5;
/**
 * Two silences within two minutes, and the app's own server asks the provider
 * nothing for 30 s (`HostGuard.java`, 4.10): these sheets, that nobody waits
 * for, must never close it to what he opens.
 */
export const LISTEN_AFTER_FAILURE_MS = 125_000;

const LANES = 2;
/** An app closed midway loses no more than these. */
const NOTE_EVERY = 10;
const TYPES = ['movie', 'series'] as const;
/** Asked by nobody: a failure says nothing on the screen. */
const QUIET = { suppressErrorLog: true };

export type HeardTitles = Readonly<Record<string, HeardFrenchEntry>>;
export type NoteHeard = (entries: [string, HeardFrenchEntry][]) => void;

/** What the data source lends. */
type ListeningOwner = Pick<
    ProviderListsOwner,
    'apiService' | 'catalogReloadGate' | 'getPlaylist' | 'injector'
>;

interface UnheardTitle {
    readonly type: (typeof TYPES)[number];
    readonly id: number;
    readonly key: string;
    readonly title: string;
    /** Its name says French: heard so unless its sheet says otherwise. */
    readonly named: boolean;
    readonly addedAt: number;
}

/**
 * The account's new titles, ready to be listened to; `null`: none, or « Show
 * French content only » is off. `known`: all that was heard in it, whatever
 * the verdict; `note` is given each new one as it comes, the names that say
 * French at once.
 */
export async function titlesToListen(
    owner: ListeningOwner,
    store: PwaCatalogStore,
    playlistId: string,
    known: HeardTitles,
    note: NoteHeard
): Promise<(() => Promise<void>) | null> {
    if (!inFrenchOnly(owner)) return null;
    const titles: UnheardTitle[] = [];
    for (const type of TYPES)
        titles.push(
            ...(await unheardTitles(owner, store, playlistId, type, known))
        );
    const named = titles.filter(
        ({ key, named, title }) => named && known[key]?.n !== title
    );
    if (named.length > 0)
        note(
            named.map(({ key, title }) => [
                key,
                { f: true, v: 'unknown', n: title, t: 0 },
            ])
        );
    titles.sort(
        (a, b) => Number(b.named) - Number(a.named) || b.addedAt - a.addedAt
    );
    const today = titles.slice(0, LISTEN_PER_DAY);
    return today.length > 0
        ? () => listen(owner, playlistId, today, note)
        : null;
}

const inFrenchOnly = ({ injector }: ListeningOwner): boolean =>
    frenchOnlyBox(injector.get(SettingsStore));

/** Of one type: hidden for their language alone, and without a French copy. */
async function unheardTitles(
    owner: ListeningOwner,
    store: PwaCatalogStore,
    playlistId: string,
    type: UnheardTitle['type'],
    known: HeardTitles
): Promise<UnheardTitle[]> {
    const { hidden, shownByHand } = providerCategoryChoices(playlistId, type);
    const now = Date.now();
    const since = now / 1000 - LISTEN_DAYS * 24 * 60 * 60;
    const unheard: UnheardTitle[] = [];
    /** Each title listed, by its name without its tags: `''`, or itself. */
    const listedAs = new Map<string, string>();
    await readProviderLists(
        owner,
        store,
        playlistId,
        type,
        (rows, categories) => {
            const there = rows.filter(
                (row) => !hidden.has(Number(row.category_id))
            );
            const listed = new Set(
                frenchOnlyStreams(there, categories, true, (row) =>
                    shownByHand.has(Number(row.category_id))
                )
            );
            for (const row of there) {
                const title = row.title ?? '';
                const id = Number(row.xtream_id);
                if (!title || !Number.isSafeInteger(id)) continue;
                const twin = titleTwinKey(title);
                if (listed.has(row)) {
                    if (twin) listedAs.set(twin, '');
                    continue;
                }
                const key = heardFrenchKey(type, id);
                const entry = known[key];
                if (
                    twin &&
                    entry?.n === title &&
                    heardAsFrench(entry) &&
                    !listedAs.has(twin)
                )
                    listedAs.set(twin, key);
                const added = addedAt(row, type, now);
                if (added >= since && needsListening(entry, title))
                    unheard.push({
                        type,
                        id,
                        key,
                        title,
                        named: nameSaysFrenchAudio(title),
                        addedAt: added,
                    });
            }
        }
    );
    return unheard.filter(({ key, title }) => {
        const copy = listedAs.get(titleTwinKey(title));
        return copy === undefined || copy === key;
    });
}

async function listen(
    owner: ListeningOwner,
    playlistId: string,
    titles: readonly UnheardTitle[],
    note: NoteHeard
): Promise<void> {
    const playlist = await owner.getPlaylist(playlistId);
    if (!playlist) return;
    const credentials = credentialsOf(playlist);
    const source = sourceOf(playlist);
    let next = 0;
    let failures = 0;
    let alone = false;
    let gone = false;
    let read: [string, HeardFrenchEntry][] = [];

    const tell = async () => {
        const entries = read;
        read = [];
        // The account may have left, or changed, since its sheets were asked.
        const still = await owner.getPlaylist(playlistId);
        if (!still || sourceOf(still) !== source) gone = true;
        else if (entries.length > 0) note(entries);
    };
    const over = (lane: number) =>
        gone ||
        next >= titles.length ||
        failures >= LISTEN_MAX_FAILURES ||
        (alone && lane > 0) ||
        !inFrenchOnly(owner);

    const listenOn = async (lane: number) => {
        while (!over(lane)) {
            if (!(await rightMoment(owner))) return;
            // The other lane may have taken the last one meanwhile.
            if (over(lane)) return;
            const { id, key, named, title, type } = titles[next++];
            let sheet: unknown;
            try {
                sheet =
                    type === 'movie'
                        ? await owner.apiService.getVodInfo(
                              credentials,
                              id,
                              QUIET
                          )
                        : await owner.apiService.getSeriesInfo(
                              credentials,
                              id,
                              QUIET
                          );
            } catch {
                alone = true;
                failures++;
                await pause(LISTEN_AFTER_FAILURE_MS);
                continue;
            }
            failures = 0;
            const v = frenchAudioVerdict(sheetAudio(sheet, type));
            read.push([
                key,
                { f: shownAsFrench(v, named), v, n: title, t: Date.now() },
            ]);
            if (read.length >= NOTE_EVERY) await tell();
            await pause(LISTEN_PAUSE_MS);
        }
    };
    await Promise.all(
        Array.from({ length: LANES }, (_, lane) => listenOn(lane))
    );
    await tell();
}

/** `false`: the Wi-Fi left, the rest waits for another day. */
async function rightMoment({
    catalogReloadGate,
}: ListeningOwner): Promise<boolean> {
    for (;;) {
        if (heavyWaits()) return false;
        if (document.hidden) {
            await backOnScreen();
            continue;
        }
        await catalogReloadGate();
        // A whole film may have played.
        if (!document.hidden && !heavyWaits()) return true;
    }
}

function backOnScreen(): Promise<void> {
    return new Promise((resolve) => {
        const look = () => {
            if (document.hidden) return;
            document.removeEventListener('visibilitychange', look);
            resolve();
        };
        document.addEventListener('visibilitychange', look);
    });
}

const pause = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));
