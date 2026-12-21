import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { ContentHeroComponent } from '@iptvnator/ui/components';
import { VodDetailsRouteComponent } from './vod-details-route.component';
import {
    configureVodDetailsRouteTestBed,
    createVodDetailsRouteStubs,
    resetVodDetailsRouteStubs,
    silenceRouteLogging,
} from './vod-details-route.harness';

/**
 * H26 4-8 (27 Nov 2026): under Electron a film's list row carries neither a
 * backdrop nor a year, so the head drawn from the list (C141 a) waited for
 * the provider's detail for both. Its own row — what a detail opened before
 * kept — fills them while the detail is on its way, without holding the head.
 */
describe('VodDetailsRouteComponent — its own row under Electron (H26 4-8)', () => {
    let fixture: ComponentFixture<VodDetailsRouteComponent>;
    let restoreLogging: (() => void) | undefined;
    const stubs = createVodDetailsRouteStubs();
    const lookup = jest.fn();

    beforeEach(async () => {
        restoreLogging = silenceRouteLogging();
        resetVodDetailsRouteStubs(stubs);
        lookup.mockReset();
        lookup.mockResolvedValue({
            xtream_id: 650020,
            backdrop_url: 'kept-backdrop.jpg',
            release_year: 2026,
        });
        stubs.currentPlaylist.set({ id: 'playlist-1' });
        stubs.vodStreamsPlaylistId.set('playlist-1');
        stubs.vodStreams.set([
            {
                xtream_id: 650020,
                title: 'The Odyssey',
                rating: '7.4',
                poster_url: 'list-poster.jpg',
            } as never,
        ]);
        await configureVodDetailsRouteTestBed(stubs, [
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsXtreamSqliteDataSource: true },
            },
            {
                provide: XTREAM_DATA_SOURCE,
                useValue: { getContentByXtreamId: lookup },
            },
        ]);
        fixture = TestBed.createComponent(VodDetailsRouteComponent);
    });

    afterEach(() => {
        fixture?.destroy();
        restoreLogging?.();
    });

    const host = () => fixture.nativeElement as HTMLElement;
    const hero = () =>
        fixture.debugElement.query(By.directive(ContentHeroComponent))
            .componentInstance as ContentHeroComponent;
    const year = () =>
        host().querySelector('[data-test-id="detail-year"]')?.textContent ??
        null;
    const settle = async (until: () => boolean) => {
        for (let attempt = 0; attempt < 30 && !until(); attempt += 1) {
            fixture.detectChanges();
            await new Promise<void>((resolve) => setTimeout(resolve));
        }
    };

    it('draws the list at once, then takes the backdrop and year its row kept', async () => {
        fixture.detectChanges();

        // Nothing waited on the row: the list's head is there already.
        expect(hero().pending()).toBe(true);
        expect(host().querySelector('.details__title')?.textContent).toContain(
            'The Odyssey'
        );
        expect(hero().shownPosterUrl()).toBe('list-poster.jpg');

        await settle(() => !!hero().backdropUrl());

        expect(hero().backdropUrl()).toBe('kept-backdrop.jpg');
        expect(year()).toContain('2026');
        expect(hero().pending()).toBe(true);
        expect(lookup).toHaveBeenCalledTimes(1);
        expect(lookup).toHaveBeenCalledWith(650020, 'playlist-1', 'movie');
    });

    it('reads no row once the detail is there', async () => {
        stubs.selectedItem.set({
            info: {
                name: 'The Odyssey',
                movie_image: 'cover.jpg',
                releasedate: '2026-07-17',
                backdrop_path: ['detail-backdrop.jpg'],
            },
            movie_data: { stream_id: 650020, name: 'The Odyssey' },
        } as never);
        fixture.detectChanges();
        await settle(() => false);

        expect(lookup).not.toHaveBeenCalled();
        expect(hero().backdropUrl()).toBe('detail-backdrop.jpg');
    });
});
