import {
    Component,
    input,
    output,
    ChangeDetectionStrategy,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { createStalkerVodItem } from '@iptvnator/shared/interfaces';
import { VodDetailsComponent } from '@iptvnator/ui/playback';
import { StalkerDetailSimilar } from '../stalker-detail-similar';
import { StalkerSeriesViewComponent } from '../stalker-series-view/stalker-series-view.component';
import { StalkerInlineDetailComponent } from './stalker-inline-detail.component';

@Component({
    selector: 'app-vod-details',
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
class StubVodDetailsComponent {
    readonly playbackSessionKey = input.required<string>();
    readonly item = input.required<unknown>();
    readonly providerOnly = input(false);
    readonly isFavorite = input(false);
    readonly playbackPosition = input<number | null>(null);
    readonly playbackDurationSeconds = input<number | null>(null);
    readonly sourceLabel = input<string | null>(null);
    readonly inlinePlayback = input<unknown>(null);
    readonly externalPlayback = input<unknown>(null);
    readonly isWatched = input(false);
    readonly watchedToggleBusy = input(false);
    readonly watchedToggleReady = input(true);
    readonly playbackStartPending = input(false);
    readonly playClicked = output<unknown>();
    readonly resumeClicked = output<unknown>();
    readonly favoriteToggled = output<unknown>();
    readonly watchedToggled = output<{ item: unknown; watched: boolean }>();
    readonly backClicked = output<void>();
    readonly hearInlineTime = input<
        ((event: { currentTime: number; duration: number }) => void) | null
    >(null);
    readonly inlinePlaybackClosed = output<void>();
    readonly externalPlayRequested = output<unknown>();
    readonly resetProgressRequested = output<unknown>();
    readonly streamUrlCopied = output<void>();
    readonly inlineExternalFallbackRequested = output<unknown>();
}

@Component({
    selector: 'app-stalker-series-view',
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
class StubStalkerSeriesViewComponent {
    readonly vodWithSeries = input<unknown>(null);
    readonly providerOnly = input(false);
    readonly backClicked = output<void>();
}

// C441 A: built in a beforeEach, not at collection (Stryker ties to a test only
// the code run between its start and its end).
let VOD_ITEM: ReturnType<typeof createStalkerVodItem>;
beforeEach(() => {
    VOD_ITEM = createStalkerVodItem(
        {
            id: '42',
            cmd: '/media/42',
            info: {
                name: 'Movie',
                movie_image: '',
                description: '',
                actors: '',
                director: '',
                releasedate: '',
                genre: '',
                rating_imdb: '',
                rating_kinopoisk: '',
            },
        },
        'stalker-1'
    );
});

describe('StalkerInlineDetailComponent provider presentation', () => {
    let fixture: ComponentFixture<StalkerInlineDetailComponent>;
    let bindSimilar: jest.SpyInstance;

    beforeEach(async () => {
        bindSimilar = jest.spyOn(StalkerDetailSimilar.prototype, 'bind');
        await TestBed.configureTestingModule({
            imports: [StalkerInlineDetailComponent],
        })
            .overrideComponent(StalkerInlineDetailComponent, {
                remove: {
                    imports: [StalkerSeriesViewComponent, VodDetailsComponent],
                },
                add: {
                    imports: [
                        StubStalkerSeriesViewComponent,
                        StubVodDetailsComponent,
                    ],
                },
            })
            .compileComponents();
        fixture = TestBed.createComponent(StalkerInlineDetailComponent);
        fixture.componentRef.setInput('providerOnly', true);
        fixture.componentRef.setInput(
            'playbackSessionKey',
            'collection-owned-vod-key'
        );
    });

    afterEach(() => {
        fixture.destroy();
        bindSimilar.mockRestore();
    });

    it('includes the live search return position when opening a recommendation', () => {
        const [bindings] = bindSimilar.mock.calls[0] as Parameters<
            StalkerDetailSimilar['bind']
        >;
        const origin = {
            playlistId: 'stalker-1',
            catalog: 'vod',
            item: { id: '42' },
        } as const;
        expect(bindings.origin?.(origin)).toBeNull();

        fixture.componentRef.setInput('vodDetailsItem', VOD_ITEM);
        const search = { scrollTop: 320, pagingId: 14 };
        fixture.componentRef.setInput('similarSearchReturn', () => search);
        expect(bindings.playlistId()).toBe(VOD_ITEM.playlistId);
        expect(bindings.origin?.(origin)).toEqual({ ...origin, search });
    });

    it('passes provider-only mode to regular VOD details', async () => {
        fixture.componentRef.setInput('categoryId', 'vod');
        fixture.componentRef.setInput('vodDetailsItem', VOD_ITEM);
        await fixture.whenStable();

        const child = fixture.debugElement.query(
            By.directive(StubVodDetailsComponent)
        ).componentInstance as StubVodDetailsComponent;
        expect(child.providerOnly()).toBe(true);
        expect(child.playbackSessionKey()).toBe('collection-owned-vod-key');
    });

    it('relays the watched state and toggle of regular VOD details', async () => {
        fixture.componentRef.setInput('categoryId', 'vod');
        fixture.componentRef.setInput('vodDetailsItem', VOD_ITEM);
        fixture.componentRef.setInput('isWatched', true);
        fixture.componentRef.setInput('watchedToggleBusy', true);
        fixture.componentRef.setInput('watchedToggleReady', false);
        fixture.componentRef.setInput('playbackStartPending', true);
        const watchedToggled = jest.fn();
        fixture.componentInstance.watchedToggled.subscribe(watchedToggled);
        const hearInlineTime = jest.fn();
        fixture.componentRef.setInput('hearInlineTime', hearInlineTime);
        await fixture.whenStable();

        const child = fixture.debugElement.query(
            By.directive(StubVodDetailsComponent)
        ).componentInstance as StubVodDetailsComponent;
        expect(child.isWatched()).toBe(true);
        expect(child.watchedToggleBusy()).toBe(true);
        expect(child.watchedToggleReady()).toBe(false);
        expect(child.playbackStartPending()).toBe(true);
        expect(child.hearInlineTime()).toBe(hearInlineTime);

        child.watchedToggled.emit({ item: VOD_ITEM, watched: false });

        expect(watchedToggled).toHaveBeenCalledWith({
            item: VOD_ITEM,
            watched: false,
        });
    });

    // 3R-LECTEURS-P18F-2-3: the movie plays in the app only — the sheet's
    // MPV/VLC requests are neither fed a session nor relayed to the host.
    it('relays no MPV/VLC request from the movie sheet', async () => {
        fixture.componentRef.setInput('categoryId', 'vod');
        fixture.componentRef.setInput('vodDetailsItem', VOD_ITEM);
        await fixture.whenStable();

        const child = fixture.debugElement.query(
            By.directive(StubVodDetailsComponent)
        ).componentInstance as StubVodDetailsComponent;
        expect(child.externalPlayback()).toBeNull();
        expect('externalPlayback' in fixture.componentInstance).toBe(false);
        expect('externalPlayRequested' in fixture.componentInstance).toBe(
            false
        );
        expect(
            'inlineExternalFallbackRequested' in fixture.componentInstance
        ).toBe(false);
    });

    it.each([
        ['embedded VOD series', 'vod', { id: '42', series: [1] }, false],
        ['Ministra VOD series', 'vod', { id: '42' }, true],
        ['regular series', 'series', { id: '42' }, false],
    ] as const)(
        'passes provider-only mode to %s details',
        async (_label, categoryId, seriesItem, isSeries) => {
            fixture.componentRef.setInput('categoryId', categoryId);
            fixture.componentRef.setInput('seriesItem', seriesItem);
            fixture.componentRef.setInput('isSeries', isSeries);
            await fixture.whenStable();

            const child = fixture.debugElement.query(
                By.directive(StubStalkerSeriesViewComponent)
            ).componentInstance as StubStalkerSeriesViewComponent;
            expect(child.providerOnly()).toBe(true);
        }
    );
});
