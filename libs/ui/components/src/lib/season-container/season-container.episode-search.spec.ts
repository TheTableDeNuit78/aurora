import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import {
    SeasonDownloadCoordinator,
    type SeasonEpisodeDownloadAdapter,
} from '@iptvnator/portal/shared/data-access';
import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { DownloadsService, type DownloadItem } from '@iptvnator/services';
import { MiniPlayerObstacles } from '../mini-player-keep-clear/mini-player-keep-clear.directive';
import { SeasonContainerComponent } from './season-container.component';

// Idea 23 (CHOISIES.md:108), after the old sheet (SeriesDetailPage.tsx:
// 294-328, 787-796, 840, 864, 1002): one field above the seasons finds an
// episode in every season — by its code or a word of its title —, the
// season tabs and actions hide meanwhile, and each row says its season.

function episode(
    id: number,
    season: number | undefined,
    num: number,
    title: string
): XtreamSerieEpisode {
    return {
        id: String(id),
        episode_num: num,
        title,
        container_extension: 'mp4',
        info: { duration: '45 min', plot: `${title} plot` },
        custom_sid: '',
        added: '',
        ...(season === undefined ? {} : { season }),
        direct_source: '',
    } as XtreamSerieEpisode;
}

const SEASONS: Record<string, XtreamSerieEpisode[]> = {
    '1': [episode(101, 1, 1, 'Pilot'), episode(102, 1, 2, 'The Bridge')],
    '2': [episode(201, 2, 1, 'Return'), episode(204, 2, 4, 'Bridge Again')],
};

describe('SeasonContainerComponent episode search', () => {
    let fixture: ComponentFixture<SeasonContainerComponent>;
    let dialogOpen: jest.Mock;

    const host = () => fixture.nativeElement as HTMLElement;
    const field = () =>
        host().querySelector(
            '[data-test-id="episode-search"]'
        ) as HTMLInputElement | null;
    const rows = () => Array.from(host().querySelectorAll('app-episode-item'));
    const codes = () =>
        rows().map((row) =>
            row.querySelector('.episode-item__number')?.textContent?.trim()
        );
    const type = (text: string) => {
        const input = field() as HTMLInputElement;
        input.value = text;
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
    };

    /**
     * `downloads`: the exe's case — the download presenter shows, and each
     * row asks it for its own row (`rowFor`).
     */
    async function mount(
        options: {
            downloads?: SeasonEpisodeDownloadAdapter;
            seasons?: Record<string, XtreamSerieEpisode[]>;
            seriesTitle?: string;
        } = {}
    ): Promise<void> {
        localStorage.removeItem('iptvnator_episode_view_mode');
        dialogOpen = jest.fn(() => ({ afterClosed: () => of(undefined) }));
        TestBed.resetTestingModule();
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
                        isAvailable: signal(Boolean(options.downloads)),
                        hasAuthoritativeDownloadList: signal(false),
                        hasLoadedDownloads: signal(false),
                        downloads: signal<DownloadItem[]>([]),
                    },
                },
                { provide: MatDialog, useValue: { open: dialogOpen } },
                SeasonDownloadCoordinator,
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(SeasonContainerComponent);
        fixture.componentRef.setInput('seasons', options.seasons ?? SEASONS);
        fixture.componentRef.setInput('seriesId', 20);
        fixture.componentRef.setInput('playlistId', 'playlist-1');
        if (options.seriesTitle !== undefined) {
            fixture.componentRef.setInput('seriesTitle', options.seriesTitle);
        }
        if (options.downloads) {
            fixture.componentRef.setInput('downloadAdapter', options.downloads);
        }
        fixture.detectChanges();
    }

    beforeEach(() => mount());

    it('shows its field above the seasons, the seasons as before', () => {
        expect(field()?.getAttribute('placeholder')).toBe(
            'PORTALS.DETAIL.EPISODE_SEARCH'
        );
        const section = host().querySelector('.seasons-section');
        expect(section?.firstElementChild?.matches('.episode-search')).toBe(
            true
        );
        expect(host().querySelector('app-season-tabs')).not.toBeNull();
        expect(rows()).toHaveLength(2);
        expect(codes()).toEqual(['E01', 'E02']);
    });

    it('finds an episode of any season by its code, its season written before it', () => {
        type('s2e4');

        expect(codes()).toEqual(['S02E04']);
        expect(host().querySelector('app-season-tabs')).toBeNull();
        expect(
            (host().querySelector('.season-actions') as HTMLElement).hidden
        ).toBe(true);
    });

    it('keeps the PC mini-player clear of the buttons under the seasons, one by one', () => {
        expect(TestBed.inject(MiniPlayerObstacles).rows()).toEqual([
            host().querySelector('.season-actions'),
        ]);
    });

    it('finds a word of the title in every season, as a list', () => {
        fixture.componentInstance.setViewMode('grid');
        type('BRIDGE');

        expect(codes()).toEqual(['S01E02', 'S02E04']);
        expect(host().querySelector('.episodes-grid')).toBeNull();
    });

    it('looks for a word in the name each row shows, not in the series name its title repeats', async () => {
        // Defect (k), the exe on 23 Nov 2026: « claws » found every episode
        // of Claws, whose rows write « Ambroisie », « Le nouvel an »…
        await mount({
            seriesTitle: 'FR - Claws (2017)',
            seasons: {
                '1': [
                    episode(101, 1, 1, 'Claws S01E01 Le nouvel an'),
                    episode(109, 1, 9, 'Claws S01E09 Ambroisie'),
                ],
            },
        });

        type('claws');
        expect(rows()).toHaveLength(0);
        expect(
            host().querySelector('[data-test-id="episode-search-none"]')
        ).not.toBeNull();

        type('ambroisie');
        expect(codes()).toEqual(['S01E09']);
        expect(
            rows()[0].querySelector('.episode-item__title')?.textContent
        ).toContain('Ambroisie');
    });

    it('says when nothing matches; Escape gives the seasons back', () => {
        type('nowhere');

        expect(rows()).toHaveLength(0);
        expect(
            host().querySelector('[data-test-id="episode-search-none"]')
                ?.textContent
        ).toContain('PORTALS.DETAIL.EPISODE_SEARCH_NONE');

        field()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();

        expect(field()?.value).toBe('');
        expect(host().querySelector('app-season-tabs')).not.toBeNull();
        expect(codes()).toEqual(['E01', 'E02']);
    });

    it('leaves the seasons while the query names nothing', () => {
        type('e');

        expect(host().querySelector('app-season-tabs')).not.toBeNull();
        expect(codes()).toEqual(['E01', 'E02']);
    });

    it('opens another series with the field empty', () => {
        type('pilot');
        expect(codes()).toEqual(['S01E01']);

        fixture.componentRef.setInput('seriesId', 21);
        fixture.detectChanges();

        expect(field()?.value).toBe('');
        expect(codes()).toEqual(['E01', 'E02']);
    });

    it('says the seasons not loaded yet are not searched', () => {
        fixture.componentRef.setInput('unloadedSeasonKeys', ['3']);
        type('bridge');

        expect(
            host().querySelector('[data-test-id="episode-search-partial"]')
                ?.textContent
        ).toContain('PORTALS.DETAIL.EPISODE_SEARCH_PARTIAL');
    });

    it('says so too when nothing matches in the seasons it could search', () => {
        fixture.componentRef.setInput('unloadedSeasonKeys', ['3']);
        type('nowhere');

        expect(
            host().querySelector('[data-test-id="episode-search-none"]')
        ).not.toBeNull();
        expect(
            host().querySelector('[data-test-id="episode-search-partial"]')
                ?.textContent
        ).toContain('PORTALS.DETAIL.EPISODE_SEARCH_PARTIAL');
    });

    it('shows a found episode of another season whole while downloads show', async () => {
        // The exe (e2e, 22 Nov 2026 at 20:36): the row found in place of
        // S01E01 kept its number, date and plot — `rowFor` threw for an
        // episode outside the selected season and stopped the row's refresh.
        const createCandidate = jest.fn(() => null);
        await mount({ downloads: { createCandidate } });

        type('s2e4');

        expect(codes()).toEqual(['S02E04']);
        expect(
            rows()[0].querySelector('.episode-item__description')?.textContent
        ).toContain('Bridge Again plot');
        // Its download is asked with its own season, not the selected one.
        expect(createCandidate).toHaveBeenCalledWith(SEASONS['2'][1], '2');
    });

    it('opens the info of a found episode with its own season', async () => {
        const seasons = {
            '1': [episode(101, undefined, 1, 'Pilot')],
            '2': [episode(204, undefined, 4, 'Bridge Again')],
        };
        await mount({ seasons });
        type('s2e4');

        fixture.componentInstance.openEpisodeInfo(
            document.createElement('button'),
            seasons['2'][0]
        );

        expect(dialogOpen).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                data: expect.objectContaining({ episodeLabel: 'S02E04' }),
            })
        );
    });
});
