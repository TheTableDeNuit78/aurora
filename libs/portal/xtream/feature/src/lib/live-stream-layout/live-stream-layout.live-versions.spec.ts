import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NetworkStatusService } from '@iptvnator/services';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import { injectLiveChannelVersions } from './live-channel-versions';
import { eachRowItsLine } from './live-lines.test-fixture';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import { sampleChannel } from './live-stream-layout-stubs.spec-data';

/** Lets the `.then` after `moveOn` run. */
const settle = async () => {
    for (let i = 0; i < 3; i++) await Promise.resolve();
};

const urlOf = (id: number) => `https://example.com/${id}.ts`;
const channel = (xtream_id: number, name: string, epg_channel_id?: string) => ({
    ...sampleChannel,
    xtream_id,
    name,
    epg_channel_id,
});
// Hugo's provider's names (a copy of his base, read only, 30 Nov 2026).
const france2 = channel(101, 'FR - FRANCE 2 FHD ◉', 'France2.fr');
const france2Hevc = channel(201, 'FR - FRANCE 2 HEVC', 'France2.fr');
const france2Hd = channel(211, 'FR - FRANCE 2 HD', 'France2.fr');
const belgian = channel(301, 'BE - FRANCE 2 HD', 'France2.fr');
const african = channel(311, 'AF - FRANCE 2');
const tf1 = channel(401, 'FR - TF1 HD');

// C235 b and C236 a (Hugo, 30 Nov 2026 at 17:59, 18:07 and 18:12): one
// channel's versions — its name without the country nor the quality. A
// channel that just failed, whose version in its own country played, starts
// it in its place; another country is only offered.
describe('Direct plays the version that plays, for a channel that just failed', () => {
    const {
        emptyList,
        knownToFail,
        knownToPlay,
        restoreElectron,
        startOf,
        xtreamStore,
    } = setupLiveStreamLayoutNativeFixture();

    afterEach(restoreElectron);

    function open(rows: readonly unknown[]) {
        emptyList.set([...rows]);
        // « Tout », as the real store gives it.
        xtreamStore.liveRootContent.mockReturnValue([...rows]);
        xtreamStore.constructStreamUrl.mockImplementation(
            (...args: unknown[]) =>
                urlOf((args[0] as { xtream_id: number }).xtream_id)
        );
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        return { fixture, component: fixture.componentInstance };
    }

    const bar = (fixture: ComponentFixture<LiveStreamLayoutComponent>) =>
        fixture.debugElement
            .queryAll(By.css('[data-test-id="live-version-choice"]'))
            .map((button) =>
                (button.nativeElement as HTMLElement).textContent?.trim()
            );

    it('starts the version of its own country that played, under the channel’s tile', () => {
        knownToFail(france2.xtream_id, france2Hevc.xtream_id);
        knownToPlay(france2Hd.xtream_id, belgian.xtream_id);
        const { fixture, component } = open([
            france2,
            belgian,
            france2Hevc,
            france2Hd,
            tf1,
        ]);

        component.playLive(france2, true);
        fixture.detectChanges();

        expect(component.activePlayback()).toEqual(
            expect.objectContaining({
                streamUrl: urlOf(france2Hd.xtream_id),
                title: 'FR - FRANCE 2 FHD',
                isLive: true,
            })
        );
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledWith(
            france2Hd,
            undefined,
            false
        );
        // Its tile, its guide, its name: the channel's.
        expect(component['activeGuideItem']()).toBe(france2);
        expect(xtreamStore.constructStreamUrl).toHaveBeenCalledWith(france2);
        // It plays: no bar.
        expect(bar(fixture)).toEqual([]);
    });

    it('starts France’s version on its guide for a Belgian channel that just failed, under the channel’s tile (C330 b)', () => {
        knownToFail(belgian.xtream_id);
        knownToPlay(france2Hd.xtream_id);
        const { fixture, component } = open([belgian, france2, france2Hd]);
        component.playLive(belgian, true);
        fixture.detectChanges();

        expect(component.activePlayback()).toEqual(
            expect.objectContaining({
                streamUrl: urlOf(france2Hd.xtream_id),
                title: 'BE - FRANCE 2 HD',
                isLive: true,
            })
        );
        expect(component['activeGuideItem']()).toBe(belgian);
        expect(bar(fixture)).toEqual([]);
    });

    // Idea 44: « FHD ▾ » on the channel's line and « Version » in the player.
    it('plays the version he picks itself, even one that just failed, and keeps the line’s category open', () => {
        localStorage.removeItem('aurora-live-versions');
        const fhd = { ...france2, category_id: 1 };
        const hd = { ...france2Hd, category_id: 2 };
        xtreamStore.liveLines.mockReturnValue(
            eachRowItsLine({
                oneLine: signal(true),
                optionsOf: () => [
                    { row: fhd, quality: 'FHD', name: null },
                    { row: hd, quality: 'HD', name: null },
                ],
                starredOf: <T>(row: T) =>
                    ((row as unknown) === fhd ? hd : row) as T,
                guideLenderOf: (row) => (row === fhd ? hd : null),
            })
        );
        knownToFail(hd.xtream_id);
        knownToPlay(fhd.xtream_id);
        const { component } = open([fhd, hd, tf1]);
        // The header counts the guide its line shows, lent by the HD.
        expect(component.liveHeaderChannels()).toEqual([hd, hd, tf1]);

        component.chooseLiveVersion({ line: fhd, row: hd });
        expect(component.activePlayback()?.streamUrl).toBe(urlOf(hd.xtream_id));
        // Filed in another category: the one of its line stays.
        expect(xtreamStore.setSelectedCategory).not.toHaveBeenCalledWith(2);
        expect(localStorage.getItem('aurora-live-versions')).toBe(
            JSON.stringify([['fr|france 2', 'fr - france 2 hd']])
        );
        const shown = () =>
            component
                .playerVersions()
                .map(({ id, quality, selected }) => [id, quality, selected]);
        expect(shown()).toEqual([
            [fhd.xtream_id, 'FHD', false],
            [hd.xtream_id, 'HD', true],
        ]);

        // The star of its line is the HD's: a click gives that one back.
        const toggle = jest
            .spyOn(component.liveRootFavorites, 'toggle')
            .mockReturnValue(undefined as never);
        component.channelVersions.toggleStar(fhd);
        expect(toggle).toHaveBeenCalledWith(hd);
        // The tile of the line shows that star too, no other tile does.
        const ids = signal<ReadonlySet<string>>(new Set(['211']));
        const { starredIds } = TestBed.runInInjectionContext(() =>
            injectLiveChannelVersions({ ids, toggle: jest.fn() }, () => [
                fhd,
                tf1,
            ])
        );
        expect([...(starredIds() ?? [])]).toEqual(['211', '101']);

        component.playVersion(fhd.xtream_id);
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(fhd.xtream_id)
        );
        expect(shown()[0]).toEqual([fhd.xtream_id, 'FHD', true]);
        localStorage.removeItem('aurora-live-versions');
        xtreamStore.liveLines.mockImplementation(() => eachRowItsLine());
    });

    it('hands a refused Belgian channel to France’s on its guide, under its tile (C330 b)', async () => {
        const { fixture, component } = open([belgian, france2Hd]);
        component.playLive(belgian, true);
        fixture.detectChanges();

        component.onInlinePlaybackFailed('network-error');
        await settle();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(france2Hd.xtream_id)
        );
        expect(component['activeGuideItem']()).toBe(belgian);
        expect(startOf(belgian.xtream_id)).toBeNull();
    });

    it('gives what is read to the stream it was read on, never to the channel clicked', async () => {
        knownToFail(france2.xtream_id);
        const { fixture, component } = open([france2, france2Hd]);
        component.playLive(france2, true);
        fixture.detectChanges();
        component.onInlinePlaybackFailed('network-error');
        await settle();
        const playback = component.activePlayback();
        if (playback?.streamUrl !== urlOf(france2Hd.xtream_id))
            throw new Error('France 2 HD does not play.');

        component.onInlinePlaybackStarted(playback);

        expect(startOf(france2Hd.xtream_id)).toBe(true);
        // France 2 FHD's own stream never played.
        expect(startOf(france2.xtream_id)).toBe(false);
    });

    it('never starts a version that is not known to play, nor another country’s', () => {
        knownToFail(france2.xtream_id);
        // Belgium's played, France's HD was never started.
        knownToPlay(belgian.xtream_id);
        const { fixture, component } = open([france2, belgian, france2Hd]);

        component.playLive(france2, true);
        fixture.detectChanges();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(france2.xtream_id)
        );
    });

    it('plays a channel that did not fail as it did, its versions aside', () => {
        knownToPlay(france2Hd.xtream_id);
        const { fixture, component } = open([france2, france2Hd]);

        component.playLive(france2, true);
        fixture.detectChanges();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(france2.xtream_id)
        );
        expect(bar(fixture)).toEqual([]);
    });

    it('offers the other versions under the player while the stream playing is one that failed', () => {
        knownToFail(france2.xtream_id, france2Hevc.xtream_id);
        knownToPlay(belgian.xtream_id);
        const { fixture, component } = open([
            african,
            france2,
            france2Hevc,
            belgian,
            france2Hd,
            tf1,
        ]);

        component.playLive(france2, true);
        fixture.detectChanges();

        // Its own country first, then its guide's, then the others; never
        // one that failed too (HEVC), nor another channel (TF1).
        expect(bar(fixture)).toEqual([
            'FR - FRANCE 2 HD',
            'BE - FRANCE 2 HD',
            'AF - FRANCE 2',
        ]);

        const choices = fixture.debugElement.queryAll(
            By.css('[data-test-id="live-version-choice"]')
        );
        choices[1].nativeElement.click();
        fixture.detectChanges();

        // Another country is another channel, maybe: it plays as itself.
        expect(component['activeGuideItem']()).toBe(belgian);
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(belgian.xtream_id)
        );
        expect(bar(fixture)).toEqual([]);
    });

    it('shows the bar once the channel has failed', () => {
        const { fixture, component } = open([france2, belgian]);
        component.playLive(france2, true);
        fixture.detectChanges();
        expect(bar(fixture)).toEqual([]);

        knownToFail(france2.xtream_id);
        fixture.detectChanges();

        expect(bar(fixture)).toEqual(['BE - FRANCE 2 HD']);
    });

    it('offers no other version while there is no connection, and again once it is back', () => {
        const { fixture, component } = open([france2, belgian]);
        component.playLive(france2, true);
        knownToFail(france2.xtream_id);
        fixture.detectChanges();
        expect(bar(fixture)).toEqual(['BE - FRANCE 2 HD']);

        const online = jest.spyOn(window.navigator, 'onLine', 'get');
        try {
            online.mockReturnValue(false);
            TestBed.inject(NetworkStatusService).check();
            fixture.detectChanges();
            expect(bar(fixture)).toEqual([]);
        } finally {
            online.mockRestore();
        }
        TestBed.inject(NetworkStatusService).check();
        fixture.detectChanges();
        expect(bar(fixture)).toEqual(['BE - FRANCE 2 HD']);
    });

    it('tries a version in another codec after a codec error, the same name never', async () => {
        const hevc = channel(101, 'FR - M6 HEVC');
        const hevcTwin = channel(102, 'FR - M6 HEVC');
        const otherHevc = channel(103, 'FR - M6 H265');
        const fhd = channel(104, 'FR - M6 FHD');
        const { fixture, component } = open([hevc, hevcTwin, otherHevc, fhd]);
        component.playLive(hevc, true);
        fixture.detectChanges();

        component.onInlinePlaybackFailed('unsupported-codec');
        await settle();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(fhd.xtream_id)
        );
        expect(component['activeGuideItem']()).toBe(hevc);
        // The stream has bytes: only its picture does not decode here.
        expect(startOf(hevc.xtream_id)).toBeNull();

        // That one fails too: the HEVC one under another name, last.
        component.onInlinePlaybackFailed('unsupported-codec');
        await settle();
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(otherHevc.xtream_id)
        );

        // Nothing left: the player keeps its error.
        component.onInlinePlaybackFailed('unsupported-codec');
        await settle();
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(otherHevc.xtream_id)
        );
    });

    it('hands a stopped channel to its version of the same country once no twin is left', async () => {
        const { fixture, component } = open([france2, belgian, france2Hd]);
        component.playLive(france2, true);
        fixture.detectChanges();

        component.onInlinePlaybackFailed('network-error');
        await settle();

        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(france2Hd.xtream_id)
        );
        expect(component['activeGuideItem']()).toBe(france2);
        // A version was left: nothing is known of the channel yet.
        expect(startOf(france2.xtream_id)).toBeNull();

        // It is refused too: what is known of it, never of the channel.
        const streams = TestBed.inject(PlayingStreamsService);
        streams.begin(urlOf(france2Hd.xtream_id));
        streams.refused(urlOf(france2Hd.xtream_id), 404);
        component.onInlinePlaybackFailed('network-error');
        await settle();
        expect(startOf(france2Hd.xtream_id)).toBe(false);
        expect(startOf(france2.xtream_id)).toBeNull();
        // Belgium is never played in its place.
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(france2Hd.xtream_id)
        );
    });
});
