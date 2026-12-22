import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { EpgSourceSettingsService, SettingsStore } from '@iptvnator/services';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    otherChannel,
    sampleChannel,
    StubPortalChannelsListComponent,
    StubWebPlayerViewComponent,
} from './live-stream-layout-stubs.spec-data';

// 3R-LIVE-RECLIC-RECHARGE-GUIDE-F2 (la 2, 14 Dec 2026; chosen at night, B):
// a click on the tile already playing does what the guide's click on it does
// (`XtreamTuneRequests.bindGuide`) — before, the stream reopened at the
// provider and the guide emptied, then came back on « now ».
describe('Direct: a click on the tile already playing (3R-LIVE-RECLIC)', () => {
    const { accountFull, emptyList, restoreElectron, xtreamStore } =
        setupLiveStreamLayoutNativeFixture();

    afterEach(restoreElectron);

    // Each its own name: under one name they would be twins (idea 3).
    const channelsInCategory = () =>
        [101, 102].map((id) =>
            otherChannel({ ...sampleChannel, category_id: 1 }, id)
        );

    function playing() {
        const channels = channelsInCategory();
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        const component = fixture.componentInstance;
        emptyList.set(channels);
        xtreamStore.selectedItem.set(channels[0]);
        fixture.detectChanges();
        component.playLive(channels[0], true, channels);
        fixture.detectChanges();
        const player = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;
        const list = fixture.debugElement.query(
            By.directive(StubPortalChannelsListComponent)
        ).componentInstance as StubPortalChannelsListComponent;
        const playback = component.activePlayback();
        if (!playback) throw new Error('Missing playback');
        xtreamStore.constructStreamUrl.mockClear();
        xtreamStore.setSelectedCategory.mockClear();
        return { fixture, component, player, list, playback, channels };
    }

    it('starts nothing again on a click or Enter on the tile playing well', () => {
        const { fixture, component, player, list, playback, channels } =
            playing();

        list.playClicked.emit({ ...channels[0] });
        list.playbackRequested.emit({ ...channels[0] });
        component.onLiveRootItemClick({ ...channels[0] });
        fixture.detectChanges();

        // The same playback object: the player keeps its stream; no URL is
        // built again, so the store's guide is not emptied
        // (`constructStreamUrl` → `loadEpg`) and no pass is noted.
        expect(component.activePlayback()).toBe(playback);
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
        // Asked whether it failed (it did not): nothing more.
        expect(player.retryFailedPlayback).toHaveBeenCalledTimes(3);
        // The list on the left still follows the channel's category.
        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(1);
    });

    it('tries a failed player again, without building its stream again', () => {
        const { component, player, list, playback, channels } = playing();
        player.retryFailedPlayback.mockReturnValueOnce(true);

        list.playClicked.emit(channels[0]);

        expect(player.retryFailedPlayback).toHaveBeenCalledTimes(1);
        expect(component.activePlayback()).toBe(playback);
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
    });

    // Its gesture kept (the night's choice): before, a click on the channel
    // paused, or its stream ended, started it again, back to live.
    function videoInPlayer(
        fixture: ReturnType<typeof playing>['fixture'],
        paused: boolean
    ): HTMLVideoElement {
        const host = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).nativeElement as HTMLElement;
        const video = document.createElement('video');
        Object.defineProperty(video, 'paused', { value: paused });
        host.appendChild(video);
        return video;
    }

    it('starts the channel paused again, back to live, as before', () => {
        const { fixture, component, list, playback, channels } = playing();
        videoInPlayer(fixture, true);

        list.playClicked.emit(channels[0]);

        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledWith(
            channels[0]
        );
        expect(component.activePlayback()).not.toBe(playback);
        expect(component['activeLiveItemId']()).toBe(101);
    });

    it('starts nothing again while its video plays (a relay: one of two)', () => {
        const { fixture, component, list, playback, channels } = playing();
        videoInPlayer(fixture, true);
        videoInPlayer(fixture, false);

        list.playClicked.emit(channels[0]);
        component.onLiveRootItemClick({ ...channels[0] });

        expect(component.activePlayback()).toBe(playback);
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
    });

    it('tries a failed player again, though its video stands paused', () => {
        const { fixture, component, player, list, playback, channels } =
            playing();
        videoInPlayer(fixture, true);
        player.retryFailedPlayback.mockReturnValueOnce(true);

        list.playClicked.emit(channels[0]);

        expect(player.retryFailedPlayback).toHaveBeenCalledTimes(1);
        expect(component.activePlayback()).toBe(playback);
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
    });

    it('drops a start still waiting for a place, as the guide does', async () => {
        const { component, list, playback, channels } = playing();
        accountFull.holds.mockReturnValue(false);
        let answer: (go: boolean) => void = () => undefined;
        accountFull.confirmStart.mockReturnValueOnce(
            new Promise<boolean>((resolve) => (answer = resolve))
        );

        list.playClicked.emit(channels[1]);
        expect(component['liveStartingIds']().has('102')).toBe(true);
        list.playClicked.emit(channels[0]);
        answer(true);
        await new Promise((resolve) => setTimeout(resolve));

        expect(component.activePlayback()).toBe(playback);
        expect(component['activeLiveItemId']()).toBe(101);
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
        expect(component['liveStartingIds']().size).toBe(0);
    });

    it('starts another channel, as before', () => {
        const { component, list, playback, channels } = playing();

        list.playClicked.emit(channels[1]);

        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledWith(
            channels[1]
        );
        expect(component.activePlayback()).not.toBe(playback);
        expect(component['activeLiveItemId']()).toBe(102);
    });

    it('starts the channel’s copy in another category, as before', () => {
        const { component, list, playback, channels } = playing();
        const copy = { ...channels[0], category_id: 2 };

        list.playClicked.emit(copy);

        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledWith(copy);
        expect(component.activePlayback()).not.toBe(playback);
    });

    it('brings a catch-up programme back to the channel live, as before', () => {
        const { component, list, playback, channels } = playing();
        component['panelCatchupProgram'].set({
            start: '2026-04-04T10:00:00.000Z',
            stop: '2026-04-04T11:00:00.000Z',
            channel: 'channel-101',
            title: 'Programme',
        } as unknown as EpgProgram);

        list.playClicked.emit(channels[0]);

        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledWith(
            channels[0]
        );
        expect(component.activePlayback()).not.toBe(playback);
        expect(component.activeCatchupProgram()).toBeNull();
    });

    it('starts the channel again when the selection went elsewhere, as before', () => {
        const { component, list, playback, channels } = playing();
        xtreamStore.selectedItem.set(channels[1]);

        list.playClicked.emit(channels[0]);

        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledWith(
            channels[0]
        );
        expect(component.activePlayback()).not.toBe(playback);
    });

    // That click was the only way to see a guide source added or removed in
    // the settings (xtream-epg.e2e.ts, « removes uploaded guide data »): the
    // guide of the channel playing now follows them by itself.
    it('reads the playing channel’s guide again when its sources change, the stream left alone', () => {
        const { component, playback } = playing();
        xtreamStore.loadEpg.mockClear();

        TestBed.inject(EpgSourceSettingsService).changed$.next();

        expect(xtreamStore.loadEpg).toHaveBeenCalledTimes(1);
        expect(xtreamStore.loadEpg).toHaveBeenCalledWith(undefined);
        expect(component.activePlayback()).toBe(playback);
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
    });

    // 3R-GUIDE-SOURCE-AJOUTEE-CHAINE-QUI-JOUE-F4: the change comes at the
    // save, the programmes at the import's end.
    it('reads the playing channel’s guide again at an import’s end while it is empty, the stream left alone', () => {
        const { component, playback } = playing();
        const sources = TestBed.inject(EpgSourceSettingsService);
        xtreamStore.epgItems.set([]);
        xtreamStore.loadEpg.mockClear();

        sources.imported$.next('https://example.com/guide.xml');
        expect(xtreamStore.loadEpg).toHaveBeenCalledTimes(1);
        expect(component.activePlayback()).toBe(playback);
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();

        // A guide shown stays, unless the uploaded one goes first.
        xtreamStore.epgItems.set([{ id: '1' } as never]);
        sources.imported$.next('https://example.com/guide.xml');
        expect(xtreamStore.loadEpg).toHaveBeenCalledTimes(1);

        Object.assign(TestBed.inject(SettingsStore), {
            preferUploadedEpgOverXtream: () => true,
        });
        sources.imported$.next('https://example.com/guide.xml');
        expect(xtreamStore.loadEpg).toHaveBeenCalledTimes(2);
    });

    it('reads no guide on a change of its sources with nothing playing', () => {
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        emptyList.set(channelsInCategory());
        fixture.detectChanges();
        xtreamStore.loadEpg.mockClear();

        TestBed.inject(EpgSourceSettingsService).changed$.next();

        expect(xtreamStore.loadEpg).not.toHaveBeenCalled();
    });

    it('starts the channel again once its player was stopped, as before', () => {
        const { component, channels } = playing();
        component['stopInlinePlayback']();

        component.onLiveTileClick(channels[0]);

        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledWith(
            channels[0]
        );
        expect(component.activePlayback()).not.toBeNull();
    });
});
