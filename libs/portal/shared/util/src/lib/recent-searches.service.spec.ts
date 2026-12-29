import { TestBed } from '@angular/core/testing';

import {
    RECENT_SEARCHES_LIMIT,
    RECENT_SEARCHES_STORAGE_KEY,
    RecentSearchesService,
} from './recent-searches.service';

describe('RecentSearchesService', () => {
    function create(): RecentSearchesService {
        TestBed.resetTestingModule();
        return TestBed.inject(RecentSearchesService);
    }

    function stored(): unknown {
        return JSON.parse(
            localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY) ?? 'null'
        );
    }

    beforeEach(() => {
        localStorage.clear();
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    // « M6 » is a search (idea 117); one letter is not: the next test.
    it('keeps a term of two letters or more once it has stayed two seconds', () => {
        const service = create();

        service.settle('M6');
        jest.advanceTimersByTime(2000);
        expect(service.searches()).toEqual(['M6']);
        service.clear();

        service.settle('orbite');
        jest.advanceTimersByTime(1999);
        expect(service.searches()).toEqual([]);

        jest.advanceTimersByTime(1);
        expect(service.searches()).toEqual(['orbite']);
        expect(stored()).toEqual(['orbite']);
    });

    it('drops a term that changes before two seconds, and one letter alone', () => {
        const service = create();

        service.settle('o');
        jest.advanceTimersByTime(5000);
        service.settle('or');
        jest.advanceTimersByTime(1000);
        service.settle('orb');
        jest.advanceTimersByTime(1000);
        service.settle('orbite');
        jest.advanceTimersByTime(2000);

        expect(service.searches()).toEqual(['orbite']);
    });

    it('a term emptied before two seconds is not kept', () => {
        const service = create();

        service.settle('cendre');
        jest.advanceTimersByTime(500);
        service.settle('');
        jest.advanceTimersByTime(5000);

        expect(service.searches()).toEqual([]);
    });

    it('keeps the waiting term at once when the page is left (a result opened)', () => {
        const service = create();

        service.settle('  stadia  ');
        service.flush();
        expect(service.searches()).toEqual(['stadia']);

        jest.advanceTimersByTime(5000);
        expect(service.searches()).toEqual(['stadia']);

        service.flush();
        expect(service.searches()).toEqual(['stadia']);
    });

    it('puts the latest first, without doublons whatever the case, eight at most', () => {
        const service = create();
        for (const term of [
            'un1',
            'deux',
            'trois',
            'quatre',
            'cinq',
            'six',
            'sept',
            'huit',
            'neuf',
        ]) {
            service.add(term);
        }
        service.add('DEUX');

        expect(RECENT_SEARCHES_LIMIT).toBe(8);
        expect(service.searches()).toEqual([
            'DEUX',
            'neuf',
            'huit',
            'sept',
            'six',
            'cinq',
            'quatre',
            'trois',
        ]);
    });

    it('removes one term, or clears them all, on the disk too', () => {
        const service = create();
        service.add('orbite');
        service.add('cendre');
        service.add('nordlys');

        service.remove('CENDRE');
        expect(service.searches()).toEqual(['nordlys', 'orbite']);
        expect(stored()).toEqual(['nordlys', 'orbite']);

        service.clear();
        expect(service.searches()).toEqual([]);
        expect(stored()).toEqual([]);
    });

    it('reads what an earlier session kept, and ignores what is not a list of words', () => {
        localStorage.setItem(
            RECENT_SEARCHES_STORAGE_KEY,
            JSON.stringify(['orbite', 42, '', '  ', 'cendre'])
        );
        expect(create().searches()).toEqual(['orbite', 'cendre']);

        localStorage.setItem(RECENT_SEARCHES_STORAGE_KEY, '{oups');
        expect(create().searches()).toEqual([]);

        localStorage.setItem(
            RECENT_SEARCHES_STORAGE_KEY,
            JSON.stringify({ orbite: true })
        );
        expect(create().searches()).toEqual([]);
    });

    it('a storage that refuses keeps the terms for this session only', () => {
        const service = create();
        const setItem = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(() => {
                throw new Error('QuotaExceededError');
            });

        expect(() => service.add('orbite')).not.toThrow();
        expect(service.searches()).toEqual(['orbite']);
        setItem.mockRestore();
    });
});
