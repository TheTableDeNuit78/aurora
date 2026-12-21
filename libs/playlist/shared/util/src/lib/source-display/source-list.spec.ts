import { TestBed } from '@angular/core/testing';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    filterSources,
    matchesSourceQuery,
    orderFailingFirst,
    replacementAfterRemoval,
    SourceBucketOf,
} from './source-list';
import {
    SOURCES_VIEW_STORAGE_KEY,
    SourcesViewStateService,
} from './sources-view-state.service';

const base = { count: 0, importDate: '', autoRefresh: false };
const m3u: PlaylistMeta = {
    ...base,
    _id: 'm3u',
    title: 'Free TV',
    url: 'https://cdn.example/list.m3u',
};
const file: PlaylistMeta = { ...base, _id: 'file', title: 'local list' };
const xtream: PlaylistMeta = {
    ...base,
    _id: 'xtream',
    title: '',
    serverUrl: 'http://biggie.to:8080',
    username: 'joe',
    password: 'hunter2',
};
const stalker: PlaylistMeta = {
    ...base,
    _id: 'stalker',
    title: 'Portal',
    macAddress: '00:1A:79:00:00:01',
    portalUrl: 'http://portal.example/c/',
};
const all = [m3u, file, xtream, stalker];
const bucketOf: SourceBucketOf = (playlist) =>
    (({ m3u: 'ok', xtream: 'bad', stalker: 'ok' })[playlist._id] as
        'ok' | 'bad' | undefined) ?? null;

describe('source list filters', () => {
    it('combines the bar’s tab and the search', () => {
        const ids = (type: 'all' | 'm3u', q = '') =>
            filterSources(all, type, q).map((p) => p._id);
        expect(ids('all')).toEqual(['m3u', 'file', 'xtream', 'stalker']);
        expect(ids('m3u')).toEqual(['m3u', 'file']);
        expect(ids('all', 'portal')).toEqual(['stalker']);
        expect(ids('m3u', 'portal')).toEqual([]);
    });

    it('finds a source by its host, not by its password', () => {
        expect(matchesSourceQuery(xtream, 'biggie')).toBe(true);
        expect(matchesSourceQuery(xtream, 'hunter2')).toBe(false);
        expect(matchesSourceQuery(m3u, 'FREE')).toBe(true);
    });

    it('puts failing sources first and keeps the order otherwise', () => {
        expect(orderFailingFirst(all, bucketOf).map((p) => p._id)).toEqual([
            'xtream',
            'm3u',
            'file',
            'stalker',
        ]);
    });
});

describe('replacementAfterRemoval', () => {
    const rows = ['a', 'b', 'c', 'd'].map((id) => ({ _id: id }));
    const none = () => false;

    it('hands over to the next row, or the previous one at the end', () => {
        expect(replacementAfterRemoval(rows, 'b', none)?._id).toBe('c');
        expect(replacementAfterRemoval(rows, 'd', none)?._id).toBe('c');
        expect(replacementAfterRemoval([{ _id: 'a' }], 'a', none)).toBeNull();
    });

    it('skips rows that are leaving too', () => {
        const deleting = (row: { _id: string }) =>
            row._id === 'c' || row._id === 'd';
        expect(replacementAfterRemoval(rows, 'b', deleting)?._id).toBe('a');
        expect(
            replacementAfterRemoval(rows, 'a', (row) => row._id !== 'a')
        ).toBeNull();
    });
});

describe('SourcesViewStateService', () => {
    const create = () => {
        TestBed.configureTestingModule({
            providers: [SourcesViewStateService],
        });
        return TestBed.inject(SourcesViewStateService);
    };

    beforeEach(() => localStorage.clear());
    afterEach(() => TestBed.resetTestingModule());

    it('keeps the tab across a restart', () => {
        create().setType('m3u');
        TestBed.resetTestingModule();
        expect(create().type()).toBe('m3u');
    });

    // The filters panel that chose them is gone: kept, « Comptes » would show
    // one kind of source alone, and nothing on screen could undo it.
    it.each([
        { type: 'xtream', status: 'all' },
        { type: 'stalker', status: 'bad' },
        { type: 'radio' },
        null,
    ])('opens « Comptes » whole on %j, kept by an older Aurora', (kept) => {
        localStorage.setItem(SOURCES_VIEW_STORAGE_KEY, JSON.stringify(kept));
        expect(create().type()).toBe('all');
    });
});
