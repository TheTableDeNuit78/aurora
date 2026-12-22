import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import {
    buildEpisodeInfoDialogData,
    EpisodeInfoDialogComponent,
    EpisodeInfoDialogData,
} from './episode-info-dialog.component';

const episode = (overrides: Partial<XtreamSerieEpisode> = {}) =>
    ({
        id: '102',
        episode_num: 2,
        title: 'NF - Lost in Space - S01E02 - Diamonds',
        container_extension: 'mp4',
        info: { plot: 'A plot' },
        custom_sid: '',
        added: '',
        season: 1,
        direct_source: '',
        ...overrides,
    }) as XtreamSerieEpisode;

/*
 * Defect #27 (window 5, 21 Nov 2026 at 01:57, in the app): under « S01E02 »,
 * the info dialog of a « Lost in Space » episode was headed « NF - Lost in
 * Space - S01E02 - … ». It names the episode like its row (D821).
 */
describe('the episode info dialog', () => {
    it('names the episode without the series nor its code', () => {
        expect(
            buildEpisodeInfoDialogData(episode(), '1', 'NF - Lost in Space')
        ).toEqual(
            expect.objectContaining({
                episodeLabel: 'S01E02',
                title: 'Diamonds',
                episodeNumber: 2,
            })
        );
        expect(
            buildEpisodeInfoDialogData(
                episode({ title: 'NF - Lost in Space - S01E02' }),
                '1',
                'NF - Lost in Space'
            ).title
        ).toBe('');
    });

    it('keeps the code of a flat collection, whose label lacks the season', () => {
        const data = buildEpisodeInfoDialogData(
            episode({
                title: 'Signal House - S09E01 - Pilot',
                season: 9,
                episode_num: 1,
                seasonUnknown: true,
            }),
            '9',
            'Signal House'
        );
        expect(data.episodeLabel).toBe('E01');
        expect(data.title).toBe('S09E01 - Pilot');
    });

    it('keeps the title as written without a series name', () => {
        expect(buildEpisodeInfoDialogData(episode(), '1').title).toBe(
            'NF - Lost in Space - S01E02 - Diamonds'
        );
    });

    async function render(data: EpisodeInfoDialogData): Promise<HTMLElement> {
        await TestBed.configureTestingModule({
            imports: [
                EpisodeInfoDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: MAT_DIALOG_DATA, useValue: data },
                { provide: MatDialogRef, useValue: { close: jest.fn() } },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(EpisodeInfoDialogComponent);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    it('heads the dialog with the name, else « Episode N »', async () => {
        const named = await render(
            buildEpisodeInfoDialogData(episode(), '1', 'NF - Lost in Space')
        );
        expect(
            named.querySelector('.app-dialog__title')?.textContent?.trim()
        ).toBe('Diamonds');

        TestBed.resetTestingModule();
        const nameless = await render(
            buildEpisodeInfoDialogData(
                episode({ title: 'NF - Lost in Space - S01E02' }),
                '1',
                'NF - Lost in Space'
            )
        );
        expect(
            nameless.querySelector('.app-dialog__title')?.textContent?.trim()
        ).toBe('PORTALS.DETAIL.EPISODE_NUMBER');
    });
});
