import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { XtreamUrlService } from '@iptvnator/portal/xtream/data-access';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { HlsListAhead, TsAhead } from '@iptvnator/ui/playback';
import { LIST_REST_MS } from './ask-list-ahead';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    sampleChannel,
    StubEpgTimelineComponent,
} from './live-stream-layout-stubs.spec-data';
import { replayForms } from './replay-forms.spec-data';

/** Lets the `.then` after `confirmStart` run. */
const settle = async () => {
    for (let i = 0; i < 3; i++) await Promise.resolve();
};

describe('Direct asks « Compte plein » before the first start on an account', () => {
    const {
        accountFull,
        emptyList,
        knownToFail,
        restoreElectron,
        streamFailover,
        xtreamStore,
    } = setupLiveStreamLayoutNativeFixture();

    afterEach(restoreElectron);

    function open() {
        const next = {
            ...sampleChannel,
            xtream_id: sampleChannel.xtream_id + 1,
        };
        emptyList.set([sampleChannel, next]);
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        xtreamStore.constructStreamUrl.mockClear();
        xtreamStore.addRecentItem.mockClear();
        accountFull.confirmStart.mockClear();
        const page: HTMLElement = fixture.nativeElement;
        return { component: fixture.componentInstance, fixture, next, page };
    }

    it('zaps at once, without asking, while a player of this app reads this account', () => {
        const { component } = open();

        component.playLive(sampleChannel, true);

        expect(accountFull.confirmStart).not.toHaveBeenCalled();
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(1);
    });

    it('asks ahead of that click: as Direct opens, then as a tile is reached (5-DIRECT-1RE-CHAINE-PLACE-AVANT-F4)', () => {
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        const playlist = xtreamStore.currentPlaylist();
        expect(accountFull.askChannelAhead.mock.calls).toEqual([[playlist]]);

        // The real grid writes this key on each of its tiles.
        const page: HTMLElement = fixture.nativeElement;
        const tile = document.createElement('div');
        tile.dataset['catalogFocusKey'] = String(sampleChannel.xtream_id);
        page.append(tile);
        tile.dispatchEvent(new Event('pointerover', { bubbles: true }));
        expect(accountFull.askChannelAhead.mock.calls).toEqual([
            [playlist],
            [playlist],
        ]);
        expect(accountFull.confirmStart).not.toHaveBeenCalled();
    });

    it('asks for another channel’s list as the button goes down on it, only when the click starts it at once (5-CHAINE-LISTE-DES-L-APPUI-F5)', async () => {
        const { component, fixture, next, page } = open();
        const list = (id: number) => `http://demo.example/${id}.m3u8`;
        Object.assign(TestBed.inject(XtreamUrlService), {
            constructLiveUrl: (_account: unknown, id: number) => list(id),
        });
        const ask = jest
            .spyOn(TestBed.inject(HlsListAhead), 'ask')
            .mockImplementation(() => undefined);
        // What the column and the guide write on each of their channels.
        const row = document.createElement('div');
        row.innerHTML =
            '<button class="channel-content"><b></b></button>' +
            '<button class="favorite-button"></button>' +
            // « Back to live », the ribbon's and the player's.
            '<button class="back" data-return-to-live></button>' +
            // The player's « previous channel » names its own.
            `<button class="previous" data-live-channel="${next.xtream_id}">`;
        page.append(row);
        const tell = (
            type: string,
            id: number,
            {
                on = 'b',
                button = 0,
                buttons = 0,
                clientX = 0,
                relatedTarget = null as Element | null,
                pointerType = 'mouse',
            } = {}
        ) => {
            row.dataset['liveChannel'] = String(id);
            row.querySelector(on)?.dispatchEvent(
                Object.assign(
                    new MouseEvent(type, {
                        bubbles: true,
                        button,
                        buttons,
                        clientX,
                        relatedTarget,
                    }),
                    { pointerType }
                )
            );
        };
        const asked = (id: number, how: Parameters<typeof tell>[2] = {}) => {
            ask.mockClear();
            tell('pointerdown', id, how);
            return ask.mock.calls.flat();
        };
        const id = next.xtream_id;
        const account = xtreamStore.currentPlaylist();

        // Nothing plays: « Compte plein » is asked first.
        expect(asked(id)).toEqual([]);
        component.playLive(sampleChannel, true);
        expect(asked(id)).toEqual([list(id)]);
        // The channel playing, its star, another button, a finger.
        expect(asked(sampleChannel.xtream_id)).toEqual([]);
        expect(asked(id, { on: '.favorite-button' })).toEqual([]);
        expect(asked(id, { button: 2 })).toEqual([]);
        expect(asked(id, { pointerType: 'touch' })).toEqual([]);
        expect(asked(0, { on: '.previous' })).toEqual([list(id)]);
        // Someone else has the account; a header is set before the stream.
        accountFull.holds.mockReturnValue(false);
        expect(asked(id)).toEqual([]);
        accountFull.holds.mockReturnValue(true);
        xtreamStore.currentPlaylist.set({
            ...account,
            userAgent: 'TV',
        } as typeof account);
        expect(asked(id)).toEqual([]);
        xtreamStore.currentPlaylist.set(account);
        expect(asked(id)).toEqual([list(id)]);

        // The mouse rests on it, before any press
        // (5-CHAINE-LISTE-DES-LE-SURVOL-F5).
        const other = id + 1;
        const leave = () => tell('pointerover', 0, { on: '.favorite-button' });
        const rested = (
            channel: number,
            how: Parameters<typeof tell>[2] = {},
            ms = LIST_REST_MS
        ) => {
            leave();
            ask.mockClear();
            tell('pointerover', channel, how);
            jest.advanceTimersByTime(ms);
            return ask.mock.calls.flat();
        };
        const streams = TestBed.inject(TsAhead);
        const engine = { load: () => undefined };
        jest.useFakeTimers();
        // What plays has no list: never tried at that provider.
        expect(rested(id)).toEqual([]);
        xtreamStore.constructStreamUrl.mockReturnValueOnce(list(1));
        component.playLive(sampleChannel, true);
        expect(rested(id)).toEqual([list(id)]);
        // Its list refused, its player took the `.ts` without a word.
        streams.load('http://demo.example/1.ts', engine);
        expect(rested(id)).toEqual([]);
        streams.closes(engine);
        // Only passing: over one, then stopped on the next, a single list.
        expect(rested(id, {}, LIST_REST_MS - 1)).toEqual([]);
        tell('pointerover', other);
        jest.advanceTimersByTime(LIST_REST_MS - 1);
        expect(ask).not.toHaveBeenCalled();
        // From its logo to its name, it is the same channel.
        tell('pointerout', other, { relatedTarget: row });
        tell('pointerover', other, { on: '.channel-content' });
        jest.advanceTimersByTime(1);
        expect(ask.mock.calls).toEqual([[list(other)]]);
        // Slowly across it, the mouse never rests; its hand may tremble.
        expect(rested(id, {}, LIST_REST_MS - 1)).toEqual([]);
        for (const clientX of [11, 22]) {
            tell('pointermove', id, { clientX });
            jest.advanceTimersByTime(LIST_REST_MS - 1);
        }
        expect(ask).not.toHaveBeenCalled();
        tell('pointermove', id, { clientX: 32 });
        jest.advanceTimersByTime(1);
        expect(ask.mock.calls).toEqual([[list(id)]]);
        // The list scrolled under it: the channel its row shows now.
        expect(rested(id, {}, LIST_REST_MS - 1)).toEqual([]);
        row.dataset['liveChannel'] = String(other);
        jest.advanceTimersByTime(1);
        expect(ask.mock.calls).toEqual([[list(other)]]);
        // Out of the window.
        expect(rested(id, {}, LIST_REST_MS - 1)).toEqual([]);
        tell('pointerout', id);
        jest.advanceTimersByTime(LIST_REST_MS);
        expect(ask).not.toHaveBeenCalled();
        // Gone, pressed (the press asks), held down, a finger, its star, the
        // channel playing.
        expect(rested(id, {}, LIST_REST_MS - 1)).toEqual([]);
        leave();
        jest.advanceTimersByTime(LIST_REST_MS);
        expect(ask).not.toHaveBeenCalled();
        expect(rested(id, {}, LIST_REST_MS - 1)).toEqual([]);
        expect(asked(id)).toEqual([list(id)]);
        jest.advanceTimersByTime(LIST_REST_MS);
        expect(ask).toHaveBeenCalledTimes(1);
        expect(rested(id, { buttons: 1 })).toEqual([]);
        expect(rested(id, { pointerType: 'touch' })).toEqual([]);
        expect(rested(id, { on: '.favorite-button' })).toEqual([]);
        expect(rested(sampleChannel.xtream_id)).toEqual([]);
        jest.useRealTimers();

        // A past programme plays: its own channel is « back to live »
        // (5-CHAINE-APRES-UNE-EMISSION-PASSEE-DES-L-APPUI-F5).
        const own = sampleChannel.xtream_id;
        expect(asked(0, { on: '.back' })).toEqual([]);
        await component['playCatchup'](
            {
                title: 'Journal',
                start: '2026-12-25T19:00:00.000Z',
                stop: '2026-12-25T19:30:00.000Z',
            } as EpgProgram,
            sampleChannel
        );
        expect(component.activePlayback()?.isLive).toBe(false);
        expect(asked(id)).toEqual([list(id)]);
        expect(asked(own)).toEqual([list(own)]);
        expect(asked(0, { on: '.back' })).toEqual([list(own)]);
        // The mouse alone asks for nothing then: its stream is a `.ts`.
        jest.useFakeTimers();
        expect(rested(id)).toEqual([]);
        expect(rested(0, { on: '.back' })).toEqual([]);
        // A version's menu opens outside the page
        // (5-CHAINE-VERSIONS-DES-L-APPUI-F5), as long as Direct is there.
        document.body.append(row);
        expect(asked(0, { on: '.previous' })).toEqual([list(id)]);
        xtreamStore.constructStreamUrl.mockReturnValueOnce(list(1));
        component.playLive(sampleChannel, true);
        expect(rested(0, { on: '.previous' })).toEqual([list(id)]);
        // It just failed: another version may start in its place.
        knownToFail(id);
        expect(asked(id)).toEqual([]);
        expect(rested(id)).toEqual([]);
        // Direct goes before the mouse has rested there, then after.
        expect(rested(other, {}, LIST_REST_MS - 1)).toEqual([]);
        fixture.destroy();
        jest.advanceTimersByTime(LIST_REST_MS);
        expect(ask).not.toHaveBeenCalled();
        expect(asked(own)).toEqual([]);
        expect(rested(other)).toEqual([]);
        jest.useRealTimers();
        row.remove();
    });

    it('asks for a past programme as the button goes down on it, only from a channel that plays by its list (5-EMISSION-PASSEE-DEMARRE-F5)', async () => {
        const { component, fixture, next } = open();
        const replay = 'https://example.com/timeshift.ts';
        const start = jest.mocked(
            TestBed.inject(XtreamUrlService).startCatchup
        );
        const ask = jest
            .spyOn(TestBed.inject(TsAhead), 'ask')
            .mockImplementation(() => undefined);
        const journal = {
            title: 'Journal',
            start: '2026-12-25T19:00:00.000Z',
            stop: '2026-12-25T19:30:00.000Z',
        } as EpgProgram;
        const down = ({
            button = 0,
            pointerType = 'mouse',
            program = journal,
        } = {}) => ({
            event: Object.assign(new MouseEvent('pointerdown', { button }), {
                pointerType,
            }) as PointerEvent,
            program,
        });
        const asked = async (press = down()) => {
            ask.mockClear();
            start.mockClear();
            component.onProgramPressed(press);
            await settle();
            return ask.mock.calls.flat();
        };
        const nothingAsked = async (press = down()) => {
            expect(await asked(press)).toEqual([]);
            // Not even which form its provider answers to.
            expect(start).not.toHaveBeenCalled();
        };
        const playByItsList = () => {
            xtreamStore.constructStreamUrl.mockReturnValueOnce(
                'https://example.com/live.m3u8'
            );
            component.playLive(sampleChannel, true);
        };

        // Nothing plays: « Compte plein » is asked first.
        await nothingAsked();
        playByItsList();
        expect(await asked()).toEqual([replay]);
        const [pressed] = start.mock.calls;
        // Another button, a finger, a programme without its times.
        await nothingAsked(down({ button: 2 }));
        await nothingAsked(down({ pointerType: 'touch' }));
        await nothingAsked(
            down({ program: { ...journal, start: '', stop: '' } })
        );
        // Someone else has the account; a header is set before the stream.
        accountFull.holds.mockReturnValue(false);
        await nothingAsked();
        accountFull.holds.mockReturnValue(true);
        const account = xtreamStore.currentPlaylist();
        xtreamStore.currentPlaylist.set({
            ...account,
            userAgent: 'TV',
        } as typeof account);
        await nothingAsked();
        xtreamStore.currentPlaylist.set(account);
        // Not a `.ts`; no answer.
        start.mockResolvedValueOnce(
            replayForms(['https://example.com/timeshift.m3u8'])
        );
        expect(await asked()).toEqual([]);
        start.mockRejectedValueOnce(new Error('offline'));
        expect(await asked()).toEqual([]);

        // The ribbon tells it.
        fixture.detectChanges();
        const ribbon: StubEpgTimelineComponent = fixture.debugElement.query(
            By.directive(StubEpgTimelineComponent)
        ).componentInstance;
        ask.mockClear();
        ribbon.programPressed.emit(down());
        await settle();
        expect(ask.mock.calls).toEqual([[replay]]);

        // Something else plays before that form is read.
        ask.mockClear();
        component.onProgramPressed(down());
        component.playLive(next, true);
        await settle();
        expect(ask).not.toHaveBeenCalled();
        // It plays without a list: two `.ts` at once were never measured.
        await nothingAsked();
        // A past programme plays; the click asked for what its press does.
        await component['playCatchup'](journal, sampleChannel);
        expect(start.mock.lastCall).toEqual(pressed);
        expect(component.activePlayback()?.streamUrl).toBe(replay);
        await nothingAsked();
    });

    it('never asks when the click only selects the channel', () => {
        accountFull.holds.mockReturnValue(false);
        const { component } = open();

        component.playLive(sampleChannel, false);

        expect(accountFull.confirmStart).not.toHaveBeenCalled();
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(1);
    });

    it('asks first on the first start, and starts nothing on « Annuler »', async () => {
        accountFull.holds.mockReturnValue(false);
        accountFull.confirmStart.mockResolvedValue(false);
        const { component } = open();
        const playlist = xtreamStore.currentPlaylist();

        component.playLive(sampleChannel, true);
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
        await settle();

        expect(accountFull.confirmStart).toHaveBeenCalledWith(
            expect.objectContaining({
                _id: playlist.id,
                serverUrl: playlist.serverUrl,
                username: playlist.username,
                password: playlist.password,
            }),
            {
                still: expect.any(Function),
                dropped: expect.any(AbortSignal),
            }
        );
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
        expect(xtreamStore.addRecentItem).not.toHaveBeenCalled();
    });

    // 3R-ROND-ATTENTE-MOT-QUITTE: a start waiting for the provider is told
    // at once when Direct drops it — the stop, Direct left, another click —
    // so its wait and the word at the bottom end with it.
    type Wanted = { still: () => boolean; dropped: AbortSignal };
    const wantedOf = (call: number) =>
        accountFull.confirmStart.mock.calls[call][1] as Wanted;

    it('tells a waiting start it is dropped on the stop, on a newer click, and when Direct goes (3R-ROND-ATTENTE-MOT-QUITTE)', () => {
        accountFull.holds.mockReturnValue(false);
        accountFull.confirmStart.mockReturnValue(
            new Promise<boolean>(() => undefined)
        );
        const { component, next } = open();

        component.playLive(sampleChannel, true);
        const stopped = wantedOf(0);
        expect(stopped.still()).toBe(true);
        expect(stopped.dropped.aborted).toBe(false);
        component['stopInlinePlayback']();
        expect(stopped.dropped.aborted).toBe(true);
        expect(stopped.still()).toBe(false);

        component.playLive(sampleChannel, true);
        const older = wantedOf(1);
        component.playLive(next, true);
        const newer = wantedOf(2);
        expect(older.dropped.aborted).toBe(true);
        expect(older.still()).toBe(false);
        expect(newer.dropped.aborted).toBe(false);
        expect(newer.still()).toBe(true);

        component.ngOnDestroy();
        expect(newer.dropped.aborted).toBe(true);
        expect(newer.still()).toBe(false);
    });

    it('leaves a newer click its wait when an older click’s answer comes back', async () => {
        accountFull.holds.mockReturnValue(false);
        let first!: (go: boolean) => void;
        accountFull.confirmStart
            .mockReturnValueOnce(new Promise<boolean>((r) => (first = r)))
            .mockReturnValueOnce(new Promise<boolean>(() => undefined));
        const { component, next } = open();
        component.playLive(sampleChannel, true);
        component.playLive(next, true);
        first(false);
        await settle();
        expect(wantedOf(1).dropped.aborted).toBe(false);
        expect(wantedOf(1).still()).toBe(true);
    });

    it('starts the channel once a place is free or « Lancer quand même » is chosen', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component } = open();

        component.playLive(sampleChannel, true);
        await settle();

        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(1);
        expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
            sampleChannel
        );
    });

    it('starts only the last channel clicked while the provider answers', async () => {
        accountFull.holds.mockReturnValue(false);
        let releaseFirst: (go: boolean) => void = () => undefined;
        accountFull.confirmStart.mockReturnValueOnce(
            new Promise<boolean>((resolve) => (releaseFirst = resolve))
        );
        const { component, next } = open();

        component.playLive(sampleChannel, true);
        component.playLive(next, true);
        await settle();
        releaseFirst(true);
        await settle();

        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(1);
        expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(next);
    });

    // 3R-SONDE-ATTENTE-VISIBLE: while the start waits on the provider, the
    // clicked channel's card shows it starts.
    const KEY = (channel: { xtream_id: number }) => String(channel.xtream_id);

    it('shows the clicked channel as starting while the provider answers (3R-SONDE-ATTENTE-VISIBLE)', async () => {
        accountFull.holds.mockReturnValue(false);
        let answer!: (go: boolean) => void;
        accountFull.confirmStart.mockReturnValueOnce(
            new Promise<boolean>((r) => (answer = r))
        );
        const { component } = open();
        component.playLive(sampleChannel, true);
        expect([...component['liveStartingIds']()]).toEqual([
            KEY(sampleChannel),
        ]);
        answer(false);
        await settle();
        expect(component['liveStartingIds']().size).toBe(0);
    });

    // 3R-CASE-ROND-SONDE (Hugo, 5 Dec 2026 at 02:48: « oui »): « go » is not
    // the picture — the provider may still count our own probe's connection
    // for ~11 s, and the tile has left the screen. The mark stays until the
    // first picture of Direct's own player, so the row keeps its spinner.
    it('keeps the starting mark after « go » until the first picture (3R-CASE-ROND-SONDE)', async () => {
        accountFull.holds.mockReturnValue(false);
        accountFull.confirmStart.mockResolvedValueOnce(true);
        const { component } = open();
        component.playLive(sampleChannel, true);
        await settle();
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(1);
        expect([...component['liveStartingIds']()]).toEqual([
            KEY(sampleChannel),
        ]);
        const playback = component.activePlayback();
        expect(playback?.streamUrl).toBeTruthy();
        // An older playback's picture says nothing of this start.
        component.onInlinePlaybackStarted({ ...playback!, title: 'older' });
        expect(component['liveStartingIds']().size).toBe(1);
        component.onInlinePlaybackStarted(playback!);
        expect(component['liveStartingIds']().size).toBe(0);
    });

    it('drops the kept mark when the start fails, on stop, on an error — never for an outside player', async () => {
        accountFull.holds.mockReturnValue(false);
        const { component } = open();

        component.playLive(sampleChannel, true);
        await settle();
        expect(component['liveStartingIds']().size).toBe(1);
        component.onInlinePlaybackFailed('network-error');
        await settle();
        // 3R-ROND-JUMELLE: its twin takes over in silence, the mark kept…
        expect(component['liveStartingIds']().size).toBe(1);
        // …and the start fails for good once no twin is left.
        component.onInlinePlaybackFailed('network-error');
        await settle();
        expect(component['liveStartingIds']().size).toBe(0);

        component.playLive(sampleChannel, true);
        await settle();
        expect(component['liveStartingIds']().size).toBe(1);
        component['stopInlinePlayback']();
        expect(component['liveStartingIds']().size).toBe(0);

        accountFull.confirmStart.mockRejectedValueOnce(new Error('offline'));
        component.playLive(sampleChannel, true);
        await settle();
        expect(component['liveStartingIds']().size).toBe(0);

        // Tripwire (3R-LECTEURS-P18F-2-3): every channel plays in the app —
        // the mark waits for the inline picture, as above, and nothing hands
        // the channel to an outside player.
        component.playLive(sampleChannel, true);
        await settle();
        expect(component['liveStartingIds']().size).toBe(1);
        expect(xtreamStore.openPlayer).not.toHaveBeenCalled();
    });

    it('moves the starting mark to the last channel clicked, and a late answer keeps it', async () => {
        accountFull.holds.mockReturnValue(false);
        let first!: (go: boolean) => void;
        accountFull.confirmStart
            .mockReturnValueOnce(new Promise<boolean>((r) => (first = r)))
            .mockReturnValueOnce(new Promise<boolean>(() => undefined));
        const { component, next } = open();
        component.playLive(sampleChannel, true);
        component.playLive(next, true);
        expect([...component['liveStartingIds']()]).toEqual([KEY(next)]);
        first(true);
        await settle();
        expect([...component['liveStartingIds']()]).toEqual([KEY(next)]);
    });

    it('never marks a channel when it does not ask, and drops the mark on stop', async () => {
        accountFull.holds.mockReturnValue(true);
        const { component, next } = open();
        component.playLive(sampleChannel, true);
        expect(component['liveStartingIds']().size).toBe(0);
        accountFull.holds.mockReturnValue(false);
        accountFull.confirmStart.mockReturnValueOnce(
            new Promise<boolean>(() => undefined)
        );
        component.playLive(next, true);
        expect(component['liveStartingIds']().size).toBe(1);
        component['stopInlinePlayback']();
        expect(component['liveStartingIds']().size).toBe(0);
    });

    it('keeps one mark for two clicks on the same channel, gone at the last answer; a click that only selects drops it', async () => {
        accountFull.holds.mockReturnValue(false);
        let first!: (go: boolean) => void;
        let second!: (go: boolean) => void;
        accountFull.confirmStart
            .mockReturnValueOnce(new Promise<boolean>((r) => (first = r)))
            .mockReturnValueOnce(new Promise<boolean>((r) => (second = r)))
            .mockReturnValueOnce(new Promise<boolean>(() => undefined));
        const { component, next } = open();
        component.playLive(sampleChannel, true);
        component.playLive(sampleChannel, true);
        expect([...component['liveStartingIds']()]).toEqual([
            KEY(sampleChannel),
        ]);
        first(false);
        await settle();
        expect([...component['liveStartingIds']()]).toEqual([
            KEY(sampleChannel),
        ]);
        second(false);
        await settle();
        expect(component['liveStartingIds']().size).toBe(0);

        component.playLive(next, true);
        expect(component['liveStartingIds']().size).toBe(1);
        component.playLive(sampleChannel, false);
        expect(component['liveStartingIds']().size).toBe(0);
    });

    // Every `invalidate()` drops a waiting start (an account switched, a
    // catch-up begun…), not only a newer click: its mark still goes at its
    // own answer, never left spinning until the next click.
    it('drops the mark at its own answer when another path dropped the start', async () => {
        accountFull.holds.mockReturnValue(false);
        let answer!: (go: boolean) => void;
        accountFull.confirmStart.mockReturnValueOnce(
            new Promise<boolean>((r) => (answer = r))
        );
        const { component } = open();
        component.playLive(sampleChannel, true);
        component['tuneRequests'].invalidate();
        expect(component['liveStartingIds']().size).toBe(1);
        answer(true);
        await settle();
        expect(component['liveStartingIds']().size).toBe(0);
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
    });

    // 3R-ROND-JUMELLE (the 5th window, 5 Dec 2026; Hugo at 02:48: « oui »
    // to the spinner kept until the picture): when the channel's stream
    // fails and a twin, a version or another address of the account takes
    // over in silence, the row keeps its spinner until their first picture;
    // it goes as soon as nothing follows, at the stop or at another click.
    describe('keeps the starting mark while a twin or a backup takes over (3R-ROND-JUMELLE)', () => {
        // Same name, another stream (live-stream-layout.live-twins.spec.ts).
        const twin = { ...sampleChannel, xtream_id: 111 };

        /** The first start on the account, its mark kept past « go ». */
        async function started(rows: readonly unknown[]) {
            accountFull.holds.mockReturnValue(false);
            const opened = open();
            // `open()`'s `next` has the very same name: a twin of its own.
            emptyList.set([...rows]);
            opened.component.playLive(sampleChannel, true);
            await settle();
            expect([...opened.component['liveStartingIds']()]).toEqual([
                KEY(sampleChannel),
            ]);
            return opened;
        }

        it('J1: keeps it while the twin starts, and drops it at the twin’s first picture', async () => {
            const { component } = await started([sampleChannel, twin]);
            const failed = component.activePlayback();
            expect(failed?.streamUrl).toBeTruthy();

            component.onInlinePlaybackFailed('network-error');
            expect([...component['liveStartingIds']()]).toEqual([
                KEY(sampleChannel),
            ]);
            await settle();
            expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
                twin,
                undefined,
                false
            );
            expect(component['liveStandIn']()).toBe(twin);
            expect([...component['liveStartingIds']()]).toEqual([
                KEY(sampleChannel),
            ]);
            // The failed stream's late picture says nothing of the twin's.
            if (failed) component.onInlinePlaybackStarted(failed);
            expect([...component['liveStartingIds']()]).toEqual([
                KEY(sampleChannel),
            ]);
            component.onInlinePlaybackStarted(component.activePlayback()!);
            expect(component['liveStartingIds']().size).toBe(0);
        });

        it('J2: keeps it while a version in another codec starts, until its picture', async () => {
            const hevc = { ...sampleChannel, name: 'FR - M6 HEVC' };
            const fhd = {
                ...sampleChannel,
                xtream_id: 104,
                name: 'FR - M6 FHD',
            };
            accountFull.holds.mockReturnValue(false);
            const { component } = open();
            emptyList.set([hevc, fhd]);
            component.playLive(hevc, true);
            await settle();
            expect([...component['liveStartingIds']()]).toEqual([
                KEY(sampleChannel),
            ]);

            component.onInlinePlaybackFailed('unsupported-codec');
            expect([...component['liveStartingIds']()]).toEqual([
                KEY(sampleChannel),
            ]);
            expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
                fhd,
                undefined,
                false
            );
            component.onInlinePlaybackStarted(component.activePlayback()!);
            expect(component['liveStartingIds']().size).toBe(0);
        });

        it('J2: drops it at once after a codec error without a version in another codec', async () => {
            const { component } = await started([sampleChannel, twin]);

            component.onInlinePlaybackFailed('unsupported-codec');
            expect(component['liveStartingIds']().size).toBe(0);
        });

        it('J3: keeps it while the account is asked and the channel starts again on the address that answers', async () => {
            streamFailover.moveOn.mockResolvedValueOnce(true);
            const { component } = await started([sampleChannel]);
            const asked = xtreamStore.constructStreamUrl.mock.calls.length;

            component.onInlinePlaybackFailed('network-error');
            expect([...component['liveStartingIds']()]).toEqual([
                KEY(sampleChannel),
            ]);
            await settle();
            expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(
                asked + 1
            );
            expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
                sampleChannel
            );
            expect([...component['liveStartingIds']()]).toEqual([
                KEY(sampleChannel),
            ]);
            component.onInlinePlaybackStarted(component.activePlayback()!);
            expect(component['liveStartingIds']().size).toBe(0);
        });

        // In the app, the failed player still reads its address
        // (`PlayingStreamsService` gives it back only when the address
        // changes or the view closes): `holds` is true, so the start on the
        // backup never asks again — and must keep the mark all the same.
        it('J3: keeps it on the backup while the failed player still holds the account', async () => {
            streamFailover.moveOn.mockResolvedValueOnce(true);
            const { component } = await started([sampleChannel]);
            accountFull.holds.mockReturnValue(true);
            const asked = xtreamStore.constructStreamUrl.mock.calls.length;

            component.onInlinePlaybackFailed('network-error');
            await settle();
            expect(accountFull.confirmStart).toHaveBeenCalledTimes(1);
            expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(
                asked + 1
            );
            expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
                sampleChannel
            );
            expect([...component['liveStartingIds']()]).toEqual([
                KEY(sampleChannel),
            ]);
            component.onInlinePlaybackStarted(component.activePlayback()!);
            expect(component['liveStartingIds']().size).toBe(0);
        });

        // H26-5-1b: a stream cut by its server may come through the
        // player's own recovery, not a failure; the backup it moves to is
        // the same start.
        it('keeps it when the player’s own recovery moves the start to the address that answers', async () => {
            streamFailover.moveOn.mockResolvedValueOnce(true);
            const { component } = await started([sampleChannel]);
            accountFull.holds.mockReturnValue(true);
            const asked = xtreamStore.constructStreamUrl.mock.calls.length;

            component.onInlinePlaybackReconnecting();
            await settle();
            expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(
                asked + 1
            );
            expect([...component['liveStartingIds']()]).toEqual([
                KEY(sampleChannel),
            ]);
            component.onInlinePlaybackStarted(component.activePlayback()!);
            expect(component['liveStartingIds']().size).toBe(0);
        });

        it('leaves the mark to the backup already starting when the old stream’s failure is answered late', async () => {
            let failure!: (moved: boolean) => void;
            streamFailover.moveOn
                .mockResolvedValueOnce(true)
                .mockReturnValueOnce(
                    new Promise<boolean>((r) => (failure = r))
                );
            const { component } = await started([sampleChannel]);
            accountFull.holds.mockReturnValue(true);

            component.onInlinePlaybackReconnecting();
            component.onInlinePlaybackFailed('network-error');
            await settle();
            const backup = component.activePlayback();
            failure(false);
            await settle();
            expect(component.activePlayback()).toBe(backup);
            expect([...component['liveStartingIds']()]).toEqual([
                KEY(sampleChannel),
            ]);
        });

        // The player closed by a path that leaves the mark (another guide
        // owner): no picture nor failure will ever come to drop it.
        it('drops it at the answer when no player is left', async () => {
            let answer!: (moved: boolean) => void;
            streamFailover.moveOn.mockReturnValueOnce(
                new Promise<boolean>((r) => (answer = r))
            );
            const { component } = await started([sampleChannel, twin]);
            component.onInlinePlaybackFailed('network-error');
            component['panelPlayback'].set(null);
            expect(component.activePlayback()).toBeNull();

            answer(false);
            await settle();
            expect(component['liveStartingIds']().size).toBe(0);
            expect(xtreamStore.constructStreamUrl).not.toHaveBeenLastCalledWith(
                twin,
                undefined,
                false
            );
        });

        // Its fall at the top is gone: an answer that never comes right (a
        // throw in the account's addresses) must not leave it turning.
        it('drops it when the account’s answer fails', async () => {
            streamFailover.moveOn.mockRejectedValueOnce(new Error('addresses'));
            const { component } = await started([sampleChannel, twin]);
            component.onInlinePlaybackFailed('network-error');
            await settle();
            expect(component['liveStartingIds']().size).toBe(0);
        });

        it('J4: drops it once no other address answers and no twin is left', async () => {
            const { component } = await started([sampleChannel]);

            component.onInlinePlaybackFailed('network-error');
            await settle();
            expect(component['liveStartingIds']().size).toBe(0);
        });

        it('J5: drops it when the twin fails too and nothing is left', async () => {
            const { component } = await started([sampleChannel, twin]);
            component.onInlinePlaybackFailed('network-error');
            await settle();
            expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
                twin,
                undefined,
                false
            );
            expect([...component['liveStartingIds']()]).toEqual([
                KEY(sampleChannel),
            ]);

            component.onInlinePlaybackFailed('network-error');
            await settle();
            expect(component['liveStartingIds']().size).toBe(0);
        });

        it('J6: a late answer leaves a newer click its mark', async () => {
            let answer!: (moved: boolean) => void;
            streamFailover.moveOn.mockReturnValueOnce(
                new Promise<boolean>((r) => (answer = r))
            );
            const { component, next } = await started([sampleChannel]);
            component.onInlinePlaybackFailed('network-error');
            accountFull.confirmStart.mockReturnValueOnce(
                new Promise<boolean>(() => undefined)
            );

            component.playLive(next, true);
            expect([...component['liveStartingIds']()]).toEqual([KEY(next)]);
            answer(false);
            await settle();
            expect([...component['liveStartingIds']()]).toEqual([KEY(next)]);
        });

        it('J6: an address that answers late neither starts the old channel nor takes a newer click’s mark', async () => {
            let answer!: (moved: boolean) => void;
            streamFailover.moveOn.mockReturnValueOnce(
                new Promise<boolean>((r) => (answer = r))
            );
            const { component, next } = await started([sampleChannel]);
            component.onInlinePlaybackFailed('network-error');
            accountFull.confirmStart.mockReturnValueOnce(
                new Promise<boolean>(() => undefined)
            );
            component.playLive(next, true);
            const asked = xtreamStore.constructStreamUrl.mock.calls.length;

            answer(true);
            await settle();
            expect([...component['liveStartingIds']()]).toEqual([KEY(next)]);
            expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(asked);
        });

        it('J6: a late answer after the stop, or once Direct is left, puts nothing back', async () => {
            let answer!: (moved: boolean) => void;
            streamFailover.moveOn.mockReturnValueOnce(
                new Promise<boolean>((r) => (answer = r))
            );
            const { component } = await started([sampleChannel]);
            component.onInlinePlaybackFailed('network-error');

            component['stopInlinePlayback']();
            expect(component['liveStartingIds']().size).toBe(0);
            const asked = xtreamStore.constructStreamUrl.mock.calls.length;
            answer(true);
            await settle();
            expect(component['liveStartingIds']().size).toBe(0);
            expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(asked);

            let left!: (moved: boolean) => void;
            streamFailover.moveOn.mockReturnValueOnce(
                new Promise<boolean>((r) => (left = r))
            );
            component.playLive(sampleChannel, true);
            await settle();
            expect(component['liveStartingIds']().size).toBe(1);
            component.onInlinePlaybackFailed('network-error');
            component.ngOnDestroy();
            const before = xtreamStore.constructStreamUrl.mock.calls.length;
            left(true);
            await settle();
            expect(component['liveStartingIds']().size).toBe(0);
            expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(
                before
            );
        });

        it('J7: drops it at once on a DRM error, and during a catch-up programme', async () => {
            const { component } = await started([sampleChannel, twin]);

            component.onInlinePlaybackFailed('drm-or-encryption');
            expect(component['liveStartingIds']().size).toBe(0);

            component.playLive(sampleChannel, true);
            await settle();
            expect(component['liveStartingIds']().size).toBe(1);
            component['panelCatchupProgram'].set({
                title: 'Journal',
            } as EpgProgram);
            component.onInlinePlaybackFailed('network-error');
            expect(component['liveStartingIds']().size).toBe(0);
        });

        it('never puts a mark up when a failure comes after a zap that had none', async () => {
            const { component } = open();
            emptyList.set([sampleChannel, twin]);
            component.playLive(sampleChannel, true);
            expect(component['liveStartingIds']().size).toBe(0);

            component.onInlinePlaybackFailed('network-error');
            await settle();
            expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
                twin,
                undefined,
                false
            );
            expect(component['liveStartingIds']().size).toBe(0);
        });
    });
});
