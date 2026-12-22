import { AgeRatingPresentationService } from '@iptvnator/services/age-rating';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog, type MatDialogRef } from '@angular/material/dialog';
import { of } from 'rxjs';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TmdbApiService, TmdbCacheService } from '@iptvnator/services';
import { ConfirmDialogData, DialogService } from '@iptvnator/ui/components';
import { SettingsTmdbSectionComponent } from './settings-tmdb-section.component';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const I18N_CANDIDATES = [
    resolve(process.cwd(), 'apps/web/src/assets/i18n'),
    resolve(process.cwd(), 'src/assets/i18n'),
];
const I18N_DIRECTORY =
    I18N_CANDIDATES.find((candidate) =>
        existsSync(join(candidate, 'fr.json'))
    ) ?? I18N_CANDIDATES[0];

const CACHE_SIZE_LABEL = '{{entries}} entries · {{size}}';
const CACHE_ERROR_LABEL = 'Could not read the cache';

describe('SettingsTmdbSectionComponent', () => {
    let fixture: ComponentFixture<SettingsTmdbSectionComponent>;
    let getStats: jest.Mock;
    let clear: jest.Mock;
    /** The questions asked, in order; answering one is calling its onConfirm. */
    let asked: ConfirmDialogData[];
    let openConfirmDialog: jest.MockedFunction<
        DialogService['openConfirmDialog']
    >;

    const createForm = () =>
        new FormGroup({
            m3uVodDetails: new FormControl(true),
            ageRatingCountry: new FormControl('auto'),
            tmdb: new FormGroup({
                enabled: new FormControl(true),
                apiKey: new FormControl(''),
            }),
        });

    const queryByTestId = (testId: string): HTMLElement | null =>
        fixture.nativeElement.querySelector(`[data-test-id="${testId}"]`);

    const clearButton = () =>
        queryByTestId('tmdb-clear-cache') as HTMLButtonElement;

    /** « Clear cache », then « Clear cache » again in the question. */
    const clearAndConfirm = async () => {
        clearButton().click();
        await fixture.whenStable();
        expect(asked).toHaveLength(1);
        asked[0].onConfirm();
        await fixture.whenStable();
        fixture.detectChanges();
    };

    /** Constructor kicks off the stats read; let it settle and render. */
    const settle = async () => {
        await fixture.whenStable();
        fixture.detectChanges();
    };

    /**
     * The section component only exists while its settings page is open, so
     * "reopening the section" means recreating the component.
     */
    const reopenSection = async () => {
        fixture.destroy();
        fixture = TestBed.createComponent(SettingsTmdbSectionComponent);
        fixture.componentRef.setInput('form', createForm());
        fixture.detectChanges();
        await settle();
    };

    beforeEach(async () => {
        getStats = jest.fn().mockResolvedValue({ entries: 42, bytes: 2048 });
        clear = jest.fn().mockResolvedValue(42);
        asked = [];
        // Opening resolves without answering: the dialog stays up until the
        // test answers it, like the real one.
        openConfirmDialog = jest.fn(async (data: ConfirmDialogData) => {
            asked.push(data);
        });

        await TestBed.configureTestingModule({
            imports: [
                SettingsTmdbSectionComponent,
                NoopAnimationsModule,
                ReactiveFormsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: AgeRatingPresentationService,
                    useValue: {
                        automaticCountry: () => 'US',
                        countryOptions: () => [
                            { code: 'DE', label: 'Germany' },
                        ],
                        countryName: (code: string) => code,
                    },
                },
                {
                    provide: TmdbCacheService,
                    useValue: { getStats, clear },
                },
                {
                    provide: TmdbApiService,
                    useValue: { validateApiKey: jest.fn() },
                },
                {
                    provide: DialogService,
                    useValue: { openConfirmDialog } satisfies Pick<
                        DialogService,
                        'openConfirmDialog'
                    >,
                },
            ],
        }).compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation(
            'en',
            {
                SETTINGS: {
                    TMDB_CACHE_SIZE: CACHE_SIZE_LABEL,
                    TMDB_CACHE_ERROR: CACHE_ERROR_LABEL,
                },
            },
            true
        );
        translate.use('en');

        fixture = TestBed.createComponent(SettingsTmdbSectionComponent);
        fixture.componentRef.setInput('form', createForm());
        fixture.detectChanges();
    });

    it('requires a clean form and refreshes the key state only after a completed transfer', () => {
        const closed = (saved: boolean) =>
            ({
                afterClosed: () => of(saved),
            }) as unknown as MatDialogRef<unknown>;
        const open = jest
            .spyOn(TestBed.inject(MatDialog), 'open')
            .mockReturnValueOnce(closed(false))
            .mockReturnValueOnce(closed(true));
        const component = fixture.componentInstance;
        const transferred = jest.fn();
        component.transferSaved.subscribe(transferred);
        component.keyTestState.set('success');
        component.form().markAsDirty();
        component.openTransfer();
        expect(open).not.toHaveBeenCalled();
        component.form().markAsPristine();
        component.openTransfer();
        expect(open).toHaveBeenCalledTimes(1);
        expect(transferred).not.toHaveBeenCalled();
        component.openTransfer();
        expect(transferred).toHaveBeenCalledTimes(1);
        expect(component.keyTestState()).toBe('idle');
    });

    it('offers the M3U movie-recognition toggle while TMDB is enabled', async () => {
        await settle();

        const checkbox = queryByTestId('tmdb-m3u-vod-details');
        expect(checkbox).not.toBeNull();

        (
            checkbox?.querySelector(
                'button[role="switch"]'
            ) as HTMLButtonElement
        ).click();
        fixture.detectChanges();

        expect(fixture.componentInstance.m3uVodDetailsControl?.value).toBe(
            false
        );
    });

    it('offers classification country even with TMDB disabled', async () => {
        fixture.componentInstance.form().get('tmdb.enabled')?.setValue(false);
        await settle();
        expect(queryByTestId('age-rating-country')).not.toBeNull();
        fixture.componentInstance.ageRatingCountryControl?.setValue('DE');
        expect(
            fixture.componentInstance.form().get('tmdb.enabled')?.value
        ).toBe(false);
    });

    it('hides the M3U toggle when TMDB is disabled', async () => {
        await settle();

        fixture.componentInstance.form().get('tmdb.enabled')?.setValue(false);
        fixture.detectChanges();

        expect(queryByTestId('tmdb-m3u-vod-details')).toBeNull();
    });

    it('hides the M3U toggle row when the host form lacks the control', async () => {
        fixture.destroy();
        fixture = TestBed.createComponent(SettingsTmdbSectionComponent);
        fixture.componentRef.setInput(
            'form',
            new FormGroup({
                tmdb: new FormGroup({
                    enabled: new FormControl(true),
                    apiKey: new FormControl(''),
                }),
            })
        );
        fixture.detectChanges();
        await settle();

        expect(queryByTestId('tmdb-m3u-vod-details')).toBeNull();
    });

    it('sizes the cache as soon as the section page opens', async () => {
        await settle();

        expect(getStats).toHaveBeenCalledTimes(1);
        expect(queryByTestId('tmdb-cache-size')?.textContent).toContain('42');
    });

    // 4-18 (seen in the app on 25 Nov 2026: one click emptied the cache, no
    // question came): clearing sends every card back to the provider's
    // names until TMDB answers again, so it asks first, like « Clear EPG
    // data ».
    it('asks before clearing, and clears nothing until the answer', async () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation(
            'en',
            {
                SETTINGS: {
                    TMDB_CACHE_CLEAR: 'Clear cache',
                    TMDB_CACHE_DIALOG: {
                        TITLE: 'Clear the metadata cache',
                        MESSAGE: 'Fetched again from TMDB.',
                    },
                },
            },
            true
        );
        await settle();

        clearButton().click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(openConfirmDialog).toHaveBeenCalledTimes(1);
        expect(asked[0]).toEqual(
            expect.objectContaining({
                title: 'Clear the metadata cache',
                message: 'Fetched again from TMDB.',
                confirmLabel: 'Clear cache',
                tone: 'destructive',
            })
        );
        expect(clear).not.toHaveBeenCalled();
        expect(getStats).toHaveBeenCalledTimes(1);
        expect(queryByTestId('tmdb-cache-size')?.textContent).toContain('42');
    });

    it('clears nothing when the question is dismissed', async () => {
        await settle();

        // Cancel, Escape or the backdrop: the dialog closes without ever
        // calling onConfirm.
        clearButton().click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(asked).toHaveLength(1);
        expect(clear).not.toHaveBeenCalled();
        expect(clearButton().disabled).toBe(false);
        expect(queryByTestId('tmdb-cache-size')?.textContent).toContain('42');
    });

    it('asks in French and in English with the real translations', async () => {
        const translate = TestBed.inject(TranslateService);
        for (const language of ['fr', 'en']) {
            const translations = JSON.parse(
                readFileSync(join(I18N_DIRECTORY, `${language}.json`), 'utf8')
            ) as {
                SETTINGS: {
                    TMDB_CACHE_CLEAR: string;
                    TMDB_CACHE_DIALOG: { TITLE: string; MESSAGE: string };
                };
            };
            translate.setTranslation(language, translations, true);
            translate.use(language);
            asked = [];
            await settle();

            clearButton().click();
            await fixture.whenStable();

            const { TMDB_CACHE_CLEAR, TMDB_CACHE_DIALOG } =
                translations.SETTINGS;
            expect(TMDB_CACHE_DIALOG.TITLE).toBeTruthy();
            expect(TMDB_CACHE_DIALOG.MESSAGE).toBeTruthy();
            expect(asked).toEqual([
                expect.objectContaining({
                    title: TMDB_CACHE_DIALOG.TITLE,
                    message: TMDB_CACHE_DIALOG.MESSAGE,
                    confirmLabel: TMDB_CACHE_CLEAR,
                }),
            ]);
        }
        expect(clear).not.toHaveBeenCalled();
    });

    it('clears the cache and re-reads the size once confirmed', async () => {
        await settle();
        getStats.mockResolvedValue({ entries: 0, bytes: 0 });

        await clearAndConfirm();

        expect(clear).toHaveBeenCalledTimes(1);
        expect(getStats).toHaveBeenCalledTimes(2);
        // Nothing left to clear — the button stops offering it
        expect(clearButton().disabled).toBe(true);
    });

    it('surfaces a failed clear instead of claiming an empty cache', async () => {
        await settle();
        clear.mockResolvedValue(null);

        await clearAndConfirm();

        expect(queryByTestId('tmdb-cache-size')?.textContent).toContain(
            CACHE_ERROR_LABEL
        );
        // Still actionable: the rows are there, the user can retry
        expect(clearButton().disabled).toBe(false);
    });

    it('surfaces a failed size read the same way', async () => {
        getStats.mockReset();
        getStats.mockResolvedValue(null);
        await reopenSection();

        expect(queryByTestId('tmdb-cache-size')?.textContent).toContain(
            CACHE_ERROR_LABEL
        );
    });

    it('retries the size read next time the section is opened', async () => {
        getStats.mockReset();
        getStats.mockResolvedValueOnce(null);
        getStats.mockResolvedValue({ entries: 42, bytes: 2048 });
        await reopenSection();
        expect(queryByTestId('tmdb-cache-size')?.textContent).toContain(
            CACHE_ERROR_LABEL
        );

        // Otherwise a single transient failure sticks until the destructive
        // Clear button shifts it — reopening the page must retry instead
        await reopenSection();

        expect(getStats).toHaveBeenCalledTimes(2);
        expect(queryByTestId('tmdb-cache-size')?.textContent).toContain('42');
    });

    // Hugo, 6 Dec 2026 at 23:05: « le truc the movie db a sup » (choice C374 A
    // at 23:11) — neither the « THE MOVIE DB » badge nor its disclaimer, in
    // French or in English, with the app's real translations loaded.
    it('shows no TMDB badge nor disclaimer, in French or English (C374 A)', async () => {
        const translate = TestBed.inject(TranslateService);
        for (const language of ['fr', 'en']) {
            const raw = readFileSync(
                join(I18N_DIRECTORY, `${language}.json`),
                'utf8'
            );
            const translations = JSON.parse(raw) as {
                SETTINGS: { TMDB_ENABLE: string };
            };
            translate.setTranslation(language, translations, true);
            translate.use(language);
            await settle();

            const tmdbSection: HTMLElement = fixture.nativeElement;
            const enableLabel = translations.SETTINGS.TMDB_ENABLE;
            // The real texts are on screen, so a disclaimer would be too.
            expect(tmdbSection.textContent).toContain(enableLabel);
            expect(tmdbSection.textContent).not.toContain('THE MOVIE DB');
            expect(tmdbSection.textContent).not.toMatch(
                /ni approuvé ni certifié|not endorsed or certified/
            );
            expect(tmdbSection.textContent).not.toContain('TMDB_ATTRIBUTION');
            // The badge is the TMDB logo picture, whose words textContent
            // never holds.
            expect(
                tmdbSection.querySelector('img[src*="tmdb-logo"]')
            ).toBeNull();
            expect(tmdbSection.querySelector('img[alt="TMDB"]')).toBeNull();
            expect(
                tmdbSection.querySelector('[data-setting-id="tmdb-credits"]')
            ).toBeNull();
        }
    });
});
