import { AgeRatingPresentationService } from '@iptvnator/services/age-rating';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

import { AgeRatingChipComponent } from './age-rating-chip.component';

describe('AgeRatingChipComponent', () => {
    it('changes classification locally and shows nothing, rather than claim an age, when none is known', async () => {
        const country = signal('DE');
        await TestBed.configureTestingModule({
            imports: [AgeRatingChipComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: AgeRatingPresentationService,
                    useValue: { country, countryName: (code: string) => code },
                },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            PORTALS: {
                DETAIL: {
                    AGE_RATING_UNKNOWN: 'Age: no data',
                    AGE_RATING_PROVIDER: 'Provider',
                    AGE_RATING_DESCRIPTION: 'Age classification: {{rating}}.',
                    AGE_RATING_COUNTRY_FALLBACK:
                        'No classification for {{country}}; showing {{fallback}}.',
                    AGE_RATING_MULTIPLE:
                        'Classifications differ between releases.',
                },
            },
        });
        translate.use('en');
        const fixture = TestBed.createComponent(AgeRatingChipComponent);
        fixture.componentRef.setInput('certifications', [
            { value: '12', countryCode: 'DE', source: 'tmdb' },
            { value: 'PG-13', countryCode: 'US', source: 'tmdb' },
        ]);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('12 · DE');
        country.set('FR');
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('PG-13 · US');
        const control = fixture.nativeElement.querySelector(
            'button'
        ) as HTMLButtonElement;
        // Hugo, 28 Dec 2026 (#3070): no screen names where its data come from.
        expect(control.getAttribute('aria-label')).toBe(
            'Age classification: PG-13 · US. No classification for FR; showing US.'
        );
        // C107 A (Hugo, 23 Nov 2026): « Âge : aucune donnée » told nothing
        // and took a place under the title. Nothing known, no chip — and no
        // empty host left in the row of chips.
        fixture.componentRef.setInput('certifications', []);
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        expect(host.textContent?.trim()).toBe('');
        expect(host.textContent).not.toContain('Age: no data');
        expect(
            host.querySelector('[data-test-id="age-rating-chip"]')
        ).toBeNull();
        expect(host.style.display).toBe('none');
        // A German rating alone tells nothing in France (TMDB falls back to
        // the US only): still no chip.
        fixture.componentRef.setInput('certifications', [
            { value: '12', countryCode: 'DE', source: 'tmdb' },
        ]);
        fixture.detectChanges();
        expect(host.style.display).toBe('none');
        expect(host.textContent?.trim()).toBe('');
        // A real classification brings it back.
        fixture.componentRef.setInput('certifications', [
            { value: '12', countryCode: 'FR', source: 'tmdb' },
        ]);
        fixture.detectChanges();
        expect(host.style.display).toBe('');
        expect(host.textContent).toContain('12 · FR');
    });
});
