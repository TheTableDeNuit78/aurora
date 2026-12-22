import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { SeasonDownloadCoordinator } from '@iptvnator/portal/shared/data-access';
import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { DownloadsService } from '@iptvnator/services';
import { SeasonContainerComponent } from './season-container.component';

// 4.4, point 9 (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »):
// the old sheet's list came in from 8 px below, faded, over 260 ms, each time
// the season changed (SeriesDetailPage.tsx:340-357; fiche-serie.md:96-98,
// 460) — not when the sheet opened, not on a reload of the same season, not
// with reduced motion. The fade starts in the render that draws the new
// season (`afterNextRender`), which `fixture.detectChanges()` runs.

const KEYFRAMES = [
    { opacity: 0, transform: 'translateY(8px)' },
    { opacity: 1, transform: 'none' },
];
const TIMING = { duration: 260, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' };

function seasonsOf(count: number): Record<string, XtreamSerieEpisode[]> {
    const seasons: Record<string, XtreamSerieEpisode[]> = {};
    for (let season = 1; season <= count; season++) {
        seasons[String(season)] = [
            {
                id: String(season * 100 + 1),
                episode_num: 1,
                title: `Episode ${season}`,
                container_extension: 'mp4',
                info: { duration: '45 min', plot: 'A plot.' },
                custom_sid: '',
                added: '',
                season,
                direct_source: '',
            } as XtreamSerieEpisode,
        ];
    }
    return seasons;
}

describe('SeasonContainerComponent season fade', () => {
    let fixture: ComponentFixture<SeasonContainerComponent>;
    let animate: jest.Mock;
    let reduced = false;
    const originalAnimate = HTMLElement.prototype.animate;
    const originalMatchMedia = window.matchMedia;

    const list = (): HTMLElement =>
        fixture.nativeElement.querySelector('.content-container');
    const fadesOnList = () =>
        animate.mock.contexts.filter((element) => element === list()).length;

    beforeEach(async () => {
        reduced = false;
        animate = jest.fn();
        HTMLElement.prototype.animate =
            animate as unknown as typeof HTMLElement.prototype.animate;
        window.matchMedia = jest.fn((query: string) => ({
            matches: reduced && query.includes('prefers-reduced-motion'),
            media: query,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        })) as unknown as typeof window.matchMedia;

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
                { provide: MatDialog, useValue: { open: jest.fn() } },
                SeasonDownloadCoordinator,
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(SeasonContainerComponent);
        fixture.componentRef.setInput('seasons', seasonsOf(3));
        fixture.componentRef.setInput('seriesId', 20);
        fixture.componentRef.setInput('playlistId', 'playlist-1');
        fixture.detectChanges();
    });

    afterEach(() => {
        HTMLElement.prototype.animate = originalAnimate;
        window.matchMedia = originalMatchMedia;
        jest.restoreAllMocks();
    });

    it('does not fade the list in when the sheet opens', () => {
        expect(fadesOnList()).toBe(0);
    });

    it('fades the list in from 8 px below over 260 ms when the season changes', () => {
        fixture.componentInstance.selectSeason('2');
        fixture.detectChanges();

        expect(fadesOnList()).toBe(1);
        expect(animate).toHaveBeenLastCalledWith(KEYFRAMES, TIMING);
    });

    it('does not fade again when the same season is chosen', () => {
        const current = fixture.componentInstance.selectedSeason() as string;
        fixture.componentInstance.selectSeason(current);
        fixture.detectChanges();

        expect(fadesOnList()).toBe(0);
    });

    it('jumps with reduced motion', () => {
        reduced = true;
        fixture.componentInstance.selectSeason('3');
        fixture.detectChanges();

        expect(fadesOnList()).toBe(0);
    });

    it('does not fade when another series opens', () => {
        fixture.componentRef.setInput('seriesId', 21);
        fixture.componentRef.setInput('seasons', seasonsOf(2));
        fixture.detectChanges();

        expect(fadesOnList()).toBe(0);
    });
});
