import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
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
        knownToFail,
        restoreElectron,
        startOf,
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
        const fail = async () => {
            component.onInlinePlaybackFailed('network-error');
            await settle();
        };
        const player = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;
        return { fixture, component, fail, player };
    }

    it('plays the twin’s stream under the channel, once no other address answers', async () => {
        const { component, player } = playing([sampleChannel, other, twin]);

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
        // The channel itself may still play: nothing is known of it yet.
        expect(startOf(sampleChannel.xtream_id)).toBeNull();
    });

    it('tries each twin once, then leaves the player its error', async () => {
        const { component, fail } = playing([sampleChannel, twin, third]);

        await fail();
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(twin.xtream_id)
        );
        await fail();
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(third.xtream_id)
        );
        // Its server refuses this last one at its first request.
        const streams = TestBed.inject(PlayingStreamsService);
        streams.begin(urlOf(third.xtream_id));
        streams.refused(urlOf(third.xtream_id), 404);
        await fail();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(third.xtream_id)
        );
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(2);
        // C236 a (30 Nov 2026): what is read goes to the stream it was read
        // on — the last twin's —, never to the channel clicked.
        expect(startOf(third.xtream_id)).toBe(false);
        expect(startOf(sampleChannel.xtream_id)).toBeNull();
    });

    it('leaves out a twin that just failed', async () => {
        knownToFail(twin.xtream_id);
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
        expect(startOf(sampleChannel.xtream_id)).toBeNull();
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

    // DEFAUT-CHAINE-MUETTE-SANS-RELEVE (25 Dec 2026): a channel that sends
    // nothing is waited for less when another version of it may follow.
    it('tells the player whether another version may follow, always by the same function', async () => {
        const { fixture, component, fail, player } = playing([
            sampleChannel,
            twin,
            other,
        ]);
        const follows = player.anotherVersion();
        expect(follows?.()).toBe(true);

        // As its failure would be answered: nothing takes over here.
        player.pausedByAurora.mockReturnValue(true);
        expect(follows?.()).toBe(false);
        player.pausedByAurora.mockReturnValue(false);
        player.accountFull.mockReturnValue(true);
        expect(follows?.()).toBe(false);
        player.accountFull.mockReturnValue(false);
        component['panelCatchupProgram'].set({
            title: 'Journal',
        } as EpgProgram);
        expect(follows?.()).toBe(false);
        component['panelCatchupProgram'].set(null);
        expect(follows?.()).toBe(true);

        // The twin plays, and it is the last.
        await fail();
        fixture.detectChanges();
        expect(follows?.()).toBe(false);
        expect(player.anotherVersion()).toBe(follows);

        // A channel with a single version.
        component.playLive(other, true);
        expect(follows?.()).toBe(false);
    });

    // 3R-JUMELLES-MORTES-WARN (the 5th window, 5 Dec 2026, case
    // jumelle-1209 in the exe): both versions of Hugo's « PPV 132 » answered
    // and sent nothing; the second alone was known dead, and each click lost
    // 22 s again on the first.
    describe('3R-JUMELLES-MORTES-WARN: each dead version is known dead', () => {
        const answered = (id: number) =>
            TestBed.inject(PlayingStreamsService).answered(urlOf(id));
        /** Its player gave up waiting (DEFAUT-CHAINE-MUETTE-SANS-RELEVE). */
        const silent = (id: number) =>
            TestBed.inject(PlayingStreamsService).silences.note(urlOf(id), {
                hls: { failure: 'timeout' },
            } as PlaybackDiagnostic);
        const started = (component: LiveStreamLayoutComponent, id: number) => {
            const playback = component.activePlayback();
            if (playback?.streamUrl !== urlOf(id))
                throw new Error(`${id} does not play.`);
            component.onInlinePlaybackStarted(playback);
        };

        it('the versions tried before too, once none is left', async () => {
            const { component, fail } = playing([sampleChannel, twin]);

            answered(sampleChannel.xtream_id);
            await fail();
            // A twin is left: the channel may still play.
            expect(component.activePlayback()?.streamUrl).toBe(
                urlOf(twin.xtream_id)
            );
            expect(startOf(sampleChannel.xtream_id)).toBeNull();

            answered(twin.xtream_id);
            await fail();

            expect(startOf(sampleChannel.xtream_id)).toBe(false);
            expect(startOf(twin.xtream_id)).toBe(false);
        });

        it.each([
            ['answered', answered],
            ['silent', silent],
        ])(
            'the version tried before (%s), once its twin plays: the next click starts the twin at once',
            async (_, failed) => {
                const { component, fail } = playing([sampleChannel, twin]);

                failed(sampleChannel.xtream_id);
                await fail();
                expect(startOf(sampleChannel.xtream_id)).toBeNull();
                started(component, twin.xtream_id);

                expect(startOf(sampleChannel.xtream_id)).toBe(false);
                expect(startOf(twin.xtream_id)).toBe(true);

                component.playLive(sampleChannel, true);

                expect(component.activePlayback()?.streamUrl).toBe(
                    urlOf(twin.xtream_id)
                );
            }
        );

        it('never a version whose picture had come, silent since', async () => {
            const { component, fail } = playing([sampleChannel, twin]);

            started(component, sampleChannel.xtream_id);
            silent(sampleChannel.xtream_id);
            await fail();
            started(component, twin.xtream_id);

            expect(startOf(sampleChannel.xtream_id)).toBe(true);
        });

        it('a version tried before, even when the last sent no answer', async () => {
            const { fail } = playing([sampleChannel, twin]);

            answered(sampleChannel.xtream_id);
            await fail();
            silent(twin.xtream_id);
            await fail();

            expect(startOf(sampleChannel.xtream_id)).toBe(false);
            expect(startOf(twin.xtream_id)).toBeNull();
        });

        it('never a version that sent no answer (a 407 or nothing), while no other plays', async () => {
            const { fail } = playing([sampleChannel, twin, third]);

            await fail();
            // All silent: the provider is down, not each channel.
            silent(twin.xtream_id);
            await fail();
            answered(third.xtream_id);
            await fail();

            expect(startOf(sampleChannel.xtream_id)).toBeNull();
            expect(startOf(twin.xtream_id)).toBeNull();
            expect(startOf(third.xtream_id)).toBe(false);
        });

        it('none when another address of the account takes over', async () => {
            const { fail } = playing([sampleChannel, twin]);

            answered(sampleChannel.xtream_id);
            await fail();
            streamFailover.moveOn.mockResolvedValueOnce(true);
            answered(twin.xtream_id);
            await fail();

            expect(startOf(sampleChannel.xtream_id)).toBeNull();
            expect(startOf(twin.xtream_id)).toBeNull();
        });

        it('forgets what it read once the channel is started again', async () => {
            const { component, fail } = playing([sampleChannel, twin]);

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

            expect(startOf(sampleChannel.xtream_id)).toBeNull();
            expect(startOf(twin.xtream_id)).toBe(false);
        });
    });
});
