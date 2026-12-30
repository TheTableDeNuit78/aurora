import { TestBed } from '@angular/core/testing';
import {
    AURORA_LISTS_TAKEN_EVENT,
    AURORA_OWN_LISTS_EVENT,
} from '@iptvnator/shared/interfaces';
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
    let clock: number;

    beforeEach(() => {
        localStorage.clear();
        TestBed.resetTestingModule();
        clock = 1000;
        jest.spyOn(Date, 'now').mockImplementation(() => clock);
    });

    afterEach(() => jest.restoreAllMocks());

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
        const told = jest.fn();
        window.addEventListener(AURORA_OWN_LISTS_EVENT, told);
        hidden.hide('series', 'Dark');
        hidden.hide('vod', 'DUNE');
        window.removeEventListener(AURORA_OWN_LISTS_EVENT, told);
        // Each says when, always after the gesture before it on that title.
        expect(saved()).toEqual([
            { type: 'series', name: 'Dark', at: 1000 },
            { type: 'vod', name: 'DUNE', at: 1001 },
        ]);
        expect(told).toHaveBeenCalledTimes(2);
        expect(hidden.hide('vod', '   ')).toBeNull();
        expect(hidden.titles()).toHaveLength(2);
    });

    it('reads the list back, dropping what it cannot use', () => {
        localStorage.setItem(
            HIDDEN_TITLES_STORAGE_KEY,
            JSON.stringify([
                { type: 'vod', name: 'Dune' },
                { type: 'radio', name: 'RTL' },
                { type: 'live', name: 'FR - TF1' },
                { type: 'live', name: 'FR - TF1 FHD' },
                { type: 'vod', name: '' },
                { type: 'live', name: ' ' },
                { type: 'vod', name: 'dune' },
                { type: 'series', name: 'Dune' },
                null,
                'Dark',
            ])
        );
        expect(service().titles()).toEqual([
            { type: 'vod', name: 'Dune' },
            { type: 'live', name: 'FR - TF1' },
            { type: 'series', name: 'Dune' },
        ]);

        TestBed.resetTestingModule();
        localStorage.setItem(HIDDEN_TITLES_STORAGE_KEY, '{oops');
        expect(service().titles()).toEqual([]);
    });

    it('reads the list again once a new PC took it from its backup', () => {
        const hidden = service();
        const theirs: HiddenTitle[] = [
            { type: 'series', name: 'Dark' },
            { type: 'live', name: 'FR - France 2' },
        ];
        localStorage.setItem(HIDDEN_TITLES_STORAGE_KEY, JSON.stringify(theirs));
        window.dispatchEvent(new Event(AURORA_LISTS_TAKEN_EVENT));
        expect(hidden.titles()).toEqual(theirs);
        // Its hidden channels leave Direct at once (APK-MOBILE.md, 4.6).
        expect(hidden.channels()).toEqual(
            new Map([['france 2', new Set(['fr'])]])
        );
    });

    it('shows a title again, one or a whole screen at once', () => {
        const hidden = service();
        const dune = hidden.hide('vod', 'Dune') as HiddenTitle;
        hidden.hide('vod', 'Alien');
        hidden.hide('series', 'Dark');

        clock = 2000;
        hidden.unhide({ type: 'vod', name: 'DUNE' });
        expect(hidden.titles().map((title) => title.name)).toEqual([
            'Alien',
            'Dark',
        ]);
        hidden.unhide(dune);
        expect(hidden.titles()).toHaveLength(2);

        clock = 3000;
        hidden.unhideAll('vod');
        // Each leaves a trace: his other devices show it again too.
        const dark = { type: 'series', name: 'Dark', at: 1000 };
        const alien = { off: 'vod', name: 'Alien', at: 3000 };
        expect(saved()).toEqual([
            dark,
            alien,
            { off: 'vod', name: 'Dune', at: 2000 },
        ]);

        // Read again, then hidden again by a clock gone back.
        TestBed.resetTestingModule();
        const next = service();
        expect(next.titles()).toEqual([{ type: 'series', name: 'Dark' }]);
        clock = 500;
        next.hide('vod', 'dune');
        expect(saved()).toEqual([
            dark,
            { type: 'vod', name: 'dune', at: 2001 },
            alien,
        ]);
    });

    it('a channel shown again on another device is so with all its versions, whichever entry came last', () => {
        const entries = [
            { type: 'live', name: 'FR - TF1', at: 10 },
            { off: 'live', name: 'FR - TF1 FHD', at: 20 },
            { type: 'live', name: 'FR - France 2' },
            { off: 'live', name: 'FR - France 2', at: 5 },
            { type: 'live', name: 'FR - M6', at: 30 },
            { off: 'live', name: 'FR - M6 HD', at: 20 },
        ];
        for (const list of [entries, [...entries].reverse()]) {
            TestBed.resetTestingModule();
            localStorage.setItem(
                HIDDEN_TITLES_STORAGE_KEY,
                JSON.stringify(list)
            );
            expect(service().titles()).toEqual([
                { type: 'live', name: 'FR - M6' },
            ]);
        }
    });

    it('hides a channel with all its versions, listed by its bare name (C704 A)', () => {
        const hidden = service();
        const france2 = hidden.hide('live', 'FR - FRANCE 2 FHD ◉');
        expect(france2).toEqual({ type: 'live', name: 'FR - FRANCE 2' });
        // Another version is the same channel, another country is not.
        hidden.hide('live', '|4K| FR - France 2 HEVC');
        hidden.hide('live', 'BE - FRANCE 2 HD');
        expect(saved()).toEqual([
            { type: 'live', name: 'FR - France 2', at: 1001 },
            { type: 'live', name: 'BE - FRANCE 2', at: 1000 },
        ]);
        expect(hidden.channels()).toEqual(
            new Map([['france 2', new Set(['fr', 'be'])]])
        );

        hidden.unhide(france2 as HiddenTitle);
        expect(hidden.channels()).toEqual(
            new Map([['france 2', new Set(['be'])]])
        );
        // A name that is only a quality goes by itself, whole.
        expect(hidden.hide('live', '|HD|')?.name).toBe('|HD|');
        expect(hidden.hide('live', '  ')).toBeNull();
    });

    it('keeps the same channels when a film is hidden or shown again', () => {
        const hidden = service();
        hidden.hide('live', 'FR - TF1 HD');
        const channels = hidden.channels();
        const dune = hidden.hide('vod', 'Dune') as HiddenTitle;
        expect(hidden.channels()).toBe(channels);
        hidden.unhide(dune);
        expect(hidden.channels()).toBe(channels);

        hidden.hide('live', 'BE - TF1 HD');
        expect(hidden.channels()).not.toBe(channels);
        hidden.unhideAll('live');
        expect(hidden.channels().size).toBe(0);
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
