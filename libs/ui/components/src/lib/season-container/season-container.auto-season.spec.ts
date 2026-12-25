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

// Coverage for the default-season fallback (issue #1441): earliest season
// with unwatched episodes, or the latest season once everything loaded is
// watched. The higher-priority auto-select rules (playing episode's season,
// most recent in-progress season) live in season-container.component.spec.ts,
// which sits at the max-lines cap.

function createEpisode(
    overrides: Partial<XtreamSerieEpisode> = {}
): XtreamSerieEpisode {
    return {
        id: '101',
        episode_num: 1,
        title: 'Pilot',
        container_extension: 'mp4',
        info: { duration: '45 min' },
        custom_sid: '',
        added: '',
        season: 1,
        direct_source: '',
        ...overrides,
    } as XtreamSerieEpisode;
}

const watchedPosition = (contentXtreamId: number) => ({
    contentXtreamId,
    contentType: 'episode' as const,
    positionSeconds: 2700,
    durationSeconds: 2700,
    updatedAt: '2026-07-01T00:00:00.000Z',
});

describe('SeasonContainerComponent default-season fallback', () => {
    let fixture: ComponentFixture<SeasonContainerComponent>;
    let component: SeasonContainerComponent;

    const setRequiredInputs = (
        seasons: Record<string, XtreamSerieEpisode[]>
    ) => {
        fixture.componentRef.setInput('seasons', seasons);
        fixture.componentRef.setInput('seriesId', 20);
        fixture.componentRef.setInput('playlistId', 'playlist-1');
    };

    beforeEach(async () => {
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
        component = fixture.componentInstance;
    });

    it('auto-selects the earliest season with unwatched episodes when nothing is in progress', () => {
        // Season 1 fully watched, seasons 2 and 3 untouched → land on 2.
        fixture.componentRef.setInput(
            'playbackPositions',
            new Map([[101, watchedPosition(101)]])
        );
        setRequiredInputs({
            '1': [createEpisode()],
            '2': [createEpisode({ id: '201', season: 2 })],
            '3': [createEpisode({ id: '301', season: 3 })],
        });
        fixture.detectChanges();

        expect(component.selectedSeason()).toBe('2');
    });

    it('auto-selects the latest season once every loaded episode is watched', () => {
        fixture.componentRef.setInput(
            'playbackPositions',
            new Map([
                [101, watchedPosition(101)],
                [201, watchedPosition(201)],
            ])
        );
        setRequiredInputs({
            '1': [createEpisode()],
            '2': [createEpisode({ id: '201', season: 2 })],
        });
        fixture.detectChanges();

        expect(component.selectedSeason()).toBe('2');
    });

    it('keeps the first-season fallback while lazy seasons are still unloaded', () => {
        // Stalker lazy VOD: unhydrated seasons have unknown watched state,
        // so a watched season 1 must not push the selection past them.
        fixture.componentRef.setInput('hasUnloadedSeasons', true);
        fixture.componentRef.setInput(
            'playbackPositions',
            new Map([[101, watchedPosition(101)]])
        );
        setRequiredInputs({
            '1': [createEpisode()],
            '2': [],
        });
        fixture.detectChanges();

        expect(component.selectedSeason()).toBe('1');
    });

    it('skips loaded-but-empty seasons in the all-watched fallback', () => {
        // A trailing empty season is a valid Stalker answer; the latest
        // season WITH episodes wins over it.
        fixture.componentRef.setInput(
            'playbackPositions',
            new Map([
                [101, watchedPosition(101)],
                [201, watchedPosition(201)],
            ])
        );
        setRequiredInputs({
            '1': [createEpisode()],
            '2': [createEpisode({ id: '201', season: 2 })],
            '3': [],
        });
        fixture.detectChanges();

        expect(component.selectedSeason()).toBe('2');
    });

    it('keeps the first season without positions, and still when a local watched toggle fills the positions map', () => {
        // Marking season 1 watched on a fresh profile flips the positions
        // map empty→non-empty; that echo of the user's own action must not
        // re-resolve the selection and jump to season 2 (issue #1441 CI
        // regression).
        const episode = createEpisode();
        setRequiredInputs({
            '1': [episode],
            '2': [createEpisode({ id: '201', season: 2 })],
        });
        fixture.detectChanges();
        expect(component.selectedSeason()).toBe('1');

        component.toggleWatched(episode);
        fixture.componentRef.setInput(
            'playbackPositions',
            new Map([[101, watchedPosition(101)]])
        );
        fixture.detectChanges();

        expect(component.selectedSeason()).toBe('1');
    });

    // 5-FICHE-SERIE-PROGRESSION-DES-LA-1RE-IMAGE-F4: the sheet opens on
    // what is known, which may be late by the episode just played.
    it('opens on the positions known and moves once when storage says more, never off the season the viewer clicked; the next series starts anew', () => {
        const emitted: string[] = [];
        component.seasonSelected.subscribe((key) => emitted.push(key));
        const show = (read: boolean, ...watched: number[]) => {
            fixture.componentRef.setInput('positionsRead', read);
            fixture.componentRef.setInput(
                'playbackPositions',
                new Map(watched.map((id) => [id, watchedPosition(id)]))
            );
            fixture.detectChanges();
            return component.selectedSeason();
        };
        const episode = createEpisode();
        const open = (seriesId: number) => {
            setRequiredInputs({
                '1': [episode],
                '2': [createEpisode({ id: '201', season: 2 })],
                '3': [createEpisode({ id: '301', season: 3 })],
            });
            fixture.componentRef.setInput('seriesId', seriesId);
        };
        open(20);
        expect(show(false, 101)).toBe('2');
        expect(show(true, 101, 201)).toBe('3');
        // One season asked at each: never the first, drawn for nothing.
        expect(emitted).toEqual(['2', '3']);
        // Saved while it is open: the season stays.
        expect(show(true, 101)).toBe('3');

        // Another series, the very same seasons, in the list left in place.
        // Clicked between the two: the answer leaves it.
        open(21);
        expect(show(false, 101)).toBe('2');
        component.selectSeason('1');
        expect(show(true, 101, 201)).toBe('1');

        // What was clicked or marked in a series never holds the next one.
        component.selectSeason('3');
        open(22);
        expect(show(true)).toBe('1');
        component.selectSeason('3');
        open(23);
        expect(show(true)).toBe('1');
        component.toggleWatched(episode);
        expect(show(true, 101)).toBe('1');
        open(24);
        expect(show(false, 101)).toBe('2');
        expect(show(true, 101, 201)).toBe('3');
    });

    it('still prefers an in-progress season over the unwatched fallback', () => {
        // Season 1 has an in-progress episode; season 2 is unwatched — the
        // resume rule outranks the fallback.
        fixture.componentRef.setInput(
            'playbackPositions',
            new Map([
                [
                    101,
                    {
                        ...watchedPosition(101),
                        positionSeconds: 500,
                    },
                ],
            ])
        );
        setRequiredInputs({
            '1': [createEpisode()],
            '2': [createEpisode({ id: '201', season: 2 })],
        });
        fixture.detectChanges();

        expect(component.selectedSeason()).toBe('1');
    });
});
