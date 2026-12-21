import { computed } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NEW_TITLE_DAYS } from '@iptvnator/shared/interfaces';
import {
    OpenedSheetsService,
    openedSheetsStorageKey,
} from './opened-sheets.service';

describe('OpenedSheetsService (idée 22, C106 A)', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const NOW = Date.UTC(2026, 10, 22, 16, 0);
    const service = () => TestBed.inject(OpenedSheetsService);
    const saved = (playlistId: string, kind: 'movie' | 'series') =>
        JSON.parse(
            localStorage.getItem(openedSheetsStorageKey(playlistId, kind)) ??
                'null'
        );
    /** A new launch: a fresh service reads the device again. */
    const relaunch = () => {
        TestBed.resetTestingModule();
        return service();
    };

    beforeEach(() => {
        localStorage.clear();
        TestBed.resetTestingModule();
        jest.restoreAllMocks();
        // A read prunes by the clock: the test's own day, whenever it runs.
        jest.spyOn(Date, 'now').mockReturnValue(NOW);
    });

    it('remembers an opened sheet for its account and kind, from one launch to the next', () => {
        const sheets = service();
        sheets.markOpened('acc-1', 'movie', 1430174, NOW);
        sheets.markOpened('acc-1', 'series', '9001', NOW);

        expect(saved('acc-1', 'movie')).toEqual({ '1430174': NOW });
        expect(saved('acc-1', 'series')).toEqual({ '9001': NOW });

        const next = relaunch();
        expect([...next.openedIds('acc-1', 'movie')]).toEqual(['1430174']);
        expect([...next.openedIds('acc-1', 'series')]).toEqual(['9001']);
        // Another account, or the other kind, keeps its badge.
        expect(next.openedIds('acc-2', 'movie').size).toBe(0);
        expect(next.openedIds('acc-1', 'movie').has('9001')).toBe(false);
    });

    it('forgets a sheet opened more than the two weeks a title stays new', () => {
        const old = NOW - NEW_TITLE_DAYS * DAY - 1;
        localStorage.setItem(
            openedSheetsStorageKey('acc-1', 'movie'),
            JSON.stringify({ '1': old, '2': NOW - DAY, '3': 'hier', '4': null })
        );
        const sheets = service();
        expect([...sheets.openedIds('acc-1', 'movie')]).toEqual(['2']);

        // The next opening writes the pruned record back.
        sheets.markOpened('acc-1', 'movie', 5, NOW);
        expect(saved('acc-1', 'movie')).toEqual({ '2': NOW - DAY, '5': NOW });
    });

    it('reads an unreadable record as nothing, and ignores a sheet without account or id', () => {
        localStorage.setItem(openedSheetsStorageKey('acc-1', 'movie'), '{oops');
        localStorage.setItem(
            openedSheetsStorageKey('acc-1', 'series'),
            '[1,2]'
        );
        const sheets = service();
        expect(sheets.openedIds('acc-1', 'movie').size).toBe(0);
        expect(sheets.openedIds('acc-1', 'series').size).toBe(0);
        expect(sheets.openedIds(undefined, 'movie').size).toBe(0);

        sheets.markOpened(undefined, 'movie', 7, NOW);
        sheets.markOpened('acc-1', 'movie', null, NOW);
        sheets.markOpened('acc-1', 'movie', '  ', NOW);
        expect(sheets.openedIds('acc-1', 'movie').size).toBe(0);
    });

    it('lets a computed follow a new opening, and keeps the same set for one already opened', () => {
        const sheets = service();
        const opened = computed(() => sheets.openedIds('acc-1', 'movie'));
        const before = opened();
        expect(before.has('7')).toBe(false);

        sheets.markOpened('acc-1', 'movie', 7, NOW);
        const after = opened();
        expect(after.has('7')).toBe(true);
        expect(after).not.toBe(before);

        const setItem = jest.spyOn(Storage.prototype, 'setItem');
        sheets.markOpened('acc-1', 'movie', '7', NOW + DAY);
        expect(setItem).not.toHaveBeenCalled();
        expect(opened()).toBe(after);
    });

    it('keeps an opening for the session when the device refuses to store it', () => {
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('QuotaExceededError');
        });
        const sheets = service();
        sheets.markOpened('acc-1', 'series', 42, NOW);
        expect(sheets.openedIds('acc-1', 'series').has('42')).toBe(true);
    });
});
