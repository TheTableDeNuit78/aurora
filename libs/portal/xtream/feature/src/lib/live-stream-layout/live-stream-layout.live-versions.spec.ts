import { getDebugNode, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NetworkStatusService } from '@iptvnator/services';
import { PlayingStreamsService } from '@iptvnator/ui/playback';
import { injectLiveChannelVersions } from './live-channel-versions';
import { eachRowItsLine } from './live-lines.test-fixture';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import {
    playlist,
    sampleChannel,
    type StubPortalChannelsListComponent,
    StubWebPlayerViewComponent,
} from './live-stream-layout-stubs.spec-data';
import { XtreamSeenQualityService } from './xtream-seen-quality.service';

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
    category_id: 1,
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
        streamFailover,
        xtreamStore,
    } = setupLiveStreamLayoutNativeFixture();

    afterEach(() => {
        restoreElectron();
        xtreamStore.selectItemsFromSelectedCategory.mockReturnValue([]);
        xtreamStore.getCategoriesBySelectedType.set([
            { category_id: 1, category_name: 'News' },
        ]);
    });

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

        // Picked in the menu, the channel's own, which failed, is tried
        // again; the version that took over, picked, is the channel now: its
        // tile and its title say it (idea 44).
        xtreamStore.selectedItem.set(france2);
        component.chooseLiveVersion({ line: france2, row: france2 });
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(france2.xtream_id)
        );
        component.playLive(france2, true);
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(france2Hd.xtream_id)
        );
        component.chooseLiveVersion({ line: france2, row: france2Hd });
        expect(component['activeGuideItem']()).toBe(france2Hd);
        expect(component.activePlayback()).toEqual(
            expect.objectContaining({
                streamUrl: urlOf(france2Hd.xtream_id),
                title: 'FR - FRANCE 2 HD',
            })
        );
        localStorage.removeItem('aurora-live-versions');
    });

    // Idea 44: the menu says one version for one very same name.
    it('goes on when the version picked is the copy that took over, under the same name', () => {
        const twin = { ...france2, xtream_id: 102 };
        xtreamStore.liveLines.mockReturnValue(
            eachRowItsLine({
                oneLine: signal(true),
                optionsOf: () => [{ row: france2, quality: 'FHD', name: null }],
            })
        );
        knownToFail(france2.xtream_id);
        knownToPlay(twin.xtream_id);
        const { component } = open([france2, twin, tf1]);
        component.playLive(france2, true);
        xtreamStore.selectedItem.set(france2);
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(twin.xtream_id)
        );

        xtreamStore.constructStreamUrl.mockClear();
        component.chooseLiveVersion({ line: france2, row: france2 });
        component.playVersion(france2.xtream_id);
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();
        localStorage.removeItem('aurora-live-versions');
        xtreamStore.liveLines.mockImplementation(() => eachRowItsLine());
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

        // Handed over by another screen, the Accueil say: that version too.
        window.history.replaceState(
            { openXtreamLiveItemId: belgian.xtream_id },
            ''
        );
        const handed = open([belgian, france2, france2Hd]).component;
        window.history.replaceState({}, '');
        expect(handed['activeGuideItem']()).toBe(belgian);
        expect(handed.activePlayback()?.streamUrl).toBe(
            urlOf(france2Hd.xtream_id)
        );
    });

    // Idea 44: « FHD ▾ » on the channel's line and « Version » in the player.
    it('plays the version he picks itself, even one that just failed, and keeps the line’s category open', () => {
        localStorage.removeItem('aurora-live-versions');
        const fhd = { ...france2, category_id: 1 };
        const hd = { ...france2Hd, category_id: 2 };
        xtreamStore.getCategoriesBySelectedType.set([
            { category_id: 1, category_name: 'FRANCE' },
            { category_id: 2, category_name: 'FRANCE HD' },
        ]);
        const browsed = signal<unknown[]>([hd, tf1]);
        xtreamStore.selectItemsFromSelectedCategory.mockImplementation(() =>
            browsed()
        );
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
        expect(
            JSON.parse(localStorage.getItem('aurora-live-versions') ?? 'null')
        ).toEqual([
            ['fr|france 2', 'fr - france 2 hd'],
            { channel: 'fr|france 2', at: expect.any(Number) },
        ]);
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

        // Another category open meanwhile: ⏮ ⏭ go on from the version picked
        // in the player, and that list stays, as after a zap.
        const zapped = () => component.channelNavigation.remoteChannels();
        expect(zapped()).toEqual([hd, tf1]);
        browsed.set([belgian]);
        xtreamStore.setSelectedCategory.mockClear();
        component.playVersion(fhd.xtream_id);
        expect(zapped()).toEqual([fhd, tf1]);
        expect(xtreamStore.setSelectedCategory).not.toHaveBeenCalled();
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(fhd.xtream_id)
        );
        expect(shown()[0]).toEqual([fhd.xtream_id, 'FHD', true]);

        // The version playing, picked again: its stream goes on. « Version »
        // lists the account's first row of a name, here a copy of it.
        xtreamStore.selectedItem.set(fhd);
        const copy = { ...fhd, xtream_id: 102 };
        xtreamStore.liveLines.mockReturnValue(
            eachRowItsLine({
                oneLine: signal(true),
                optionsOf: () => [{ row: copy, quality: 'FHD', name: null }],
            })
        );
        xtreamStore.constructStreamUrl.mockClear();
        component.playVersion(copy.xtream_id);
        component.chooseLiveVersion({ line: fhd, row: fhd });
        expect(xtreamStore.constructStreamUrl).not.toHaveBeenCalled();

        // Picked on a line a search found, the HD not among its results: the
        // category of that line stays, never the HD's own.
        browsed.set([fhd, tf1]);
        component.chooseLiveVersion({ line: fhd, row: hd });
        expect(component.activePlayback()?.streamUrl).toBe(urlOf(hd.xtream_id));
        expect(xtreamStore.setSelectedCategory.mock.calls).toEqual([[1]]);

        // DEFAUT-VERSION-CHOISIE-ROUVRE-AUTRE-CATEGORIE (25 Dec 2026): from
        // « Tout », its tile, which says the HD since, is clicked again. The
        // category of its line opens, stopped then playing, not the HD's.
        const uhd = { ...hd, xtream_id: 221, name: 'FR - FRANCE 2 UHD' };
        const kept = () =>
            localStorage.getItem('aurora-live-versions')?.includes('2 hd');
        xtreamStore.liveLines.mockReturnValue(
            eachRowItsLine({
                oneLine: signal(true),
                homeOf: <T>(row: T) =>
                    ((row as unknown) === hd && kept() ? fhd : row) as T,
                rowsOf: <T>() => [fhd, hd, uhd] as unknown as readonly T[],
            })
        );
        const opened = (act: () => void) => {
            xtreamStore.setSelectedCategory.mockClear();
            act();
            return xtreamStore.setSelectedCategory.mock.calls;
        };
        knownToPlay(hd.xtream_id);
        browsed.set([]);
        xtreamStore.selectedCategoryId.set(null);
        component['stopInlinePlayback']();
        expect(opened(() => component.onLiveRootItemClick(hd))).toEqual([[1]]);
        const playing = component.activePlayback();
        expect(playing?.streamUrl).toBe(urlOf(hd.xtream_id));
        xtreamStore.selectedItem.set(hd);
        expect(opened(() => component.onLiveRootItemClick(hd))).toEqual([[1]]);
        expect(component.activePlayback()).toBe(playing);
        // Its own category, open: it stays.
        xtreamStore.selectedCategoryId.set(2);
        expect(opened(() => component.onLiveRootItemClick(hd))).toEqual([[2]]);
        // Another version picked on that tile: still the category of its line.
        // DEFAUT-VERSION-SOUS-UN-MOT-LISTE-VIDE (25 Dec 2026): under a word
        // too, when it finds that version, chosen by then; « uhd » does not
        // find the HD, whose tile opens the category of what it found.
        xtreamStore.selectedCategoryId.set(null);
        const word = jest
            .spyOn(
                component.channelNavigation as unknown as { query(): string },
                'query'
            )
            .mockReturnValue('uhd');
        expect(opened(() => component.onLiveRootItemClick(hd))).toEqual([[2]]);
        expect(
            opened(() => component.chooseLiveVersion({ line: hd, row: uhd }))
        ).toEqual([[1]]);
        word.mockRestore();
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(uhd.xtream_id)
        );
        xtreamStore.selectedCategoryId.set(1);

        // Picked in the list over the picture: ⏮ ⏭ go on in what its own word
        // found, the version picked in its line, not in the category. The HD
        // plays, and its line says so until the other one starts: ⏭ went back
        // to it (DEFAUT-SUIVANTE-APRES-VERSION-PLEIN-ECRAN, 25 Dec 2026).
        xtreamStore.selectedItem.set(hd);
        const panel = component['fullscreenChannelPanelTemplate']();
        const view = panel?.createEmbeddedView({
            searchTerm: signal('france'),
        } as never);
        view?.detectChanges();
        const list: StubPortalChannelsListComponent = getDebugNode(
            view?.rootNodes.find((node) => node instanceof HTMLElement)
        )?.componentInstance;
        Object.defineProperty(list, 'filteredChannels', {
            value: () => [tf1, hd],
        });
        list.versionChosen.emit({ line: hd, row: fhd });
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(fhd.xtream_id)
        );
        expect(zapped()).toEqual([tf1, fhd]);
        view?.destroy();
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

    // 3R-DIRECT-EN-PAUSE-REPART-SEUL-F8: it would speak behind a locked PC.
    // DEFAUT-VERSION-PART-COMPTE-PLEIN (25 Dec 2026): somebody else has the
    // account's place, and another version, or address, would cut them.
    it.each([
        ['pausedByAurora', 'network-error'],
        ['accountFull', 'network-error'],
        ['accountFull', 'unsupported-codec'],
    ] as const)('hands it to none under %s (%s)', async (says, code) => {
        const { fixture, component } = open([belgian, france2Hd]);
        component.playLive(belgian, true);
        fixture.detectChanges();
        const player = component['inlinePlayer']();
        if (!player) throw new Error('No player on screen.');
        jest.spyOn(player, says).mockReturnValue(true);

        component.onInlinePlaybackFailed(code);
        await settle();

        expect(streamFailover.moveOn).not.toHaveBeenCalled();
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(belgian.xtream_id)
        );
        expect(component['liveStartingFor']).toBeNull();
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
        // Its name says « HD », its picture 1080p (idea 50).
        fixture.detectChanges();
        const video = document.createElement('video');
        Object.defineProperties(video, {
            videoWidth: { value: 1920 },
            videoHeight: { value: 1080 },
            paused: { value: false },
        });
        fixture.debugElement
            .query(By.directive(StubWebPlayerViewComponent))
            .nativeElement.append(video);

        component.onInlinePlaybackStarted(playback);
        fixture.detectChanges();

        const seen = TestBed.inject(XtreamSeenQualityService);
        expect(startOf(france2Hd.xtream_id)).toBe(true);
        expect(seen.of(playlist.id, france2Hd.xtream_id)?.quality).toBe(
            '1080p'
        );
        expect(component.seenQualityText(france2Hd.xtream_id)).toBe('1080p');
        // France 2 FHD's own stream never played.
        expect(startOf(france2.xtream_id)).toBe(false);
        expect(seen.of(playlist.id, france2.xtream_id)).toBeNull();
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
        xtreamStore.selectItemsFromSelectedCategory.mockReturnValue([
            france2,
            france2Hd,
            tf1,
        ]);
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
        // What `askListAhead` reads as the button goes down
        // (5-CHAINE-VERSIONS-DES-L-APPUI-F5).
        expect(
            choices.map(
                (choice) =>
                    (choice.nativeElement as HTMLElement).dataset['liveChannel']
            )
        ).toEqual(
            [france2Hd, belgian, african].map((row) => String(row.xtream_id))
        );
        // DEFAUT-BARRE-VERSION-SOUS-UN-MOT-LISTE-VIDE (25 Dec 2026): « fhd »,
        // still typed, found the channel that failed, not Belgium’s: its
        // category would empty the list he searched, which stays.
        const word = jest
            .spyOn(
                component.channelNavigation as unknown as { query(): string },
                'query'
            )
            .mockReturnValue('fhd');
        xtreamStore.setSelectedCategory.mockClear();
        choices[1].nativeElement.click();
        fixture.detectChanges();
        expect(xtreamStore.setSelectedCategory).not.toHaveBeenCalled();
        word.mockRestore();

        // Another country is another channel, maybe: it plays as itself.
        expect(component['activeGuideItem']()).toBe(belgian);
        expect(component.activePlayback()?.streamUrl).toBe(
            urlOf(belgian.xtream_id)
        );
        expect(bar(fixture)).toEqual([]);

        // ⏮ ⏭ go on from the place of the channel that failed; a version
        // already on their list keeps its own.
        const zapped = () => component.channelNavigation.remoteChannels();
        expect(zapped()).toEqual([belgian, france2Hd, tf1]);
        component.playLiveVersion(france2Hd);
        expect(zapped()).toEqual([belgian, france2Hd, tf1]);
        // No word typed: its category opens, as before.
        expect(xtreamStore.setSelectedCategory.mock.calls).toEqual([[1]]);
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
