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
});
