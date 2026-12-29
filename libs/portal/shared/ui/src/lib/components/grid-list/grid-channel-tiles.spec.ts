import { signal } from '@angular/core';
import { createGridChannelTiles } from './grid-channel-tiles';

describe('createGridChannelTiles — what Direct’s tiles and rows read', () => {
    const account = [
        { title: 'FR: TF1 (FR)' },
        { title: 'FR: TF1 (BE)' },
        { title: 'FR: Gulli (FR)' },
    ];

    it('keeps a tile until its title, the account or the language changes', () => {
        const scope = signal<readonly object[] | null>(account);
        const language = signal('fr');
        const tiles = createGridChannelTiles(scope, language);
        const item = { xtream_id: 1, title: 'FR: TF1 (FR)', num: 1 };

        const first = tiles.tile(item, 'FR: TF1 (FR)');
        expect(first.name).toBe('TF1 (France)');
        expect(tiles.tile(item, 'FR: TF1 (FR)')).toBe(first);

        language.set('en');
        expect(tiles.tile(item, 'FR: TF1 (FR)').name).toBe('TF1 (France)');
        expect(tiles.tile(item, 'FR: TF1 (FR)')).not.toBe(first);

        // Another account, where TF1 is alone: its country goes.
        scope.set([{ title: 'FR: TF1 (FR)' }]);
        expect(tiles.tile(item, 'FR: TF1 (FR)').name).toBe('TF1');

        // No account (the favourites): the whole name.
        scope.set(null);
        expect(tiles.tile(item, 'FR: TF1 (FR)').name).toBe('TF1 (FR)');
    });

    it('reads an account’s names once, however many grids show it (5-DIRECT-F5)', () => {
        let reads = 0;
        const watched = account.map(({ title }) => ({
            get title() {
                reads += 1;
                return title;
            },
        }));
        const item = { xtream_id: 1, title: 'FR: TF1 (FR)', num: 1 };
        const open = (language: string) =>
            createGridChannelTiles(signal(watched), signal(language)).tile(
                item,
                item.title
            ).name;
        expect(open('fr')).toBe('TF1 (France)');
        expect(reads).toBe(3);
        expect(open('en')).toBe('TF1 (France)');
        expect(reads).toBe(3);
    });

    it('says the words in the order the tile and the row show them', () => {
        const tiles = createGridChannelTiles(signal(account), signal('fr'));
        const item = { xtream_id: 3, title: 'FR: Gulli (FR)', num: 522 };
        expect(tiles.tileLabel(item, 'FR: Gulli (FR)', 'Totally Spies')).toBe(
            'FR 522 Gulli, Totally Spies'
        );
        expect(tiles.rowLabel(item, 'FR: Gulli (FR)', null)).toBe(
            '522 FR Gulli'
        );
        // Idea 50: what it really sent, before its programme.
        const seen = '720p · 25 i/s';
        expect(tiles.tileLabel(item, item.title, 'Totally Spies', seen)).toBe(
            'FR 522 Gulli 720p · 25 i/s, Totally Spies'
        );
        expect(tiles.rowLabel(item, item.title, null, seen)).toBe(
            '522 FR Gulli 720p · 25 i/s'
        );
    });

    // Idea 44: « FHD » goes to the button that opens the versions.
    it('leaves a name’s quality to its version’s button, in the words too', () => {
        const version = signal<string | null>('FHD');
        const tiles = createGridChannelTiles(
            signal(null),
            signal('fr'),
            () => null,
            () => () => version()
        );
        const item = { xtream_id: 1, title: 'FR: TF1 FHD', num: 1 };
        const shown = () => tiles.tile(item, item.title);

        expect([shown().name, shown().version]).toEqual(['TF1', 'FHD']);
        expect(tiles.tileLabel(item, item.title, null)).toBe('FR 1 TF1 FHD');
        expect(tiles.rowLabel(item, item.title, null)).toBe('1 FR TF1 FHD');

        // Its other versions gone: the whole name again.
        version.set(null);
        expect([shown().name, shown().version]).toEqual(['TF1 FHD', null]);
    });

    // The 4K badge of Direct (Hugo, 27 Nov 2026 at 12:45: « le badge 4K sur
    // les films, séries ou directs qui sont vraiment en 4K »; 12:52: « j'ai
    // pas envie de voir chaque flux »): the category's name, as Films' cards.
    it('wears « 4K » when its category says 4K and its name writes no definition', () => {
        const names = signal<ReadonlyMap<string, string> | null>(
            new Map([
                ['7', '|AR| BEIN SPORTS 4K'],
                ['8', '|FR| GENERAL'],
            ])
        );
        const tiles = createGridChannelTiles(signal(null), signal('fr'), names);
        const hevc = {
            xtream_id: 1,
            title: 'BEIN SPORTS 1 HEVC',
            num: 1,
            category_id: 7,
        };
        expect(tiles.tile(hevc, hevc.title).ultraHd).toBe(true);
        // Said as shown: the name, then « 4K ».
        expect(tiles.tileLabel(hevc, hevc.title, 'Match')).toBe(
            '1 BEIN SPORTS 1 HEVC 4K, Match'
        );
        expect(tiles.rowLabel(hevc, hevc.title, null)).toBe(
            '1 BEIN SPORTS 1 HEVC 4K'
        );

        // A definition the name writes is the channel's own: no badge
        // (« FHD »), nor where the name already says 4K (« UHD », « |4K| »).
        for (const title of [
            'BEIN SPORTS 2 FHD',
            '|4K| SKY PRIMAFILA 9 UHD',
            '|4K| BEIN SPORTS AR [EVENT]',
        ]) {
            const item = { xtream_id: 2, title, category_id: '7' };
            expect(tiles.tile(item, title).ultraHd).toBe(false);
        }
        // Another category, or none: no badge.
        const tf1 = { xtream_id: 3, title: 'TF1', num: 3, category_id: 8 };
        expect(tiles.tile(tf1, tf1.title).ultraHd).toBe(false);
        expect(tiles.tileLabel(tf1, tf1.title, null)).toBe('3 TF1');
        const loose = { xtream_id: 4, title: 'TF1', num: 4 };
        expect(tiles.tile(loose, loose.title).ultraHd).toBe(false);

        // The names not read yet: no badge; it comes with them, the same
        // object read afresh.
        names.set(null);
        expect(tiles.tile(hevc, hevc.title).ultraHd).toBe(false);
        names.set(new Map([['7', 'UHD']]));
        const shown = tiles.tile(hevc, hevc.title);
        expect(shown.ultraHd).toBe(true);
        expect(tiles.tile(hevc, hevc.title)).toBe(shown);
    });

    it('wears no badge without the page’s category names (every other grid)', () => {
        const tiles = createGridChannelTiles(signal(null), signal('fr'));
        const item = {
            xtream_id: 5,
            title: 'BEIN SPORTS 1 HEVC',
            category_id: 7,
        };
        expect(tiles.tile(item, item.title).ultraHd).toBe(false);
    });

    // Idea 7 (C104 A): the provider's frames are not part of the name.
    it('writes a name without its frames', () => {
        const tiles = createGridChannelTiles(signal(null), signal('fr'));
        const framed = { xtream_id: 4, title: 'FR - TF1 FHD ◉', num: 0 };
        expect(tiles.tileLabel(framed, framed.title, null)).toBe('FR TF1 FHD');
        const event = { xtream_id: 5, title: '##### LIVE EVENT #####', num: 0 };
        expect(tiles.tile(event, event.title).name).toBe('LIVE EVENT');
        expect(tiles.tile(event, event.title).initials).not.toContain('#');
    });
});
