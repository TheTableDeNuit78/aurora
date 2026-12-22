import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    epgItem,
    sampleChannel,
    StubWebPlayerViewComponent,
    otherChannel,
} from './live-stream-layout-stubs.spec-data';
import { XtreamEpgGuideSourceService } from './xtream-epg-guide-source.service';
import { XtreamLiveChannelNavigationService } from './xtream-live-channel-navigation.service';

// 3R-LECTEURS-P18F-2-3: the MPV/VLC ownership cases left with MPV/VLC;
// what stays is the app's own playback owning its guide tunes.
describe('LiveStreamLayoutComponent external playlist ownership', () => {
    const {
        emptyList,
        epgItems,
        onChannelChange,
        restoreElectron,
        xtreamStore,
    } = setupLiveStreamLayoutNativeFixture();

    afterEach(restoreElectron);

    it('commits an inline guide tune only once its own stream starts', () => {
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        const component = fixture.componentInstance;
        component.playLive(sampleChannel);
        const previous = component.activePlayback();
        if (!previous) throw new Error('Missing first playback');
        const commit = jest.fn();
        component.playLive(
            otherChannel(sampleChannel, 102),
            true,
            undefined,
            false,
            commit
        );
        fixture.detectChanges();
        const player = fixture.debugElement.query(
            By.directive(StubWebPlayerViewComponent)
        ).componentInstance as StubWebPlayerViewComponent;
        expect(commit).not.toHaveBeenCalled();
        player.playbackStarted.emit(previous);
        expect(commit).not.toHaveBeenCalled();
        const current = component.activePlayback();
        if (!current) throw new Error('Missing replacement playback');
        player.playbackStarted.emit(current);
        player.playbackStarted.emit(current);
        expect(commit).toHaveBeenCalledTimes(1);
    });

    // 3R-LECTEURS-P18F-2-3: once run for the app's player and for MPV/VLC;
    // the app's own is the only one left.
    it('switches EPG copies without restarting playback', () => {
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        const component = fixture.componentInstance;
        fixture.detectChanges();
        const playing = {
            ...sampleChannel,
            category_id: 1,
            epg_channel_id: 'synthetic.first',
        };
        const copy = {
            ...playing,
            category_id: 2,
            epg_channel_id: 'synthetic.copy',
        };
        const hidden = { ...otherChannel(playing, 102), category_id: 3 };
        const categories = xtreamStore.getCategoriesBySelectedType();
        const visible = [
            ...categories,
            { category_id: 2, category_name: 'Synthetic Copy Group' },
        ];
        const all = [
            ...visible,
            { category_id: 3, category_name: 'Synthetic Queue Group' },
        ];
        xtreamStore.getCategoriesBySelectedType.set(all);
        try {
            emptyList.set([playing, copy, hidden]);
            component.playLive(playing, true, [playing, hidden]);
            const playback = component.activePlayback()!;
            component.guide.open();
            fixture.detectChanges();
            const source = fixture.debugElement.injector.get(
                XtreamEpgGuideSourceService
            );
            const navigation = fixture.debugElement.injector.get(
                XtreamLiveChannelNavigationService
            );
            xtreamStore.getCategoriesBySelectedType.set(visible);
            fixture.detectChanges();
            expect(navigation.remoteChannels()).toEqual([playing]);
            expect(source.activeChannelId()).toBe('101');
            source.setScope('2');
            expect(source.activeChannelId()).toBeNull();
            source.activate('101');
            fixture.detectChanges();
            expect(source.activeChannelId()).toBe('101');
            expect(source.playingItem()).toBe(copy);
            expect(component.activePlayback()).toBe(playback);
            expect(xtreamStore.setSelectedItem).toHaveBeenLastCalledWith(copy);
            xtreamStore.getCategoriesBySelectedType.set(all);
            expect(navigation.remoteChannels()).toEqual([copy, hidden]);
        } finally {
            xtreamStore.getCategoriesBySelectedType.set(categories);
        }
    });

    it('returns to live when tuning within a one-channel archive queue', async () => {
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        const component = fixture.componentInstance;
        const channel = { ...sampleChannel, category_id: 1 };
        emptyList.set([channel]);
        xtreamStore.selectedItem.set(channel);
        epgItems.set([epgItem('Synthetic Archive', 0, 1)]);
        fixture.detectChanges();
        component.playLive(channel, true, [channel]);
        fixture.detectChanges();
        await component.onProgramActivated({
            type: 'timeshift',
            program: component.controlledEpgPrograms()[0],
        });
        fixture.detectChanges();
        expect(component.activeStreamUrl()).toBe(
            'https://example.com/timeshift.ts'
        );
        const calls = xtreamStore.constructStreamUrl.mock.calls.length;
        onChannelChange.mock.lastCall?.[0]({ direction: 'up' });
        fixture.detectChanges();
        expect(component.activeStreamUrl()).toBe('https://example.com/live.ts');
        onChannelChange.mock.lastCall?.[0]({ direction: 'down' });
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(calls + 1);
    });
});
