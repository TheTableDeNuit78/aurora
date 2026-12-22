import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    StubWebPlayerViewComponent,
    playlist,
    sampleChannel,
} from './live-stream-layout-stubs.spec-data';

/** Lets the `.then` after `moveOn` run. */
const settle = async () => {
    for (let i = 0; i < 3; i++) await Promise.resolve();
};

const urlOf = (id: number) => `https://example.com/${id}.ts`;
const twin = { ...sampleChannel, xtream_id: 111 };
const third = { ...sampleChannel, xtream_id: 121, name: 'channel  101' };
const other = { ...sampleChannel, xtream_id: 131, name: 'Channel 102' };

// Idea 3 (Hugo, 22 Nov 2026 at 14:56; the old Direct's D303): a channel
// whose stream stops hands over, by itself, to another stream its provider
// sends under the same name.
describe('Direct hands a stopped channel to its twin', () => {
    const {
        emptyList,
        mutedLive,
        mutedTitles,
        restoreElectron,
        streamFailover,
        xtreamStore,
    } = setupLiveStreamLayoutNativeFixture();

    afterEach(restoreElectron);

    function playing(rows: readonly unknown[]) {
        emptyList.set([...rows]);
        xtreamStore.constructStreamUrl.mockImplementation(
            (...args: unknown[]) =>
                urlOf((args[0] as { xtream_id: number }).xtream_id)
        );
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance;
        component.playLive(sampleChannel, true);
        fixture.detectChanges();
        xtreamStore.constructStreamUrl.mockClear();
        xtreamStore.addRecentItem.mockClear();
        xtreamStore.setSelectedItem.mockClear();
        xtreamStore.loadEpg.mockClear();
        mutedTitles.probeTitle.mockClear();
        const fail = async () => {
            component.onInlinePlaybackFailed('network-error');
            await settle();
        };
        return { fixture, component, fail };
    }

    it('plays the twin’s stream under the channel, once no other address answers', async () => {
        const { fixture, component } = playing([sampleChannel, other, twin]);
        const player = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;

        player.playbackFailed.emit('network-error');
        await settle();

        expect(streamFailover.moveOn).toHaveBeenCalledWith(
            expect.objectContaining({ id: playlist.id }),
            urlOf(sampleChannel.xtream_id)
        );
        expect(component.activePlayback()).toEqual(
            expect.objectContaining({
                streamUrl: urlOf(twin.xtream_id),
                title: sampleChannel.name,
                isLive: true,
            })
        );
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(1);
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledWith(
            twin,
            undefined,
            false
        );
        // Same tile, same guide, no second history entry.
        expect(component['activeGuideItem']()).toBe(sampleChannel);
        expect(xtreamStore.setSelectedItem).not.toHaveBeenCalled();
        expect(xtreamStore.loadEpg).not.toHaveBeenCalled();
        expect(xtreamStore.addRecentItem).not.toHaveBeenCalled();
        // The channel itself may still play: its provider is not asked yet.
        expect(mutedTitles.probeTitle).not.toHaveBeenCalled();
    });

    it('tries each twin once, then leaves the player its error and asks the provider', async () => {
        const { component, fail } = playing([sampleChannel, twin, third]);

        await fail();
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(twin.xtream_id)
        );
        await fail();
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(third.xtream_id)
        );
        await fail();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(third.xtream_id)
        );
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(2);
        expect(mutedTitles.probeTitle).toHaveBeenCalledTimes(1);
        // C236 a (30 Nov 2026): the verdict goes to the stream it was read
        // on — the last twin's —, never to the channel clicked: a twin that
        // plays no longer lifts the channel's own ⚠, a dead twin never puts
        // one on it.
        expect(mutedTitles.probeTitle).toHaveBeenCalledWith(
            'live',
            playlist.id,
            third.xtream_id,
            urlOf(third.xtream_id),
            expect.anything(),
            // S2-1: a 407 asks the account whether the refusal is the channel's.
            { fresh: true, confirmRefusal: expect.any(Function) }
        );
    });

    it('leaves out a twin known to send nothing', async () => {
        mutedLive.set(new Set([twin.xtream_id]));
        const { component, fail } = playing([sampleChannel, twin, third]);

        await fail();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(third.xtream_id)
        );
    });

    it('lets an address of the account that answers go first', async () => {
        streamFailover.moveOn.mockResolvedValue(true);
        const { component, fail } = playing([sampleChannel, twin]);

        await fail();

        expect(xtreamStore.constructStreamUrl).toHaveBeenLastCalledWith(
            sampleChannel
        );
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(sampleChannel.xtream_id)
        );
    });

    it('tries the twins again when the channel is started again', async () => {
        const { component, fail } = playing([sampleChannel, twin]);

        await fail();
        component.playLive(sampleChannel, true);
        await fail();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(twin.xtream_id)
        );
    });

    it('keeps the player’s own error for a channel without twin, as before', async () => {
        const { component, fail } = playing([sampleChannel, other]);

        await fail();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(sampleChannel.xtream_id)
        );
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
        expect(mutedTitles.probeTitle).toHaveBeenCalledTimes(1);
    });

    it('never hands over after a codec error, during a catch-up or once another channel is chosen', async () => {
        const { component, fail } = playing([sampleChannel, twin, other]);

        component.onInlinePlaybackFailed('unsupported-codec');
        await settle();
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();

        component['panelCatchupProgram'].set({
            title: 'Journal',
        } as EpgProgram);
        await fail();
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
        component['panelCatchupProgram'].set(null);

        let answer: (moved: boolean) => void = () => undefined;
        streamFailover.moveOn.mockReturnValueOnce(
            new Promise<boolean>((resolve) => (answer = resolve))
        );
        component.onInlinePlaybackFailed('network-error');
        component.playLive(other, true);
        answer(false);
        await settle();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(other.xtream_id)
        );
    });

    // 3R-JUMELLES-MORTES-WARN (the 5th window, 5 Dec 2026, case
    // jumelle-1209 in the exe): both versions of Hugo's « PPV 132 » answered
    // and sent nothing; the second alone took its ⚠, the tile — which shows
    // the first — none, and each click lost 22 s again.
    describe('3R-JUMELLES-MORTES-WARN: each dead version takes its ⚠', () => {
        const deadVerdict = (id: number) =>
            ['live', playlist.id, id, true] as const;
        const answered = (id: number) =>
            TestBed.inject(PlayingStreamsService).answered(urlOf(id));
        /** The fresh ask waits: the provider still counts the failed player. */
        const askWaits = () =>
            mutedTitles.probeTitle.mockReturnValue(
                new Promise<boolean | null>(() => undefined)
            );

        it('gives the versions tried before theirs once none is left', async () => {
            const { component, fail } = playing([sampleChannel, twin]);
            askWaits();

            answered(sampleChannel.xtream_id);
            await fail();
            // A twin is left: the channel may still play, no ⚠ yet.
            expect(component.activePlayback()?.streamUrl).toBe(
                urlOf(twin.xtream_id)
            );
            expect(mutedTitles.recordVerdict).not.toHaveBeenCalled();

            answered(twin.xtream_id);
            await fail();

            expect(mutedTitles.recordVerdict).toHaveBeenCalledTimes(2);
            expect(mutedTitles.recordVerdict).toHaveBeenCalledWith(
                ...deadVerdict(sampleChannel.xtream_id)
            );
            expect(mutedTitles.recordVerdict).toHaveBeenCalledWith(
                ...deadVerdict(twin.xtream_id)
            );
        });

        it('gives one to a version tried before even when the last sent no answer', async () => {
            const { fail } = playing([sampleChannel, twin]);
            askWaits();

            answered(sampleChannel.xtream_id);
            await fail();
            await fail();

            expect(mutedTitles.recordVerdict).toHaveBeenCalledTimes(1);
            expect(mutedTitles.recordVerdict).toHaveBeenCalledWith(
                ...deadVerdict(sampleChannel.xtream_id)
            );
        });

        it('none to a version that sent no answer (a 407 or nothing)', async () => {
            const { fail } = playing([sampleChannel, twin]);
            askWaits();

            await fail();
            answered(twin.xtream_id);
            await fail();

            expect(mutedTitles.recordVerdict).toHaveBeenCalledTimes(1);
            expect(mutedTitles.recordVerdict).toHaveBeenCalledWith(
                ...deadVerdict(twin.xtream_id)
            );
        });

        it('none when another address of the account takes over', async () => {
            const { fail } = playing([sampleChannel, twin]);
            askWaits();

            answered(sampleChannel.xtream_id);
            await fail();
            streamFailover.moveOn.mockResolvedValueOnce(true);
            answered(twin.xtream_id);
            await fail();

            expect(mutedTitles.recordVerdict).not.toHaveBeenCalled();
        });

        it('forgets what it read once the channel is started again', async () => {
            const { component, fail } = playing([sampleChannel, twin]);
            askWaits();

            answered(sampleChannel.xtream_id);
            await fail();
            component.playLive(sampleChannel, true);
            // 3 s on: that answer is no longer this failure's (as in the exe).
            const later = Date.now() + 3_000;
            const clock = jest.spyOn(Date, 'now').mockReturnValue(later);
            try {
                await fail();
                answered(twin.xtream_id);
                await fail();
            } finally {
                clock.mockRestore();
            }

            expect(mutedTitles.recordVerdict).toHaveBeenCalledTimes(1);
            expect(mutedTitles.recordVerdict).toHaveBeenCalledWith(
                ...deadVerdict(twin.xtream_id)
            );
        });
    });
});
