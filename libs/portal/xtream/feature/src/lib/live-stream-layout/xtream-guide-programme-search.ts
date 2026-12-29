import { isHevcName } from '@iptvnator/portal/xtream/data-access';
import type {
    EpgProgram,
    ProgrammeSearchHit,
} from '@iptvnator/shared/interfaces';
import type {
    EpgGuideSearchHit,
    EpgGuideSearchUpdate,
} from '@iptvnator/ui/epg';
import {
    type injectXtreamGuideSchedules,
    isNewGuideSearchMatch,
    isSameAiring,
    scheduleKey,
    searchGuideProgrammes,
} from './xtream-guide-schedules';
import {
    xtreamCategoryKey,
    type XtreamLiveChannelItem,
} from './xtream-live-channel-navigation.service';

const SEARCH_LIMIT = 20;

type Channels = readonly XtreamLiveChannelItem[];

export interface XtreamGuideSearch {
    readonly playlistId: string | undefined;
    readonly query: string;
    /** Now, at the provider's clock (`epgProviderClockMs`). */
    readonly nowMs: number;
    /** The channels looked at, and whether they are every one of them. */
    readonly scoped: Channels;
    readonly looksAtAll: boolean;
    readonly items: Channels;
    readonly reader: ReturnType<
        ReturnType<typeof injectXtreamGuideSchedules>['reader']
    >;
    readonly hitOf: (
        channel: XtreamLiveChannelItem,
        program: EpgProgram
    ) => EpgGuideSearchHit;
    readonly report?: (update: EpgGuideSearchUpdate) => void;
    /** Resolves once the typing pauses: no channel is read before. */
    readonly typed?: Promise<void>;
    /** The reading of the guide on this PC under way, from one search to the next. */
    readonly turn: { reading: Promise<void> | null };
}

/** A programme the guide on this PC gave, and every channel it is on. */
interface FoundHere {
    readonly channel: XtreamLiveChannelItem;
    readonly isScoped: boolean;
    readonly program: EpgProgram;
    readonly shownOn: ReadonlySet<number>;
}

function programOf(
    { title, description, start, stop }: ProgrammeSearchHit,
    { epg_channel_id }: XtreamLiveChannelItem
): EpgProgram {
    return {
        title,
        desc: description,
        start,
        stop,
        channel: epg_channel_id ?? '',
        category: null,
        startTimestamp: Date.parse(start) / 1000,
        stopTimestamp: Date.parse(stop) / 1000,
    };
}

/**
 * The channel of `rows` each programme opens on: one the guide lists, and not
 * in HEVC when another shows it too, as « À la télé » does.
 */
function channelPicker(rows: Channels) {
    const place = (categoryId: string | number | undefined, id: number) =>
        `${xtreamCategoryKey(categoryId)}:${id}`;
    const byPlace = new Map(
        rows.map((row) => [place(row.category_id, row.xtream_id), row])
    );
    return ({
        channels,
    }: ProgrammeSearchHit): XtreamLiveChannelItem | undefined => {
        const listed = channels.filter(({ categoryId, xtreamId }) =>
            byPlace.has(place(categoryId, xtreamId))
        );
        const shown =
            listed.find(({ title }) => !isHevcName(title)) ?? listed[0];
        return shown && byPlace.get(place(shown.categoryId, shown.xtreamId));
    };
}

/**
 * Idea 57: what the guide already on this PC finds, by its word index — on
 * now first, then to come. `null` where there is no such guide to ask. An
 * error finds nothing: the channels are read all the same.
 *
 * The app's database runs its queries in line and never drops one: a letter
 * every 30 ms (Backspace held) against 9 to 118 ms a query would leave the
 * last word behind all the others. So one is sent at a time, and of the
 * letters typed meanwhile only the last is asked, as in the Search.
 */
function searchThisPc({
    playlistId,
    query,
    nowMs,
    scoped,
    looksAtAll,
    items,
    reader,
    turn,
}: XtreamGuideSearch): Promise<FoundHere[]> | null {
    const search = window.electron?.dbSearchProgrammes;
    if (!search || !playlistId) return null;
    const free = () => {
        turn.reading = null;
    };
    const read = async () => {
        while (turn.reading) {
            await turn.reading;
            reader.checkCurrent();
        }
        const asked = search({
            playlistId,
            term: query,
            nowMs,
            excludeHidden: true,
            ahead: looksAtAll ? [] : scoped.map(({ xtream_id }) => xtream_id),
        });
        turn.reading = asked.then(free, free);
        const answers = await asked;
        if (answers.length === 0) return [];
        const inScope = channelPicker(scoped);
        const anywhere = channelPicker(items);
        return answers.reduce<FoundHere[]>((found, answer) => {
            const looked = inScope(answer);
            const channel = looked ?? anywhere(answer);
            // A channel the guide does not list (a section title) opens nothing.
            if (channel)
                found.push({
                    channel,
                    isScoped: !!looked,
                    program: programOf(answer, channel),
                    shownOn: new Set(
                        answer.channels.map(({ xtreamId }) => xtreamId)
                    ),
                });
            return found;
        }, []);
    };
    return read().catch(() => []);
}

/**
 * The programme search of an account's guide. The guide on this PC answers
 * first, at each letter and for every channel it knows. Then, the typing
 * paused and the list not full, the channels are read one by one, as before
 * it, for what it does not give: a word's middle, a description, a programme
 * gone by, a channel it does not know — most of an account's, the provider
 * asked for each.
 *
 * What is looked at keeps its place: its channels are read to the last, or to
 * the limit, whatever was found elsewhere. The lines on screen never move
 * under the mouse: the next one goes below them, in the place of the last one
 * found elsewhere when the list is full.
 */
export async function searchXtreamGuide(
    search: XtreamGuideSearch
): Promise<EpgGuideSearchHit[]> {
    const { query, scoped, items, reader, hitOf, report, typed } = search;
    const { order, read, checkCurrent } = reader;
    const asked = searchThisPc(search);

    const hits: EpgGuideSearchHit[] = [];
    /** For each line of `hits`, whether its channel is one looked at. */
    const scopedLines: boolean[] = [];
    const isFull = (isScoped: boolean) =>
        (isScoped ? scopedLines.filter(Boolean) : scopedLines).length ===
        SEARCH_LIMIT;
    const add = (
        channel: XtreamLiveChannelItem,
        program: EpgProgram,
        isScoped: boolean
    ) => {
        if (hits.length === SEARCH_LIMIT) {
            const last = scopedLines.lastIndexOf(false);
            hits.splice(last, 1);
            scopedLines.splice(last, 1);
        }
        hits.push(hitOf(channel, program));
        scopedLines.push(isScoped);
    };

    const here = asked ? await asked : [];
    if (asked) checkCurrent();
    for (const { channel, program, isScoped } of here)
        add(channel, program, isScoped);
    if (hits.length > 0) {
        const { size } = new Set([...scoped, ...items].map(scheduleKey));
        report?.({ matches: hits.slice(), checked: 0, total: size });
    }
    // Full: no channel has a line to add.
    if (isFull(scoped.length > 0)) return hits;
    if (typed) {
        await typed;
        checkCurrent();
    }

    const catalog = new Map<
        string,
        { channel: XtreamLiveChannelItem; isScoped: boolean }
    >();
    // In each, this PC's channels first.
    for (const rows of [scoped, items]) {
        const listed = rows.filter((item) => !catalog.has(scheduleKey(item)));
        const ordered = order(listed, (item) => item);
        for (const channel of ordered ? await ordered : listed) {
            const key = scheduleKey(channel);
            if (!catalog.has(key))
                catalog.set(key, { channel, isScoped: rows === scoped });
        }
    }

    /** Read again on another channel of the same programme: said already. */
    const isSaid = (channel: XtreamLiveChannelItem, program: EpgProgram) =>
        here.some(
            ({ program: said, shownOn }) =>
                isSameAiring(said, program) &&
                (shownOn.has(channel.xtream_id) ||
                    (!!said.desc && said.desc === program.desc?.trim()))
        );

    let checked = 0;
    let failed = false;
    for (const { channel, isScoped } of catalog.values()) {
        if (isFull(isScoped)) break;
        const programs = await read(channel).catch(() => {
            checkCurrent();
            failed = true;
            return [];
        });
        const channelId = String(channel.xtream_id);
        for (const program of searchGuideProgrammes(programs, query)) {
            if (
                !isNewGuideSearchMatch(channelId, program, hits) ||
                isSaid(channel, program)
            )
                continue;
            add(channel, program, isScoped);
            if (isFull(isScoped)) break;
        }
        checked++;
        report?.({ matches: hits.slice(), checked, total: catalog.size });
    }
    if (failed && !hits.length)
        throw new Error('Programme search could not check the catalogue');
    return hits;
}
