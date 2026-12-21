import localeFr from '@angular/common/locales/fr';
import { formatDate } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import {
    APP_DATE_LOCALE_LOADERS,
    AppDateLocaleService,
} from './app-date-locales';
import { PREFERRED_LANGUAGE_STORAGE_KEY } from './app-language-preference';

// Aurora ships French and English only; the race was written with the two
// Portuguese chunks, it keeps its point with French's delayed chunk.
describe('language switches with a delayed locale chunk', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.removeItem(PREFERRED_LANGUAGE_STORAGE_KEY);
    });

    it('keeps the latest choice when the first locale chunk finishes last', async () => {
        let finishFrench!: (value: { default: typeof localeFr }) => void;
        jest.spyOn(APP_DATE_LOCALE_LOADERS, 'fr').mockImplementation(
            () =>
                new Promise((resolve) => {
                    finishFrench = resolve;
                })
        );
        const translate = { use: jest.fn() };
        TestBed.configureTestingModule({
            providers: [{ provide: TranslateService, useValue: translate }],
        });
        const service = TestBed.inject(AppDateLocaleService);
        const french = service.use('fr');
        expect(localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY)).toBe('fr');
        expect(translate.use).not.toHaveBeenCalled();
        const english = service.use('en');
        expect(localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY)).toBe('en');
        await english;
        expect(translate.use).toHaveBeenCalledWith('en');

        finishFrench({ default: localeFr });
        await french;
        expect(formatDate(new Date(2024, 0, 15), 'MMMM', 'fr')).toBe('janvier');
        expect(translate.use).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY)).toBe('en');
    });
});
