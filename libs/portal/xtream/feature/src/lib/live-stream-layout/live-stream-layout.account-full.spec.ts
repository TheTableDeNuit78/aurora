import { TestBed } from '@angular/core/testing';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import { sampleChannel } from './live-stream-layout-stubs.spec-data';

/** Lets the `.then` after `confirmStart` run. */
const settle = async () => {
    for (let i = 0; i < 3; i++) await Promise.resolve();
};

describe('Direct asks « Compte plein » before the first start on an account', () => {
    const { accountFull, emptyList, restoreElectron, xtreamStore } =
        setupLiveStreamLayoutNativeFixture();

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
        return { component: fixture.componentInstance, next };
    }

    it('zaps at once, without asking, while a player of this app reads this account', () => {
        const { component } = open();

        component.playLive(sampleChannel, true);

        expect(accountFull.confirmStart).not.toHaveBeenCalled();
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(1);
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
            })
        );
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
        expect(xtreamStore.addRecentItem).not.toHaveBeenCalled();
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

    // 3R-SONDE-ATTENTE-VISIBLE: while the start waits on the provider (or on
    // our own probe giving its place back, up to 32 s), the clicked channel's
    // card shows it starts. The grid reads it as it reads the muted ids.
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

    it('clears the starting channel once it starts, or on an error', async () => {
        accountFull.holds.mockReturnValue(false);
        accountFull.confirmStart.mockResolvedValueOnce(true);
        const { component } = open();
        component.playLive(sampleChannel, true);
        await settle();
        expect(component['liveStartingIds']().size).toBe(0);
        accountFull.confirmStart.mockRejectedValueOnce(new Error('offline'));
        component.playLive(sampleChannel, true);
        await settle();
        expect(component['liveStartingIds']().size).toBe(0);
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
});
