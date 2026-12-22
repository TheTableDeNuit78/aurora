import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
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
});
