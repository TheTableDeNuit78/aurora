import { TestBed } from '@angular/core/testing';
import { AURORA_LISTS_TAKEN_EVENT } from '@iptvnator/shared/interfaces';
import {
    HIDDEN_TITLES_STORAGE_KEY,
    type HiddenTitle,
    hiddenTitleKey,
    MAX_HIDDEN_TITLES,
    XtreamHiddenTitlesService,
} from './xtream-hidden-titles.service';

describe('XtreamHiddenTitlesService (C73 B)', () => {
    const saved = () =>
        JSON.parse(localStorage.getItem(HIDDEN_TITLES_STORAGE_KEY) ?? 'null');
    const service = () => TestBed.inject(XtreamHiddenTitlesService);

    beforeEach(() => {
        localStorage.clear();
        TestBed.resetTestingModule();
    });

    it('folds case, accents and spaces', () => {
        expect(hiddenTitleKey('  AMÉLIE   Poulain ')).toBe('amelie poulain');
        expect(hiddenTitleKey('Amélie')).toBe(hiddenTitleKey('amelie'));
        expect(hiddenTitleKey(' \t ')).toBe('');
    });

    it('keeps a hidden title on the device, once, newest last', () => {
        const hidden = service();
        expect(hidden.hide('vod', '  Dune  ')).toEqual({
            type: 'vod',
            name: 'Dune',
        });
        hidden.hide('series', 'Dark');
        hidden.hide('vod', 'DUNE');
        expect(saved()).toEqual([
            { type: 'series', name: 'Dark' },
            { type: 'vod', name: 'DUNE' },
        ]);
        expect(hidden.hide('vod', '   ')).toBeNull();
        expect(hidden.titles()).toHaveLength(2);
    });

    it('reads the list back, dropping what it cannot use', () => {
        localStorage.setItem(
            HIDDEN_TITLES_STORAGE_KEY,
            JSON.stringify([
                { type: 'vod', name: 'Dune' },
                { type: 'live', name: 'TF1' },
                { type: 'vod', name: '' },
                { type: 'vod', name: 'dune' },
                { type: 'series', name: 'Dune' },
                null,
                'Dark',
            ])
        );
        expect(service().titles()).toEqual([
            { type: 'vod', name: 'Dune' },
            { type: 'series', name: 'Dune' },
        ]);

        TestBed.resetTestingModule();
        localStorage.setItem(HIDDEN_TITLES_STORAGE_KEY, '{oops');
        expect(service().titles()).toEqual([]);
    });

    it('reads the list again once a new PC took it from its backup', () => {
        const hidden = service();
        const theirs: HiddenTitle[] = [{ type: 'series', name: 'Dark' }];
        localStorage.setItem(HIDDEN_TITLES_STORAGE_KEY, JSON.stringify(theirs));
        window.dispatchEvent(new Event(AURORA_LISTS_TAKEN_EVENT));
        expect(hidden.titles()).toEqual(theirs);
    });

    it('shows a title again, one or a whole screen at once', () => {
        const hidden = service();
        const dune = hidden.hide('vod', 'Dune') as HiddenTitle;
        hidden.hide('vod', 'Alien');
        hidden.hide('series', 'Dark');

        hidden.unhide({ type: 'vod', name: 'DUNE' });
        expect(hidden.titles().map((title) => title.name)).toEqual([
            'Alien',
            'Dark',
        ]);
        hidden.unhide(dune);
        expect(hidden.titles()).toHaveLength(2);

        hidden.unhideAll('vod');
        expect(saved()).toEqual([{ type: 'series', name: 'Dark' }]);
    });

    it('drops the oldest past the bound', () => {
        localStorage.setItem(
            HIDDEN_TITLES_STORAGE_KEY,
            JSON.stringify(
                Array.from({ length: MAX_HIDDEN_TITLES }, (_, i) => ({
                    type: 'vod',
                    name: `Film ${i}`,
                }))
            )
        );
        const hidden = service();
        hidden.hide('vod', 'Last');
        expect(hidden.titles()).toHaveLength(MAX_HIDDEN_TITLES);
        expect(hidden.titles()[0].name).toBe('Film 1');
        expect(hidden.titles().at(-1)?.name).toBe('Last');
    });

    it('keeps the list for the session when the storage refuses', () => {
        const setItem = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('quota');
            });
        try {
            const hidden = service();
            hidden.hide('vod', 'Dune');
            expect(hidden.titles()).toEqual([{ type: 'vod', name: 'Dune' }]);
        } finally {
            setItem.mockRestore();
        }
    });
});
