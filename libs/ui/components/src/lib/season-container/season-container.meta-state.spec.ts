import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { SeasonDownloadCoordinator } from '@iptvnator/portal/shared/data-access';
import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { DownloadsService } from '@iptvnator/services';
import { of } from 'rxjs';
import { SeasonContainerComponent } from './season-container.component';

// Loading skeleton and full rows of the season container (bare rows are no
// longer chosen: C140 a), decided from the episode data (see
// episode-meta-state.util.ts), and the name each row shows.

const SERIES_POSTER = 'https://img.test/series.jpg';

function createEpisode(
    id: number,
    info: Record<string, unknown> = {}
): XtreamSerieEpisode {
    return {
        id: String(id),
        episode_num: id,
        title: `Episode ${id}`,
        container_extension: 'mp4',
        info,
        custom_sid: '',
        added: '',
        season: 1,
        direct_source: '',
    } as XtreamSerieEpisode;
}

/** A Stalker-like season: every "still" is the series poster, no plots. */
const bareSeason = () => ({
    '1': [1, 2, 3].map((id) =>
        createEpisode(id, { movie_image: SERIES_POSTER })
    ),
});

describe('SeasonContainerComponent metadata state', () => {
    let fixture: ComponentFixture<SeasonContainerComponent>;
    let component: SeasonContainerComponent;
    let dialogOpen: jest.Mock;

    const setRequiredInputs = (
        seasons: Record<string, XtreamSerieEpisode[]>
    ) => {
        fixture.componentRef.setInput('seasons', seasons);
        fixture.componentRef.setInput('seriesId', 20);
        fixture.componentRef.setInput('playlistId', 'playlist-1');
    };
    const all = (selector: string): HTMLElement[] =>
        Array.from(fixture.nativeElement.querySelectorAll(selector));

    beforeEach(async () => {
        localStorage.clear();
        dialogOpen = jest.fn(() => ({ afterClosed: () => of(undefined) }));
        await TestBed.configureTestingModule({
            imports: [
                NoopAnimationsModule,
                SeasonContainerComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: DownloadsService,
                    useValue: {
                        isAvailable: signal(false),
                        hasAuthoritativeDownloadList: signal(false),
                        hasLoadedDownloads: signal(false),
                        downloads: signal([]),
                    },
                },
                { provide: MatDialog, useValue: { open: dialogOpen } },
                SeasonDownloadCoordinator,
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(SeasonContainerComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('seriesPosterUrl', SERIES_POSTER);
    });

    afterEach(() => localStorage.clear());

    // C140 a (Hugo, 25 Nov 2026): a season without stills or plots keeps the
    // old app's rows — each with its tile (the series poster, sharp, else
    // « 04 ») and 100px — instead of IPTVnator's bare 44px lines; the grid
    // form stays as it was.
    it('keeps full rows with the poster tile and the grid toggle for a season without stills or plots', () => {
        setRequiredInputs(bareSeason());
        fixture.detectChanges();

        expect(component.metaState()).toBe('full');
        expect(all('app-episode-item.episode-item--bare')).toHaveLength(0);
        expect(all('.episodes-list--bare')).toHaveLength(0);
        expect(all('.episode-item__thumb')).toHaveLength(3);
        const images = all('.episode-item__thumb img');
        expect(images.map((img) => img.getAttribute('src'))).toEqual([
            SERIES_POSTER,
            SERIES_POSTER,
            SERIES_POSTER,
        ]);
        expect(all('.view-toggle')).toHaveLength(1);
    });

    it('shows « 04 » on each tile when the season has no poster either', () => {
        fixture.componentRef.setInput('seriesPosterUrl', null);
        setRequiredInputs({ '1': [createEpisode(4), createEpisode(5)] });
        fixture.detectChanges();

        expect(component.metaState()).toBe('full');
        expect(all('.episode-item__thumb img')).toHaveLength(0);
        expect(
            all('.episode-item__still-number').map((n) => n.textContent?.trim())
        ).toEqual(['04', '05']);
    });

    it('follows the saved grid view for a season without stills or plots', () => {
        component.setViewMode('grid');
        setRequiredInputs(bareSeason());
        fixture.detectChanges();

        expect(component.effectiveViewMode()).toBe('grid');
        expect(all('.episodes-grid')).toHaveLength(1);
        expect(all('app-episode-item.episode-card')).toHaveLength(3);
    });

    it('treats a still that repeats the season cover as missing', () => {
        fixture.componentRef.setInput('seasonPosters', {
            '1': 'https://img.test/season-1.jpg',
        });
        setRequiredInputs({
            '1': [
                createEpisode(1, {
                    movie_image: 'https://img.test/season-1.jpg',
                }),
                createEpisode(2, { movie_image: SERIES_POSTER }),
            ],
        });
        fixture.detectChanges();

        // Neither image is the episode's own: both rows fall back.
        expect(component.metaState()).toBe('full');
        expect(all('.episode-item__thumb--fallback')).toHaveLength(2);
    });

    it('keeps full rows with a dimmed tile when only some stills are missing', () => {
        setRequiredInputs({
            '1': [
                createEpisode(1, { movie_image: 'https://img.test/e1.jpg' }),
                createEpisode(2, { movie_image: SERIES_POSTER }),
            ],
        });
        fixture.detectChanges();

        expect(component.metaState()).toBe('full');
        expect(all('.episode-item__thumb')).toHaveLength(2);
        expect(all('.episode-item__thumb--fallback')).toHaveLength(1);
        expect(all('.view-toggle')).toHaveLength(1);
    });

    it('keeps full rows and the grid toggle for a lone episode still', () => {
        // No plots, one genuine still among three episodes: the UI contract
        // keeps full rows when only some stills are missing.
        setRequiredInputs({
            '1': [
                createEpisode(1, { movie_image: 'https://img.test/e1.jpg' }),
                createEpisode(2),
                createEpisode(3),
            ],
        });
        fixture.detectChanges();

        expect(component.metaState()).toBe('full');
        expect(all('.episode-item__thumb')).toHaveLength(3);
        expect(all('.episode-item__thumb--fallback')).toHaveLength(2);
        expect(all('.view-toggle')).toHaveLength(1);
    });

    const describedSeason = () => ({
        '1': [1, 2].map((id) =>
            createEpisode(id, {
                plot: `Plot ${id}`,
                movie_image: `https://img.test/e${id}.jpg`,
            })
        ),
    });

    it('renders a season the provider already describes at once, metadata or not', () => {
        // Described = its episodes and its own synopsis (defect #26: without
        // the synopsis, one may still land above the rows).
        fixture.componentRef.setInput('metadataLoading', true);
        fixture.componentRef.setInput('seasonDescriptions', {
            '1': 'The Robinsons crash on an alien planet.',
        });
        setRequiredInputs(describedSeason());
        fixture.detectChanges();

        expect(component.metaState()).toBe('full');
        expect(all('[data-testid="episode-skeleton"]')).toHaveLength(0);
        expect(all('app-episode-item')).toHaveLength(2);
    });

    /*
     * Defect #26 (window 5, 21 Nov 2026 at 01:56, in the app): « Lost in
     * Space » showed its rows at once — the provider gives plots and stills —
     * then TMDB's season overview landed above them 413ms later and pushed
     * every row 93px down. Rows the synopsis could still push now wait with
     * it, under the same cap.
     */
    it('holds described rows while a season synopsis may still land above them, then shows both', () => {
        fixture.componentRef.setInput('metadataLoading', true);
        setRequiredInputs(describedSeason());
        fixture.detectChanges();

        expect(component.metaState()).toBe('loading');
        expect(all('[data-testid="episode-skeleton"]')).toHaveLength(2);
        expect(all('app-episode-item')).toHaveLength(0);
        expect(all('[data-testid="season-description"]')).toHaveLength(0);

        fixture.componentRef.setInput('seasonDescriptions', {
            '1': 'The Robinsons crash on an alien planet.',
        });
        fixture.componentRef.setInput('metadataLoading', false);
        fixture.detectChanges();

        expect(component.metaState()).toBe('full');
        expect(all('[data-testid="season-description"]')).toHaveLength(1);
        expect(all('app-episode-item')).toHaveLength(2);
    });

    it('shows described rows as soon as the lookup settles without a synopsis', () => {
        fixture.componentRef.setInput('metadataLoading', true);
        setRequiredInputs(describedSeason());
        fixture.detectChanges();
        expect(component.metaState()).toBe('loading');

        fixture.componentRef.setInput('metadataLoading', false);
        fixture.detectChanges();
        expect(component.metaState()).toBe('full');
        expect(all('[data-testid="season-description"]')).toHaveLength(0);
        expect(all('app-episode-item')).toHaveLength(2);
    });

    it('also holds rows while a hidden synopsis may still show', () => {
        // The provider's season text only repeats the series plot, so it
        // stays hidden — and the lookup may still replace that plot.
        fixture.componentRef.setInput('metadataLoading', true);
        fixture.componentRef.setInput(
            'seriesDescription',
            'A family lost in space.'
        );
        fixture.componentRef.setInput('seasonDescriptions', {
            '1': 'A family lost in space.',
        });
        setRequiredInputs(describedSeason());
        fixture.detectChanges();

        expect(component.metaState()).toBe('loading');
    });

    it('stops holding described rows for a synopsis after the same cap', () => {
        jest.useFakeTimers();
        try {
            fixture.componentRef.setInput('metadataLoading', true);
            setRequiredInputs(describedSeason());
            fixture.detectChanges();
            expect(component.metaState()).toBe('loading');

            jest.advanceTimersByTime(4000);
            fixture.detectChanges();
            expect(component.metaState()).toBe('full');
            expect(all('app-episode-item')).toHaveLength(2);
        } finally {
            jest.useRealTimers();
        }
    });

    it('shows one skeleton row per episode while the metadata loads, then the rows', () => {
        fixture.componentRef.setInput('metadataLoading', true);
        setRequiredInputs(bareSeason());
        fixture.detectChanges();

        // Not judged bare from the provider list alone.
        expect(component.metaState()).toBe('loading');
        expect(all('[data-testid="episode-skeleton"]')).toHaveLength(3);
        expect(all('app-episode-item')).toHaveLength(0);

        fixture.componentRef.setInput('seasons', {
            '1': [1, 2, 3].map((id) =>
                createEpisode(id, {
                    plot: `Plot ${id}`,
                    movie_image: `https://img.test/e${id}.jpg`,
                })
            ),
        });
        fixture.componentRef.setInput('metadataLoading', false);
        fixture.detectChanges();

        expect(component.metaState()).toBe('full');
        expect(all('[data-testid="episode-skeleton"]')).toHaveLength(0);
        expect(all('app-episode-item')).toHaveLength(3);
        expect(all('.episode-item__thumb--fallback')).toHaveLength(0);
    });

    it('shows full rows once the metadata answered with nothing (C140 a)', () => {
        fixture.componentRef.setInput('metadataLoading', true);
        setRequiredInputs(bareSeason());
        fixture.detectChanges();
        expect(component.metaState()).toBe('loading');

        fixture.componentRef.setInput('metadataLoading', false);
        fixture.detectChanges();
        expect(component.metaState()).toBe('full');
        expect(all('.episode-item__thumb')).toHaveLength(3);
    });

    it('reserves the action row only in skeleton list rows', () => {
        fixture.componentRef.setInput('metadataLoading', true);
        setRequiredInputs(bareSeason());
        fixture.detectChanges();

        expect(all('.episode-skeleton__actions')).toHaveLength(3);

        component.setViewMode('grid');
        fixture.detectChanges();
        expect(all('.episode-skeleton__actions')).toHaveLength(0);
    });

    it('follows the saved grid view with skeleton cards', () => {
        component.setViewMode('grid');
        fixture.componentRef.setInput('metadataLoading', true);
        setRequiredInputs(bareSeason());
        fixture.detectChanges();

        expect(all('app-episode-skeleton.episodes-grid')).toHaveLength(1);
        expect(all('.episode-skeleton--card')).toHaveLength(3);
    });
    it('shows an empty season instead of skeletons while metadata is pending', () => {
        // A host never enriches (and so never settles) a season without
        // episodes: its pending flag would otherwise hold skeletons forever.
        fixture.componentRef.setInput('metadataLoading', true);
        setRequiredInputs({ '1': [] });
        fixture.detectChanges();

        expect(component.metaState()).not.toBe('loading');
        expect(all('[data-testid="episode-skeleton"]')).toHaveLength(0);
        expect(fixture.nativeElement.textContent).toContain(
            'PORTALS.SEASON_EMPTY'
        );
    });

    it('stops waiting for metadata after the cap and renders the provider rows', () => {
        jest.useFakeTimers();
        try {
            fixture.componentRef.setInput('metadataLoading', true);
            setRequiredInputs(bareSeason());
            fixture.detectChanges();
            expect(component.metaState()).toBe('loading');

            jest.advanceTimersByTime(3999);
            fixture.detectChanges();
            expect(component.metaState()).toBe('loading');

            jest.advanceTimersByTime(1);
            fixture.detectChanges();
            expect(component.metaState()).toBe('full');
            expect(all('[data-testid="episode-skeleton"]')).toHaveLength(0);
            expect(all('.episode-item')).toHaveLength(3);
        } finally {
            jest.useRealTimers();
        }
    });

    // Defect #27 (21 Nov 2026): the rows and the info dialog learn the
    // series' name, so « NF - Lost in Space - S01E01 » no longer repeats it.
    it('gives the series name to its rows and to the info dialog', () => {
        const episode = {
            ...createEpisode(1, { plot: 'A crash.' }),
            title: 'NF - Lost in Space - S01E01 - Impact',
        };
        setRequiredInputs({ '1': [episode] });
        fixture.componentRef.setInput('seriesTitle', 'NF - Lost in Space');
        fixture.detectChanges();

        expect(all('.episode-item__title')[0]?.textContent?.trim()).toBe(
            'Impact'
        );
        component.openEpisodeInfo(document.createElement('button'), episode);
        expect(dialogOpen.mock.calls[0][1].data.title).toBe('Impact');
    });
});
