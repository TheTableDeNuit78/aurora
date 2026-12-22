import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import {
    XtreamSelectedCatalogRefreshService,
    XtreamSelectedCatalogProgress,
} from '@iptvnator/services/xtream-catalog-refresh';
import { XtreamSelectionProgressComponent } from './xtream-selection-progress.component';

const translations = (movie: string, progress: string) => ({
    PORTALS: { MOVIES: movie, LIVE_TV: 'Live TV', SERIES: 'Series' },
    WORKSPACE: {
        SHELL: {
            XTREAM_IMPORT_TITLE: 'Syncing playlist',
            XTREAM_IMPORT_REMOTE_BADGE: 'From provider',
            XTREAM_IMPORT_LOCAL_BADGE: 'On this device',
            XTREAM_IMPORT_LOADING: 'Loading',
            XTREAM_IMPORT_PREPARING: 'Preparing',
            XTREAM_IMPORT_SAVING: 'Saving',
            XTREAM_IMPORT_RESTORING_RECENT: 'Restoring history',
            XTREAM_IMPORT_DETAIL_REMOTE: 'Downloading catalogs',
            XTREAM_IMPORT_DETAIL_LOCAL: 'Saving catalogs',
            XTREAM_IMPORT_PROGRESS: progress,
        },
    },
});

// 3R-MODIFIER-ATTENTE-BOITE-GRANDIT-F4 (20 Dec 2026): the last step's sentence,
// 78 letters, took two lines and the box grew by 23 px. « Récupération… »,
// 57 letters, is the longest one measured on one line.
describe('the sentences of the wait', () => {
    it.each(['fr', 'en'])(
        'each hold on one line of the box (%s)',
        (language) => {
            const { SHELL } = JSON.parse(
                readFileSync(
                    resolve(
                        __dirname,
                        `../../../../../../apps/web/src/assets/i18n/${language}.json`
                    ),
                    'utf8'
                )
            ).WORKSPACE as { SHELL: Record<string, string> };
            const longest = 57;

            for (const step of [
                'LOADING',
                'PREPARING',
                'SAVING',
                'RESTORING_FAVORITES',
                'RESTORING_RECENT',
            ]) {
                const sentence = SHELL[`XTREAM_IMPORT_${step}`];
                expect(sentence.length).toBeGreaterThan(0);
                expect(sentence.length).toBeLessThanOrEqual(longest);
            }
        }
    );
});

describe('catalog selection progress', () => {
    const progress = signal<XtreamSelectedCatalogProgress | null>(null);
    beforeEach(async () => {
        progress.set(null);
        TestBed.configureTestingModule({
            imports: [
                TranslateModule.forRoot(),
                XtreamSelectionProgressComponent,
            ],
            providers: [
                {
                    provide: XtreamSelectedCatalogRefreshService,
                    useValue: { progress },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation(
            'en',
            translations('Movies', '{{type}}: {{current}} / {{total}}')
        );
        translate.setTranslation(
            'de',
            translations('Filme', '{{type}}: {{current}} von {{total}}')
        );
        await firstValueFrom(translate.use('en'));
    });

    it('shows indeterminate provider loading then measured local save progress without a fake cancel action', () => {
        progress.set({
            playlistId: 'p',
            type: 'movie',
            phase: 'loading-content',
            current: 0,
            total: 0,
        });
        const fixture = TestBed.createComponent(
            XtreamSelectionProgressComponent
        );
        fixture.detectChanges();
        const bar = () =>
            fixture.nativeElement.querySelector(
                '[role="progressbar"]'
            ) as HTMLElement;
        const fill = () => bar().querySelector('i') as HTMLElement;
        const badge = () =>
            fixture.nativeElement.querySelector(
                '.workspace-loading-overlay__badge'
            ) as HTMLElement;
        const unknown = 'workspace-loading-overlay__bar--unknown';
        const remote = 'workspace-loading-overlay__badge--remote';
        expect(bar().classList).toContain(unknown);
        expect(bar().hasAttribute('aria-valuenow')).toBe(false);
        expect(fill().style.transform).toBe('');
        expect(badge().classList).toContain(remote);
        expect(fixture.nativeElement.textContent).toContain('From provider');
        expect(
            fixture.nativeElement
                .querySelector('[role="status"]')
                .getAttribute('aria-live')
        ).toBe('polite');
        // Neither a stop nor a cross: this save cannot be cancelled.
        expect(fixture.nativeElement.querySelector('button')).toBeNull();
        progress.set({
            playlistId: 'p',
            type: 'movie',
            phase: 'saving-content',
            current: 25,
            total: 100,
        });
        fixture.detectChanges();
        expect(bar().classList).not.toContain(unknown);
        expect(bar().getAttribute('aria-valuenow')).toBe('25');
        expect(fill().style.transform).toBe('scaleX(0.25)');
        expect(badge().classList).not.toContain(remote);
        expect(fixture.nativeElement.textContent).toContain('On this device');
        expect(fixture.nativeElement.textContent).toContain('Movies: 25 / 100');
        progress.set(null);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Preparing');
        expect(bar().classList).toContain(unknown);
    });

    it('updates catalog names and number formatting when language changes during the same scan', async () => {
        progress.set({
            playlistId: 'p',
            type: 'movie',
            phase: 'saving-content',
            current: 1000,
            total: 2000,
        });
        const fixture = TestBed.createComponent(
            XtreamSelectionProgressComponent
        );
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain(
            'Movies: 1,000 / 2,000'
        );
        await firstValueFrom(TestBed.inject(TranslateService).use('de'));
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain(
            'Filme: 1.000 von 2.000'
        );
    });
});
