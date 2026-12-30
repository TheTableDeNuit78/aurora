import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { EpgQueueService } from '@iptvnator/portal/xtream/data-access';
import type { EpgItem } from '@iptvnator/shared/interfaces';
import { PLAYER_CHANNEL_ZAP } from '@iptvnator/ui/playback';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    otherChannel,
    playlist,
    sampleChannel,
    StubWebPlayerViewComponent,
} from './live-stream-layout-stubs.spec-data';
import { XtreamEpgGuideSourceService } from './xtream-epg-guide-source.service';
import { XtreamLiveChannelRecall } from './xtream-live-channel-recall';

describe('Xtream live playback in the app', () => {
    const {
        emptyList,
        onChannelChange,
        onRemoteControlCommand,
        restoreElectron,
        updateRemoteControlStatus,
        xtreamStore,
    } = setupLiveStreamLayoutNativeFixture();

    afterEach(restoreElectron);

    it.each(['serverUrl', 'username', 'password'] as const)(
        'replaces inline playback when the same playlist changes %s',
        (field) => {
            const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
            const component = fixture.componentInstance;
            const channel = { ...sampleChannel, category_id: 1 };
            emptyList.set([channel]);
            xtreamStore.selectedItem.set(channel);
            fixture.detectChanges();
            component.playLive(channel, true);
            const previous = component.activePlayback();
            if (!previous) throw new Error('Missing original playback');
            component.guide.open();
            fixture.detectChanges();
            const source = fixture.debugElement.injector.get(
                XtreamEpgGuideSourceService
            );

            xtreamStore.currentPlaylist.set({ ...playlist });
            fixture.detectChanges();
            expect(component.activePlayback()).toBe(previous);
            expect(component.guide.isOpen()).toBe(true);

            const next = {
                ...channel,
                epg_channel_id: 'synthetic-replacement',
            };
            const nextUrl =
                'https://updated.example.test/synthetic-replacement.ts';
            xtreamStore.currentPlaylist.set({
                ...playlist,
                [field]:
                    field === 'serverUrl'
                        ? 'https://updated.example.test'
                        : 'synthetic-replacement',
            });
            emptyList.set([next]);
            xtreamStore.selectedItem.set(next);
            expect(component.activePlayback()).toBeNull();
            expect(component.guideNowPlayingChannel()).toBe('');
            expect(component.guideNowPlayingProgram()).toBeNull();

            xtreamStore.constructStreamUrl.mockReturnValueOnce(nextUrl);
            const confirmed = jest.fn();
            source.activate(String(next.xtream_id), null, undefined, confirmed);
            const playback = component.activePlayback();
            if (!playback) throw new Error('Missing replacement playback');
            expect(playback.streamUrl).toBe(nextUrl);
            component.onInlinePlaybackStarted(previous);
            expect(confirmed).not.toHaveBeenCalled();
            component.onInlinePlaybackStarted(playback);
            expect(confirmed).toHaveBeenCalledTimes(1);

            xtreamStore.currentPlaylist.set({ ...playlist });
            fixture.detectChanges();
            expect(component.activePlayback()).toBeNull();
            expect(component.guide.isOpen()).toBe(false);
        }
    );

    // 3R-LECTEURS-P18F-2-3: Direct plays in the app; 3R-TELECOMMANDE-SUPPRIMER-F5
    // (Hugo #1018: « La télécommande, supprime-la »): and no remote control
    // hears of it, nor steers it, from the first frame to the last.
    it('plays in the app, and neither listens to a remote control nor tells one what plays', () => {
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        const component = fixture.componentInstance;
        const playing = { ...sampleChannel, category_id: 1 };
        emptyList.set([playing]);
        xtreamStore.selectedItem.set(playing);
        fixture.detectChanges();
        component.playLive(playing, true);
        fixture.detectChanges();

        expect(component.activeStreamUrl()).not.toBe('');
        expect(
            fixture.debugElement.query(By.directive(StubWebPlayerViewComponent))
        ).not.toBeNull();
        expect(xtreamStore.openPlayer).not.toHaveBeenCalled();
        fixture.destroy();

        expect(updateRemoteControlStatus).not.toHaveBeenCalled();
        expect(onChannelChange).not.toHaveBeenCalled();
        expect(onRemoteControlCommand).not.toHaveBeenCalled();
    });

    // C151 (Hugo, 27 Nov 2026 at 02:12: « passer à la prochaine chaîne »;
    // 02:21: « Quand j'appuie sur le bouton, oui, il doit aller à la chaîne
    // d'avant »).
    describe('the keyboard’s « suivant » and « précédent » (C151)', () => {
        const tuneOnly = xtreamStore.constructStreamUrl.getMockImplementation();
        afterEach(() => {
            if (tuneOnly)
                xtreamStore.constructStreamUrl.mockImplementation(tuneOnly);
        });

        function playingInList(count = 3) {
            // As the real store does (`with-player.feature.ts`): what it tunes
            // becomes the selection, which the next key starts from.
            xtreamStore.constructStreamUrl.mockImplementation(
                (...args: unknown[]) => {
                    const [item, , select = true] = args;
                    if (select) xtreamStore.selectedItem.set(item);
                    return tuneOnly?.() ?? '';
                }
            );
            const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
            const component = fixture.componentInstance;
            // Each its own name: under one name they would be twins (idea 3).
            const channels = Array.from({ length: count }, (_, index) =>
                otherChannel({ ...sampleChannel, category_id: 1 }, 101 + index)
            );
            emptyList.set(channels);
            xtreamStore.selectedItem.set(channels[0]);
            fixture.detectChanges();
            component.playLive(channels[0], true, channels);
            fixture.detectChanges();
            return { fixture, component };
        }
        const tuned = () => {
            const calls = xtreamStore.constructStreamUrl.mock
                .calls as unknown[][];
            const item = calls[calls.length - 1]?.[0] as
                { xtream_id?: number } | undefined;
            return item?.xtream_id;
        };

        it('gives the player the list it zaps through', () => {
            const { fixture, component } = playingInList();

            expect(fixture.debugElement.injector.get(PLAYER_CHANNEL_ZAP)).toBe(
                component
            );
        });

        it('tunes the next channel of the list and the one before, round at its ends', () => {
            const { fixture, component } = playingInList();

            // 4.25 (C720 A): named to the finger before it lifts, with what is
            // on there when it was heard; no stream asked for it.
            const queue = fixture.debugElement.injector.get(EpgQueueService);
            const now = Math.floor(Date.now() / 1000);
            const journal = {
                title: 'Journal de 20 h',
                start_timestamp: String(now - 600),
                stop_timestamp: String(now + 600),
            } as EpgItem;
            const heard = jest
                .spyOn(queue, 'getCached')
                .mockImplementation((id) => (id === 102 ? [journal] : null));
            const calls = xtreamStore.constructStreamUrl.mock.calls.length;
            expect(component.zapTarget('next')).toEqual({
                name: 'Channel 102',
                programme: 'Journal de 20 h',
            });
            expect(component.zapTarget('previous')).toEqual({
                name: 'Channel 103',
                programme: null,
            });
            expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(calls);
            heard.mockRestore();

            expect(component.canZap()).toBe(true);
            expect(component.zapChannel('next')).toBe(true);
            expect(tuned()).toBe(102);
            expect(component.zapChannel('next')).toBe(true);
            expect(tuned()).toBe(103);
            expect(component.zapChannel('next')).toBe(true);
            expect(tuned()).toBe(101);
            expect(component.zapChannel('previous')).toBe(true);
            expect(tuned()).toBe(103);
            expect(component.zapChannel('previous')).toBe(true);
            expect(tuned()).toBe(102);
        });

        // DEFAUT-CHAINE-SUIVANTE-EN-RAFALE-F6.
        it('pressed in a row, leaves ⌫ the channel he watched', () => {
            const { fixture, component } = playingInList(5);
            const recall = fixture.debugElement.injector.get(
                XtreamLiveChannelRecall
            );

            component.zapChannel('next', false);
            component.zapChannel('next', true);
            component.zapChannel('next', true);
            expect(tuned()).toBe(104);
            expect(recall.previousId()).toBe(101);
        });

        it('tunes nothing, and retries nothing, with a single channel', () => {
            const { fixture, component } = playingInList(1);
            const player = fixture.debugElement.query(
                By.directive(StubWebPlayerViewComponent)
            ).componentInstance as StubWebPlayerViewComponent;
            const calls = xtreamStore.constructStreamUrl.mock.calls.length;

            expect(component.canZap()).toBe(false);
            expect(component.zapTarget('next')).toBeNull();
            expect(component.zapChannel('next')).toBe(false);
            expect(component.zapChannel('previous')).toBe(false);
            expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(calls);
            expect(player.retryFailedPlayback).not.toHaveBeenCalled();
        });

        it('leaves a replay its 15 s, as films and series keep theirs', async () => {
            const { component } = playingInList();
            await component.onProgramActivated({
                type: 'timeshift',
                program: {
                    start: '2026-04-04T10:00:00.000Z',
                    stop: '2026-04-04T11:00:00.000Z',
                    channel: 'channel-101',
                    title: 'Archived Show',
                    desc: null,
                    category: null,
                    startTimestamp: 1775296800,
                    stopTimestamp: 1775300400,
                },
            });
            expect(component.activePlayback()?.isLive).toBe(false);
            expect(component.canZap()).toBe(false);
            expect(component.zapTarget('next')).toBeNull();
            const calls = xtreamStore.constructStreamUrl.mock.calls.length;

            expect(component.zapChannel('next')).toBe(false);
            expect(component.zapChannel('previous')).toBe(false);
            expect(xtreamStore.constructStreamUrl).toHaveBeenCalledTimes(calls);
        });
    });
});
