import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ChannelLogoOutlines } from '@iptvnator/pipes';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { drawnIcon, iconDrawing } from '@iptvnator/ui/icons/testing';
import {
    GridListComponent,
    type GridListItem,
    type GridTileProgram,
} from './grid-list.component';

// The old Direct's list view (`notes/ecrans-ancien/direct.md` § 1 « La vue
// liste », `LivePage.tsx:144-165`): one row per channel — the logo (or the
// live icon), the number, the framed tag and the name (`TitreMedia`), the
// programme on air on the right (`NowNext inline`) —, the star after it.
describe('GridListComponent — the old list view of Direct (auroraTiles + listRows)', () => {
    let fixture: ComponentFixture<GridListComponent>;
    let host: HTMLElement;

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
        host = fixture.nativeElement as HTMLElement;
    });

    const channels = (): GridListItem[] => [
        { xtream_id: 1, title: 'FR: GOLF+', num: 522 },
        {
            xtream_id: 2,
            title: '|NL| TELE CURACAO HD',
            stream_icon: 'https://logos.example/curacao.png',
        },
        {
            xtream_id: 3,
            title: 'BOLIVIA',
            tv_archive: 1,
            tv_archive_duration: 3,
        },
    ];
    const programs = new Map<string, GridTileProgram>([
        [
            '3',
            {
                program: {
                    title: 'Noticias de la mañana',
                    start: '2026-11-21 10:00:00',
                    stop: '2026-11-21 11:00:00',
                } as unknown as GridTileProgram['program'],
                progress: 40,
            },
        ],
    ]);
    const render = ({
        listRows = true,
        favoriteIds = null as ReadonlySet<string> | null,
    } = {}) => {
        fixture.componentRef.setInput('items', channels());
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('auroraTiles', true);
        fixture.componentRef.setInput('listRows', listRows);
        fixture.componentRef.setInput('tilePrograms', programs);
        fixture.componentRef.setInput('favoriteIds', favoriteIds);
        fixture.detectChanges();
        return Array.from(host.querySelectorAll<HTMLElement>('mat-card'));
    };
    const text = (row: HTMLElement, selector: string) =>
        Array.from(row.querySelectorAll(selector)).map((el) =>
            (el.textContent ?? '').trim()
        );

    it('lays each channel on one row: logo, number, tag, name, then its programme', () => {
        const rows = render();
        expect(host.classList).toContain('grid-list--rows');
        expect(host.classList).toContain('grid-list--channel-rows');
        expect(host.classList).not.toContain('grid-list--tiles');
        expect(rows).toHaveLength(3);
        for (const row of rows) {
            expect(row.classList).toContain('grid-card--row');
            expect(row.classList).not.toContain('grid-card--tile');
        }
        // No tile parts: the row's own.
        expect(host.querySelector('.channel-tile-logo')).toBeNull();
        expect(host.querySelector('.channel-tile-bar')).toBeNull();
        expect(host.querySelector('.channel-tile-live-dot')).toBeNull();

        const [golf, curacao, bolivia] = rows;
        // No logo: the live icon, never the initials (`LivePage.tsx:147-150`).
        expect(golf.querySelector('.channel-row-logo img')).toBeNull();
        expect(
            drawnIcon(golf.querySelector('.channel-row-logo .mat-icon'))
        ).toEqual(iconDrawing('live_tv'));
        expect(golf.querySelector('[data-initials]')).toBeNull();
        // The number first (`.chNum`), then the name (`.chName`), its tag
        // framed inside it as `TitreMedia` writes it.
        expect(
            Array.from(
                golf.querySelectorAll(
                    '.grid-row-main > *:not(.channel-row-logo)'
                )
            ).map((el) => el.className)
        ).toEqual(['channel-row-number', 'channel-row-name']);
        expect(text(golf, '.channel-row-number')).toEqual(['522']);
        expect(
            Array.from(golf.querySelectorAll('.channel-row-name > *')).map(
                (el) => [el.className, (el.textContent ?? '').trim()]
            )
        ).toEqual([
            ['channel-row-prefix', 'FR'],
            ['channel-row-title', 'GOLF+'],
        ]);
        expect(golf.getAttribute('aria-label')).toBe('522 FR GOLF+');
        expect(golf.getAttribute('title')).toBe('FR: GOLF+');

        const logo = curacao.querySelector('.channel-row-logo img');
        expect(logo?.getAttribute('src')).toBe(
            'https://logos.example/curacao.png'
        );
        // DEFAUT-LOGOS-SOMBRES-CASE-NOIRE: its light line, for a square of 40.
        const outline = jest
            .spyOn(TestBed.inject(ChannelLogoOutlines), 'of')
            .mockResolvedValue(null);
        logo?.dispatchEvent(new Event('load'));
        expect(outline.mock.calls).toEqual([
            ['https://logos.example/curacao.png', 40],
        ]);
        expect(text(curacao, '.channel-row-number')).toEqual([]);
        expect(text(curacao, '.channel-row-prefix')).toEqual(['NL']);
        expect(text(curacao, '.channel-row-title')).toEqual([
            'TELE CURACAO HD',
        ]);
        expect(curacao.querySelector('.channel-row-now')).toBeNull();

        // The programme on air, on the right, its whole title on hover.
        expect(text(bolivia, '.channel-row-now')).toEqual([
            'Noticias de la mañana',
        ]);
        expect(
            bolivia.querySelector('.channel-row-now')?.getAttribute('title')
        ).toBe('Noticias de la mañana');
        expect(bolivia.getAttribute('aria-label')).toBe(
            'BOLIVIA, Noticias de la mañana'
        );
        // IPTVnator's catch-up badge stays, after the programme.
        expect(
            bolivia.querySelector('[data-test-id="grid-catchup-badge"]')
        ).not.toBeNull();
    });

    it('says after the name what a channel really sent, once it was watched (idea 50)', () => {
        fixture.componentRef.setInput('seenQuality', (id: number) =>
            id === 3 ? '4K' : null
        );
        const [golf, , bolivia] = render();
        expect(
            Array.from(bolivia.querySelectorAll('.channel-row-name > *')).map(
                (part) => [part.className, part.textContent?.trim()]
            )
        ).toEqual([
            ['channel-row-title', 'BOLIVIA'],
            ['channel-row-seen', '4K'],
        ]);
        expect(bolivia.getAttribute('aria-label')).toBe(
            'BOLIVIA 4K, Noticias de la mañana'
        );
        expect(golf.querySelector('.channel-row-seen')).toBeNull();
    });

    it('opens the channel on a click, and its star, after the row, toggles without opening it', () => {
        const opened: GridListItem[] = [];
        const toggled: GridListItem[] = [];
        fixture.componentInstance.itemClicked.subscribe((item) =>
            opened.push(item)
        );
        fixture.componentInstance.favoriteToggled.subscribe((item) =>
            toggled.push(item)
        );
        const rows = render({ favoriteIds: new Set(['2']) });

        const stars = rows.map((row) =>
            row.querySelector<HTMLElement>(
                '.grid-row-end [data-test-id="grid-card-fav"]'
            )
        );
        expect(stars.map((star) => star?.getAttribute('aria-pressed'))).toEqual(
            ['false', 'true', 'false']
        );
        expect(stars.map((star) => drawnIcon(star))).toEqual([
            iconDrawing('star_border'),
            iconDrawing('star'),
            iconDrawing('star_border'),
        ]);

        stars[0]?.click();
        expect(toggled.map((item) => item.xtream_id)).toEqual([1]);
        expect(opened).toEqual([]);

        rows[2].click();
        expect(opened.map((item) => item.xtream_id)).toEqual([3]);
    });

    // D798 of the old Aurora (`direct.md:205`): « (FR) » at the end of a name
    // stays only where it tells two channels of the account apart, written
    // in full; the provider's whole name stays in the tooltip.
    it('drops the country at the end of a name, and writes it in full where it tells two channels apart', () => {
        const names = (selector: string) =>
            Array.from(host.querySelectorAll(selector)).map((el) =>
                (el.textContent ?? '').trim()
            );
        fixture.componentRef.setInput('items', [
            { xtream_id: 1, title: 'FR: TF1 (FR)' },
            { xtream_id: 2, title: 'FR: Gulli (FR)' },
        ]);
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('auroraTiles', true);
        fixture.componentRef.setInput('listRows', true);
        fixture.componentRef.setInput('countryScope', [
            { title: 'FR: TF1 (FR)' },
            // In another category of the account.
            { title: 'FR: TF1 (BE)' },
            { title: 'FR: Gulli (FR)' },
        ]);
        fixture.componentRef.setInput('countryLanguage', 'fr');
        fixture.detectChanges();

        expect(names('.channel-row-title')).toEqual(['TF1 (France)', 'Gulli']);
        const [tf1] = Array.from(
            host.querySelectorAll<HTMLElement>('mat-card')
        );
        expect(tf1.getAttribute('aria-label')).toBe('FR TF1 (France)');
        expect(tf1.getAttribute('title')).toBe('FR: TF1 (FR)');

        // The tiles say the same.
        fixture.componentRef.setInput('listRows', false);
        fixture.detectChanges();
        expect(names('.channel-tile-title')).toEqual(['TF1 (France)', 'Gulli']);

        // In the app's language.
        fixture.componentRef.setInput('countryLanguage', 'en');
        fixture.detectChanges();
        expect(names('.channel-tile-title')).toEqual(['TF1 (France)', 'Gulli']);
        fixture.componentRef.setInput('items', [
            { xtream_id: 3, title: 'FR: TF1 (BE)' },
        ]);
        fixture.detectChanges();
        expect(names('.channel-tile-title')).toEqual(['TF1 (Belgium)']);

        // No account to weigh it against (the favourites): the whole name.
        fixture.componentRef.setInput('countryScope', null);
        fixture.detectChanges();
        expect(names('.channel-tile-title')).toEqual(['TF1 (BE)']);
    });

    it('keeps the tiles on the grid view', () => {
        const tiles = render({ listRows: false });
        expect(host.classList).toContain('grid-list--tiles');
        expect(host.classList).not.toContain('grid-list--rows');
        expect(host.classList).not.toContain('grid-list--channel-rows');
        expect(tiles[0].classList).toContain('grid-card--tile');
        expect(tiles[0].classList).not.toContain('grid-card--row');
        expect(host.querySelector('.channel-row-name')).toBeNull();
        expect(host.querySelector('.channel-tile-logo')).not.toBeNull();
    });
});
