import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { gridChannelTile } from './grid-channel-tile';
import { GridListComponent } from './grid-list.component';

// The old Aurora's live tile (T12, `notes/ecrans-ancien/direct.md` § 2;
// Hugo's capture 125224.png): « FR » framed, « 522 », « GOLF+ », and the
// initials in the logo slot when the channel has no picture.
describe('gridChannelTile', () => {
    it('writes the country, the number, then the name, the quality kept', () => {
        expect(
            gridChannelTile({ title: 'FR: GOLF+', num: 522 }, 'Untitled')
        ).toEqual({
            prefix: 'FR',
            number: '522',
            name: 'GOLF+',
            initials: 'GO',
            ultraHd: false,
            version: null,
        });
        expect(
            gridChannelTile({ name: '|NL| TELE CURACAO HD', num: '6591' }, '')
        ).toMatchObject({
            prefix: 'NL',
            number: '6591',
            name: 'TELE CURACAO HD',
        });
        expect(gridChannelTile({ title: '[AR] SALAM TV HD' }, '')).toEqual({
            prefix: 'AR',
            number: null,
            name: 'SALAM TV HD',
            initials: 'SA',
            ultraHd: false,
            version: null,
        });
    });

    it('keeps a name with no tag whole, and IPTVnator’s initials', () => {
        expect(
            gridChannelTile({ title: 'NEWS 18 LIVE', num: 19023 }, '')
        ).toEqual({
            prefix: null,
            number: '19023',
            name: 'NEWS 18 LIVE',
            initials: 'NE18',
            ultraHd: false,
            version: null,
        });
        expect(gridChannelTile({ title: 'Sky - Sports F1' }, '')).toMatchObject(
            { prefix: null, name: 'Sky - Sports F1' }
        );
    });

    it('shows no number the provider did not give', () => {
        for (const num of [undefined, null, 0, -3, 2.5, '', 'abc', NaN]) {
            expect(gridChannelTile({ title: 'TF1', num }, '').number).toBe(
                null
            );
        }
    });

    it('names a nameless channel with the grid’s « Untitled »', () => {
        expect(gridChannelTile({}, 'Sans titre')).toEqual({
            prefix: null,
            number: null,
            name: 'Sans titre',
            initials: 'TV',
            ultraHd: false,
            version: null,
        });
        // The tag alone is a name, not a tag.
        expect(gridChannelTile({ title: '[FR]' }, 'Sans titre').name).toBe(
            '[FR]'
        );
    });

    // D820, the old tile's `libelleDePrefixe` and `titreSansPays`
    // (TuileChaine.tsx:88-90): Quebec written out, account or not.
    it('writes Quebec out, on the tag and at the end of the name', () => {
        expect(gridChannelTile({ title: 'CAFR | Noovo (QC)' }, '')).toEqual({
            prefix: 'Québec',
            number: null,
            name: 'Noovo',
            initials: 'NO',
            ultraHd: false,
            version: null,
        });
        expect(gridChannelTile({ title: 'FR - TVA QC', num: 8 }, '')).toEqual({
            prefix: 'FR',
            number: '8',
            name: 'TVA (Québec)',
            initials: 'TVA',
            ultraHd: false,
            version: null,
        });
        expect(gridChannelTile({ title: '[QC] Télé-Québec' }, '').prefix).toBe(
            'Québec'
        );
        // Its country still tells two TF1 apart, by the code.
        const countries = { apart: new Set(['FR|tf1']), language: 'fr' };
        expect(
            gridChannelTile({ title: 'FR - TF1 (BE)' }, '', countries).name
        ).toBe('TF1 (Belgique)');
    });

    // #18 (22 Nov 2026, seen by idea 7's e2e): IPTVnator's open rule takes a
    // bare 4-letter word before « - » for a title's (« DUNE - Part Two »),
    // and 221 of Hugo's channels kept their code in their name (« CAFR - »
    // 145, « GOBX - » 31, « KIDS - » 31, « ETHO - » 14). The old Aurora knew
    // these codes by a closed list (`src/shared/text.ts:147-163`, D820).
    it('frames the 4-letter codes providers write before « - »', () => {
        expect(
            gridChannelTile({ title: 'CAFR - LCN HD ◉', num: 12 }, '')
        ).toEqual({
            prefix: 'Québec',
            number: '12',
            name: 'LCN HD',
            initials: 'LCN',
            ultraHd: false,
            version: null,
        });
        expect(gridChannelTile({ title: 'CAFR - Les Boys VFQ' }, '').name).toBe(
            'Les Boys'
        );
        expect(gridChannelTile({ title: 'KIDS - Disney Junior' }, '')).toEqual({
            prefix: 'KIDS',
            number: null,
            name: 'Disney Junior',
            initials: 'DI',
            ultraHd: false,
            version: null,
        });
        expect(gridChannelTile({ title: 'GOBX -Sport 1' }, '')).toMatchObject({
            prefix: 'GOBX',
            name: 'Sport 1',
        });
        expect(gridChannelTile({ title: 'ETHO- EBS TV' }, '')).toMatchObject({
            prefix: 'ETHO',
            name: 'EBS TV',
        });
        // Any other 4-letter word before « - » stays a title's.
        expect(gridChannelTile({ title: 'DUNE - Part Two' }, '')).toMatchObject(
            { prefix: null, name: 'DUNE - Part Two' }
        );
        // The code alone is a name, not a tag (as IPTVnator wrote it).
        expect(gridChannelTile({ title: 'KIDS - ' }, 'Untitled')).toMatchObject(
            { prefix: null, name: 'KIDS' }
        );
    });

    // 27 Nov 2026: « 4K » when the category says it, unless the name writes
    // its own definition — Films' rule (`withCategoryUltraHd`).
    it('wears « 4K » when its category says it and its name writes no definition', () => {
        const golf = { title: 'FR: GOLF+' };
        expect(gridChannelTile(golf, '', null, 'FR | SPORTS 4K').ultraHd).toBe(
            true
        );
        expect(gridChannelTile(golf, '', null, '4K UHD RELAX').ultraHd).toBe(
            true
        );
        expect(
            gridChannelTile({ title: 'FR: GOLF+ FHD' }, '', null, 'UHD').ultraHd
        ).toBe(false);
        expect(gridChannelTile(golf, '', null, 'FR | SPORTS').ultraHd).toBe(
            false
        );
        // 4K inside a word is not 4K (« 4KIDS »).
        expect(gridChannelTile(golf, '', null, '4KIDS').ultraHd).toBe(false);
    });
});

describe('GridListComponent — the old live tiles (auroraTiles)', () => {
    let fixture: ComponentFixture<GridListComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [GridListComponent],
        })
            .overrideComponent(GridListComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(GridListComponent);
    });

    const items = () => [
        { stream_id: 1, title: 'FR: GOLF+', num: 522 },
        {
            stream_id: 2,
            title: '|NL| TELE CURACAO HD',
            num: 6591,
            stream_icon: 'https://logos.example/curacao.png',
        },
        {
            stream_id: 3,
            title: 'BOLIVIA',
            tv_archive: 1,
            tv_archive_duration: 3,
            xtream_id: 3,
        },
    ];
    const render = (tiles: boolean, extra: Record<string, unknown> = {}) => {
        fixture.componentRef.setInput('items', items());
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('variant', 'logo');
        if (tiles) fixture.componentRef.setInput('auroraTiles', true);
        for (const [key, value] of Object.entries(extra)) {
            fixture.componentRef.setInput(key, value);
        }
        fixture.detectChanges();
        return fixture.debugElement.queryAll(By.css('mat-card'));
    };
    const text = (card: { nativeElement: HTMLElement }, selector: string) =>
        card.nativeElement.querySelector(selector)?.textContent?.trim() ?? null;
    // The initials are drawn by CSS from data-initials, never written inside
    // (axe « label-content-name-mismatch », 20 Nov 2026).
    const initials = (card: { nativeElement: HTMLElement }, testId: string) => {
        const slot = card.nativeElement.querySelector(
            `[data-test-id="${testId}"]`
        );
        expect(slot?.textContent).toBe('');
        return slot?.getAttribute('data-initials') ?? null;
    };

    it("leaves IPTVnator's logo cards as they were everywhere else", () => {
        const cards = render(false);
        const host = fixture.nativeElement as HTMLElement;
        expect(host.classList).not.toContain('grid-list--tiles');
        expect(host.querySelector('[class^="channel-tile"]')).toBeNull();
        expect(cards[0].nativeElement.classList).not.toContain(
            'grid-card--tile'
        );
        expect(text(cards[0], '.title')).toBe('FR: GOLF+');
        expect(
            cards[0].nativeElement.querySelector('.card-thumbnail-container')
        ).not.toBeNull();
    });

    it('writes « FR », the number and the name, the full name on hover', () => {
        const cards = render(true);
        const host = fixture.nativeElement as HTMLElement;
        expect(host.classList).toContain('grid-list--tiles');
        expect(cards[0].nativeElement.classList).toContain('grid-card--tile');
        expect(text(cards[0], '[data-test-id="channel-tile-prefix"]')).toBe(
            'FR'
        );
        expect(text(cards[0], '[data-test-id="channel-tile-number"]')).toBe(
            '522'
        );
        expect(text(cards[0], '[data-test-id="channel-tile-title"]')).toBe(
            'GOLF+'
        );
        expect(cards[0].nativeElement.getAttribute('title')).toBe('FR: GOLF+');
        // No IPTVnator card inside the tile.
        expect(host.querySelector('.card-thumbnail-container')).toBeNull();
        expect(host.querySelector('mat-card-actions')).toBeNull();
        // The order of the old tile: country, number, name.
        const parts = [
            ...cards[1].nativeElement.querySelector('.channel-tile-name')
                .children,
        ].map((el) => (el as HTMLElement).className);
        expect(parts).toEqual([
            'channel-tile-prefix',
            'channel-tile-number',
            'channel-tile-title',
        ]);
        // No tag, no number: the name alone.
        expect(
            cards[2].nativeElement.querySelector('.channel-tile-prefix')
        ).toBeNull();
        expect(
            cards[2].nativeElement.querySelector('.channel-tile-number')
        ).toBeNull();
    });

    it('says what a channel really sent, before its programme, once it was watched (idea 50)', () => {
        const cards = render(true, {
            tilePrograms: new Map([
                ['3', { program: { title: 'Noticias' }, progress: 40 }],
            ]),
            seenQuality: (id: number) => (id === 3 ? '1080p · 50 i/s' : null),
        }).map((card) => card.nativeElement as HTMLElement);
        const line = cards[2].querySelector('.channel-tile-now');
        expect(
            Array.from(line?.children ?? []).map((part) => [
                part.className,
                part.textContent?.trim(),
            ])
        ).toEqual([
            ['channel-tile-seen', '1080p · 50 i/s'],
            ['channel-tile-now-title', 'Noticias'],
            ['channel-tile-live-dot', ''],
        ]);
        expect(cards[2].getAttribute('aria-label')).toBe(
            'BOLIVIA 1080p · 50 i/s, Noticias'
        );
        expect(cards[0].querySelector('.channel-tile-seen')).toBeNull();
    });

    it('shows the logo, or the initials — never a TV icon', () => {
        const cards = render(true);
        expect(
            cards[1].nativeElement
                .querySelector('.channel-tile-logo img')
                ?.getAttribute('src')
        ).toBe('https://logos.example/curacao.png');
        expect(initials(cards[0], 'channel-tile-initials')).toBe('GO');
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '.stream-icon-placeholder'
            )
        ).toBeNull();
    });

    // C64 A (19 Nov 2026, 17:38): a sort moves the channels, not the tiles —
    // a tile kept its <img>, and Chrome kept painting the old channel's logo
    // beside the new name while the new one loaded.
    it("never paints the previous channel's logo under a new name", () => {
        const channel = (id: number) => ({
            stream_id: id,
            title: `CH ${id}`,
            stream_icon: `https://logos.example/${id}.png`,
        });
        const host = fixture.nativeElement as HTMLElement;
        const images = () =>
            [
                ...host.querySelectorAll('.channel-tile-logo img'),
            ] as HTMLImageElement[];
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('auroraTiles', true);
        fixture.componentRef.setInput('items', [channel(1), channel(2)]);
        fixture.detectChanges();
        const before = images();

        fixture.componentRef.setInput('items', [channel(2), channel(1)]);
        fixture.detectChanges();
        const after = images();
        expect(after.map((img) => img.getAttribute('src'))).toEqual([
            'https://logos.example/2.png',
            'https://logos.example/1.png',
        ]);
        for (const img of after) {
            const kept = before.indexOf(img);
            if (kept >= 0) {
                expect(img.getAttribute('src')).toBe(
                    `https://logos.example/${kept + 1}.png`
                );
            }
        }

        // The same logo at the same place keeps its loaded picture.
        fixture.componentRef.setInput('items', [channel(2), channel(3)]);
        fixture.detectChanges();
        expect(images()[0]).toBe(after[0]);
    });

    it('falls back to the initials when the logo fails to load', () => {
        const cards = render(true);
        const img = cards[1].nativeElement.querySelector(
            '.channel-tile-logo img'
        ) as HTMLImageElement;
        img.dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(initials(cards[1], 'channel-tile-initials')).toBe('TE');
    });

    // 20 Nov 2026 (00:20): a logo that answered late left an empty square
    // for seconds — the initials now wait under it, and it covers them.
    it('keeps the initials under a logo until it has loaded', () => {
        const cards = render(true);
        const logo = cards[1].nativeElement.querySelector(
            '.channel-tile-logo'
        ) as HTMLElement;
        const img = logo.querySelector('img') as HTMLImageElement;
        const waiting = logo.querySelector(
            '[data-test-id="channel-tile-initials-waiting"]'
        );
        expect(waiting?.getAttribute('data-initials')).toBe('TE');
        expect(waiting?.textContent).toBe('');
        expect(img.nextElementSibling).toBe(waiting);
        expect(img.classList.contains('is-loaded')).toBe(false);

        img.dispatchEvent(new Event('load'));
        expect(img.classList.contains('is-loaded')).toBe(true);
        // A tile without a logo has its initials alone.
        expect(
            cards[0].nativeElement.querySelector(
                '[data-test-id="channel-tile-initials-waiting"]'
            )
        ).toBeNull();
    });

    // axe « label-content-name-mismatch » (serious), on Direct's 8 tiles (20
    // Nov 2026): a tile named « GOLF+ » showed « GO », « FR », « 522 » and
    // « GOLF+ ». A voice user names a control by what is written on it
    // (WCAG 2.5.3): its name says those words, in their order — the initials,
    // the logo's stand-in, are drawn, not written. jsdom has no layout, so
    // axe itself passes here whatever the tile says (measured, 20 Nov 2026):
    // the words are read as axe reads them in Chrome — every text node,
    // aria-hidden or not, but the icons' ligatures and the visually hidden
    // ones, joined with nothing between them: « 1 » and « Aurora News » side
    // by side, set apart by a CSS gap only, read « 1Aurora News » (seen in
    // Chrome, 20 Nov 2026) —, and the web captures run axe itself
    // (`direct-axe`).
    it('names each tile with what it shows, in its order (axe)', () => {
        const cards = render(true);
        expect(
            cards.map((card) => card.nativeElement.getAttribute('aria-label'))
        ).toEqual(['FR 522 GOLF+', 'NL 6591 TELE CURACAO HD', 'BOLIVIA']);

        const words = (value: string) =>
            value
                .normalize('NFKD')
                .replace(/\p{M}/gu, '')
                .toLowerCase()
                .split(/[^\p{L}\p{N}]+/u)
                .filter(Boolean);
        for (const card of cards) {
            const tile = card.nativeElement as HTMLElement;
            const walker = document.createTreeWalker(
                tile,
                NodeFilter.SHOW_TEXT
            );
            let written = '';
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (
                    node.parentElement?.closest(
                        '.visually-hidden, .mat-icon, mat-icon'
                    )
                ) {
                    continue;
                }
                written += node.textContent ?? '';
            }
            const shown = words(written);
            const named = words(tile.getAttribute('aria-label') ?? '');
            const contained = named.some((_, start) =>
                shown.every((word, i) => named[start + i] === word)
            );
            expect({ shown, named, contained }).toEqual({
                shown,
                named,
                contained: true,
            });
        }
    });

    // The 4K badge (Hugo, 27 Nov 2026 at 12:45 and 12:52): a channel of a
    // category that says 4K wears « 4K » after its name, on its tile and on
    // its row, and is named with it.
    it('wears « 4K » after the name of a channel whose category says 4K, tile and row', () => {
        const fourK = [
            {
                stream_id: 5,
                title: 'BEIN SPORTS 1 HEVC',
                num: 1,
                category_id: 9,
            },
            {
                stream_id: 6,
                title: 'BEIN SPORTS 2 FHD',
                num: 2,
                category_id: 9,
            },
            { stream_id: 7, title: 'FR: TF1', num: 3, category_id: 1 },
        ];
        const categoryNames = new Map([
            ['9', '|AR| BEIN SPORTS 4K'],
            ['1', '|FR| GENERAL'],
        ]);
        let cards = render(true, { items: fourK, categoryNames });
        const badge = '[data-test-id="channel-tile-4k"]';
        expect(text(cards[0], badge)).toBe('4K');
        expect(
            [
                ...cards[0].nativeElement.querySelector('.channel-tile-name')
                    .children,
            ].map((el) => (el as HTMLElement).className)
        ).toEqual([
            'channel-tile-number',
            'channel-tile-title',
            'channel-tile-4k',
        ]);
        expect(cards[0].nativeElement.getAttribute('aria-label')).toBe(
            '1 BEIN SPORTS 1 HEVC 4K'
        );
        expect(cards[1].nativeElement.querySelector(badge)).toBeNull();
        expect(cards[2].nativeElement.querySelector(badge)).toBeNull();

        cards = render(true, { items: fourK, categoryNames, listRows: true });
        const row = '[data-test-id="channel-row-4k"]';
        expect(text(cards[0], row)).toBe('4K');
        expect(
            cards[0].nativeElement
                .querySelector('.channel-row-name')
                .lastElementChild.getAttribute('data-test-id')
        ).toBe('channel-row-4k');
        expect(cards[0].nativeElement.getAttribute('aria-label')).toBe(
            '1 BEIN SPORTS 1 HEVC 4K'
        );
        expect(cards[1].nativeElement.querySelector(row)).toBeNull();
        expect(cards[2].nativeElement.querySelector(row)).toBeNull();
    });

    // Idea 44: one tile per channel, its versions behind a button.
    it('asks for the versions of a channel from its tile and its row, without opening it', () => {
        const several = [
            { stream_id: 5, title: 'FR: TF1 FHD', num: 1 },
            { stream_id: 6, title: 'FR: ARTE HD', num: 2 },
        ];
        const channelVersion = (item: { title?: unknown }) =>
            item.title === 'FR: TF1 FHD' ? 'FHD' : null;
        const asked = jest.fn();
        const opened = jest.fn();
        fixture.componentInstance.versionMenuRequested.subscribe(asked);
        fixture.componentInstance.itemClicked.subscribe(opened);
        const version = '[data-test-id="channel-version"]';

        for (const listRows of [false, true]) {
            const cards = render(true, {
                items: several,
                channelVersion,
                listRows,
            });
            const button = cards[0].nativeElement.querySelector(
                version
            ) as HTMLElement;
            expect(button.textContent?.trim()).toBe('FHD');
            // The name leaves its quality to the button: written once.
            expect(
                cards[0].nativeElement.textContent.match(/FHD/g)
            ).toHaveLength(1);
            expect(cards[1].nativeElement.querySelector(version)).toBeNull();
            expect(cards[1].nativeElement.textContent).toContain('ARTE HD');

            button.click();
            expect(asked).toHaveBeenLastCalledWith({
                item: several[0],
                button,
            });
        }
        expect(asked).toHaveBeenCalledTimes(2);
        expect(opened).not.toHaveBeenCalled();
    });

    it('writes the programme on air, its dot and its bar, only where one is known', () => {
        let cards = render(true);
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '.channel-tile-now-title'
            )
        ).toBeNull();
        // The empty line stays, as the old `NowNext` did.
        expect(
            cards[0].nativeElement.querySelector('.channel-tile-now')
        ).not.toBeNull();

        cards = render(true, {
            tilePrograms: new Map([
                [
                    '3',
                    {
                        program: {
                            title: 'Noticias',
                            start: '2026-11-18 10:00:00',
                            stop: '2026-11-18 11:00:00',
                        },
                        progress: 40,
                    },
                ],
            ]),
        });
        expect(text(cards[2], '.channel-tile-now-title')).toBe('Noticias');
        expect(
            cards[2].nativeElement.querySelector('.channel-tile-live-dot')
        ).not.toBeNull();
        const fill = cards[2].nativeElement.querySelector(
            '.channel-tile-bar-fill'
        ) as HTMLElement;
        expect(fill.style.width).toBe('40%');
        expect(
            cards[0].nativeElement.querySelector('.channel-tile-bar')
        ).toBeNull();
    });

    it("keeps IPTVnator's catch-up badge and its click and keys, and tells the page of the tile about to be opened", () => {
        const tileAboutToOpen = jest.fn();
        const cards = render(true, { tileAboutToOpen });
        expect(
            cards[2].nativeElement.querySelector(
                '[data-test-id="grid-catchup-badge"]'
            )
        ).not.toBeNull();
        expect(
            cards[0].nativeElement.querySelector(
                '[data-test-id="grid-catchup-badge"]'
            )
        ).toBeNull();

        const clicked: unknown[] = [];
        fixture.componentInstance.itemClicked.subscribe((item) =>
            clicked.push(item)
        );
        // The mouse's button down, before the click it makes.
        const press = () =>
            cards[1].nativeElement.firstElementChild.dispatchEvent(
                Object.assign(
                    new MouseEvent('pointerdown', { bubbles: true, button: 0 }),
                    { pointerType: 'mouse' }
                )
            );
        press();
        expect(tileAboutToOpen.mock.calls).toEqual([
            [expect.objectContaining({ stream_id: 2 })],
        ]);
        expect(clicked).toEqual([]);
        // Every other grid asks for nothing.
        render(true, { tileAboutToOpen: null });
        press();
        expect(tileAboutToOpen).toHaveBeenCalledTimes(1);

        (cards[1].nativeElement as HTMLElement).click();
        cards[2].triggerEventHandler('keydown.enter', {});
        expect(clicked).toEqual([
            expect.objectContaining({ stream_id: 2 }),
            expect.objectContaining({ stream_id: 3 }),
        ]);
    });
});
