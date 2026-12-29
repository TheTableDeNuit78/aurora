import type { EpgGuideChannel } from '@iptvnator/ui/epg';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { createXtreamGuideCatchUp } from './xtream-live-archive-actions';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

// Idea 17 (CHOISIES.md:80-83, C105): the guide's sheet of a programme on air
// gets « Revoir depuis le début » (its button by the fenêtre 5, in
// `libs/ui/epg`). The catch-up of a finished programme (`canWatch`, `watch`)
// does not change.
const NOW_MS = Date.UTC(2026, 10, 22, 19, 0, 0);
const NOW_S = NOW_MS / 1000;

const archived = {
    xtream_id: 10_000,
    title: 'Timezone News',
    tv_archive: 1,
    tv_archive_duration: 3,
} as XtreamLiveChannelItem;
const channel = {
    id: 'c1',
    epgKey: 'c1',
    name: 'Timezone News',
} as EpgGuideChannel;
const stale = { ...channel, epgKey: 'stale-copy' } as EpgGuideChannel;

function programme(startMinutes: number, stopMinutes: number): EpgProgram {
    const start = NOW_S + startMinutes * 60;
    const stop = NOW_S + stopMinutes * 60;
    return {
        channel: 'channel-10000.mock',
        title: 'Global Headlines',
        start: new Date(start * 1000).toISOString(),
        stop: new Date(stop * 1000).toISOString(),
        startTimestamp: start,
        stopTimestamp: stop,
        desc: null,
        category: null,
    };
}

describe('createXtreamGuideCatchUp — start over (idea 17)', () => {
    let offset = 0;
    let item: XtreamLiveChannelItem = archived;
    const play = jest.fn();
    const ahead = jest.fn();
    let catchUp: ReturnType<typeof createXtreamGuideCatchUp>;
    beforeEach(() => {
        ahead.mockClear();
        catchUp = createXtreamGuideCatchUp(
            () => offset,
            (picked) => (picked.epgKey === 'c1' ? item : undefined),
            play,
            ahead
        );
    });

    beforeEach(() => {
        jest.spyOn(Date, 'now').mockReturnValue(NOW_MS);
        offset = 0;
        item = archived;
        play.mockClear();
    });
    afterEach(() => jest.restoreAllMocks());

    it('replays a programme on air from its start, and leaves the finished ones to `watch`', () => {
        const onAir = programme(-15, 15);
        const ended = programme(-75, -15);

        expect(catchUp.canStartOver(channel, onAir)).toBe(true);
        expect(catchUp.canWatch(channel, onAir)).toBe(false);
        expect(catchUp.canStartOver(channel, ended)).toBe(false);
        expect(catchUp.canWatch(channel, ended)).toBe(true);

        catchUp.startOver(channel, onAir, [channel]);
        expect(play).toHaveBeenCalledWith(onAir, archived, [channel]);
        catchUp.startOver(channel, ended, [channel]);
        expect(play).toHaveBeenCalledTimes(1);

        // Their buttons tell it as they go down, no other programme does
        // (5-EMISSION-PASSEE-DEMARRE-F5).
        const press = {} as PointerEvent;
        for (const program of [onAir, ended, programme(15, 45)])
            catchUp.ahead?.(press, channel, program);
        catchUp.ahead?.(press, stale, onAir);
        expect(ahead.mock.calls).toEqual([
            [press, onAir, archived],
            [press, ended, archived],
        ]);
    });

    it('needs the archive, a started programme inside its window, and the visible copy', () => {
        expect(catchUp.canStartOver(channel, programme(15, 45))).toBe(false);
        expect(catchUp.canStartOver(channel, programme(-4 * 24 * 60, 60))).toBe(
            false
        );
        expect(catchUp.canStartOver(stale, programme(-15, 15))).toBe(false);
        item = { ...archived, tv_archive: 0 };
        expect(catchUp.canStartOver(channel, programme(-15, 15))).toBe(false);

        catchUp.startOver(stale, programme(-15, 15), [stale]);
        catchUp.startOver(channel, programme(-15, 15), [channel]);
        expect(play).not.toHaveBeenCalled();
    });

    it('reads « on air » on the provider clock', () => {
        offset = 60;

        expect(catchUp.canStartOver(channel, programme(-90, -30))).toBe(true);
        expect(catchUp.canStartOver(channel, programme(-15, 15))).toBe(false);
    });
});
