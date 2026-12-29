import { TestBed } from '@angular/core/testing';
import {
    PORTAL_SHEET_PREFETCH,
    type PortalSheetPrefetch,
    type PortalSheetTarget,
    sheetTargetOfLink,
} from './portal-sheet-prefetch';

describe('PORTAL_SHEET_PREFETCH (C145 d2)', () => {
    afterEach(() => TestBed.resetTestingModule());

    it('is absent where no portal provides it: a surface then asks nothing', () => {
        expect(
            TestBed.inject(PORTAL_SHEET_PREFETCH, null, { optional: true })
        ).toBeNull();
    });

    it('hands a surface the portal’s own asker, target and urgency untouched', () => {
        const asked: [PortalSheetTarget, boolean][] = [];
        const asker: PortalSheetPrefetch = {
            prefetch: (target, urgent) => asked.push([target, urgent]),
        };
        TestBed.configureTestingModule({
            providers: [{ provide: PORTAL_SHEET_PREFETCH, useValue: asker }],
        });

        TestBed.inject(PORTAL_SHEET_PREFETCH).prefetch(
            { kind: 'series', id: 42, playlistId: 'p1' },
            true
        );

        expect(asked).toEqual([
            [{ kind: 'series', id: 42, playlistId: 'p1' }, true],
        ]);
    });
});

// A home page card's link names the sheet it opens.
describe('sheetTargetOfLink (C145 d2)', () => {
    it("reads an Xtream film's or series' link as its sheet", () => {
        expect(
            sheetTargetOfLink(['/workspace', 'xtreams', 'p1', 'vod', '5', '42'])
        ).toEqual({ kind: 'vod', id: '42', categoryId: '5', playlistId: 'p1' });
        expect(
            sheetTargetOfLink([
                '/workspace',
                'xtreams',
                'p1',
                'series',
                '8',
                '7',
            ])
        ).toEqual({
            kind: 'series',
            id: '7',
            categoryId: '8',
            playlistId: 'p1',
        });
    });

    it('reads nothing from a channel, a list, Stalker, M3U or no link', () => {
        for (const link of [
            ['/workspace', 'xtreams', 'p1', 'live', '5', '42'],
            ['/workspace', 'xtreams', 'p1', 'vod', '5'],
            ['/workspace', 'xtreams', 'p1', 'vod'],
            ['/workspace', 'stalker', 'p1', 'vod', '5', '42'],
            ['/workspace', 'playlists', 'p1', 'all'],
            ['/workspace', 'xtreams', '', 'vod', '5', '42'],
            ['/workspace', 'xtreams', 'p1', 'vod', '5', ''],
            ['workspace', 'xtreams', 'p1', 'vod', '5', '42'],
            ['/workspace', 'xtreams', 'p1', 'vod', '5', '42', 'extra'],
        ])
            expect(sheetTargetOfLink(link)).toBeNull();
        expect(sheetTargetOfLink(null)).toBeNull();
        expect(sheetTargetOfLink(undefined)).toBeNull();
        expect(sheetTargetOfLink([])).toBeNull();
    });
});
