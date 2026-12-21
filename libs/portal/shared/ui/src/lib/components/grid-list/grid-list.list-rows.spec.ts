import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { drawnIcon, iconDrawing } from '@iptvnator/ui/icons/testing';
import { GridListComponent, type GridListItem } from './grid-list.component';

const NOW = Date.now();
const added = (daysAgo: number) =>
    String(Math.floor((NOW - daysAgo * 86_400_000) / 1000));

// C61 2 B (Hugo, 18 Nov 2026 at 12:55: « C61 1 B /2 B /3 A »): the old list
// view's row (`CatalogRow`, `notes/ecrans-ancien/films.md` § 4, § 6 bis) —
// the cover, the name as served, « vu » or « NOUVEAU », the year, « ★ 7.3 »,
// the star — on Films and Series, IPTVnator's card kept underneath.
describe('GridListComponent — the list view (listRows)', () => {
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

    const films = (): GridListItem[] => [
        {
            xtream_id: 11,
            title: 'AR - Resident Evil: Degeneration (2008)',
            poster_url: 'https://img.test/re.jpg',
            rating: '7.25',
            added: added(3),
        },
        { xtream_id: 12, title: 'Dune', watchState: 'watched' },
        { xtream_id: 13, title: 'Old one', added: added(400), rating: '0' },
    ];
    const render = ({
        listRows = true,
        auroraCards = true,
        type = 'vod',
        favoriteIds = null as ReadonlySet<string> | null,
    } = {}) => {
        fixture.componentRef.setInput('items', films());
        fixture.componentRef.setInput('type', type);
        fixture.componentRef.setInput('auroraCards', auroraCards);
        fixture.componentRef.setInput('listRows', listRows);
        fixture.componentRef.setInput('favoriteIds', favoriteIds);
        fixture.detectChanges();
        return Array.from(host.querySelectorAll<HTMLElement>('mat-card'));
    };
    const text = (row: HTMLElement, selector: string) =>
        Array.from(row.querySelectorAll(selector)).map((el) =>
            (el.textContent ?? '').trim()
        );

    it('lays each title out on one row: cover, name as served, year, rating', () => {
        const rows = render();
        expect(host.classList).toContain('grid-list--rows');
        expect(rows).toHaveLength(3);
        expect(
            rows.every((row) => row.classList.contains('grid-card--row'))
        ).toBe(true);
        // No poster frame, veil or tags: the row's own parts.
        expect(host.querySelector('.card-thumbnail-container')).toBeNull();
        expect(host.querySelector('.grid-card-overlay')).toBeNull();
        expect(host.querySelector('.grid-card-tags')).toBeNull();

        const [first, second, third] = rows;
        expect(
            first.querySelector('.grid-row-thumb img')?.getAttribute('src')
        ).toBe('https://img.test/re.jpg');
        // The name as the provider wrote it, its language tag kept.
        expect(text(first, '.grid-row-name')).toEqual([
            'AR - Resident Evil: Degeneration (2008)',
        ]);
        expect(first.getAttribute('title')).toBe(
            'AR - Resident Evil: Degeneration (2008)'
        );
        expect(text(first, '.grid-row-meta')).toEqual(['2008', '★ 7.3']);
        expect(text(first, '.grid-row-new')).toEqual([
            'WORKSPACE.DASHBOARD.NEW_TITLE_BADGE',
        ]);
        expect(first.querySelector('.grid-row-seen')).toBeNull();

        // Watched: « vu », never « NOUVEAU »; no year, no rating, a film icon.
        expect(text(second, '.grid-row-seen')).toEqual(['XTREAM.WATCHED']);
        expect(second.querySelector('.grid-row-new')).toBeNull();
        expect(text(second, '.grid-row-meta')).toEqual([]);
        expect(text(second, '.grid-row-thumb')).toEqual(['']);
        expect(
            drawnIcon(second.querySelector('.grid-row-thumb .mat-icon'))
        ).toEqual(iconDrawing('movie'));

        // Old and unrated: nothing after the name.
        expect(text(third, '.grid-row-meta')).toEqual([]);
        expect(third.querySelector('.grid-row-new')).toBeNull();
    });

    it('opens the title on a click, and its star toggles without opening it', () => {
        const opened: GridListItem[] = [];
        const toggled: GridListItem[] = [];
        fixture.componentInstance.itemClicked.subscribe((item) =>
            opened.push(item)
        );
        fixture.componentInstance.favoriteToggled.subscribe((item) =>
            toggled.push(item)
        );
        const rows = render({ favoriteIds: new Set(['12']), type: 'series' });

        const stars = rows.map((row) =>
            row.querySelector<HTMLElement>(
                '.grid-row-end [data-test-id="grid-card-fav"]'
            )
        );
        expect(stars.map((star) => star?.getAttribute('aria-pressed'))).toEqual(
            ['false', 'true', 'false']
        );
        expect(
            drawnIcon(rows[1].querySelector('.grid-row-thumb .mat-icon'))
        ).toEqual(iconDrawing('tv'));
        // The row's star: full on a favourite, empty elsewhere (C99 A: the
        // registry's star, no longer the Material Icons font's).
        expect(stars.map((star) => drawnIcon(star))).toEqual([
            iconDrawing('star_border'),
            iconDrawing('star'),
            iconDrawing('star_border'),
        ]);

        stars[0]?.click();
        expect(toggled.map((item) => item.xtream_id)).toEqual([11]);
        expect(opened).toEqual([]);

        rows[2].click();
        expect(opened.map((item) => item.xtream_id)).toEqual([13]);
    });

    it('keeps the cards on the grid view, and on every grid but Films and Series', () => {
        for (const options of [{ listRows: false }, { auroraCards: false }]) {
            const rows = render(options);
            expect(host.classList).not.toContain('grid-list--rows');
            expect(rows[0].classList).not.toContain('grid-card--row');
            expect(
                rows[0].querySelector('.card-thumbnail-container')
            ).not.toBeNull();
            expect(host.querySelector('.grid-row-name')).toBeNull();
        }
    });
});
