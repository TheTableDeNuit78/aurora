import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { GridListComponent, type GridListItem } from './grid-list.component';

// 3R-SONDE-ATTENTE-VISIBLE (the 5th window's choice, 4 Dec 2026): while a
// channel's start waits on « Compte plein » (the provider's answer, or our own
// probe giving its place back), its card shows it starts — a spinner on its
// logo, the card busy; no word, no figure. Read as `mutedIds` is read.
describe('GridListComponent — the channel that starts (startingIds)', () => {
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
        { xtream_id: 101, title: 'TF1', stream_icon: 'http://logo.test/tf1' },
        { xtream_id: 102, title: 'France 2', stream_icon: '' },
    ];
    const show = (rows: boolean, startingIds: ReadonlySet<string> | null) => {
        fixture.componentRef.setInput('items', channels());
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('auroraTiles', true);
        fixture.componentRef.setInput('listRows', rows);
        fixture.componentRef.setInput('startingIds', startingIds);
        fixture.detectChanges();
        return Array.from(host.querySelectorAll<HTMLElement>('mat-card'));
    };
    const spinner = (card: HTMLElement) =>
        card.querySelector<HTMLElement>('mat-spinner.grid-card-starting');
    const starting = (card: HTMLElement) => ({
        className: card.classList.contains('grid-card--starting'),
        busy: card.getAttribute('aria-busy'),
        spinner: spinner(card) !== null,
    });
    const idle = { className: false, busy: null, spinner: false };
    const busy = { className: true, busy: 'true', spinner: true };

    describe.each([
        ['tiles', false, '.channel-tile-logo'],
        ['rows', true, '.channel-row-logo'],
    ])('on Direct’s %s', (_view, rows, logo) => {
        it('marks only the card whose key is in startingIds: its class, aria-busy and the spinner on its logo', () => {
            const [tf1, france2] = show(rows, new Set(['102']));

            expect(starting(tf1)).toEqual(idle);
            expect(starting(france2)).toEqual(busy);
            const mark = spinner(france2);
            // On the logo, as one more layer of it: centred there.
            expect(mark?.closest(logo)).not.toBeNull();
            expect(mark?.getAttribute('diameter')).toBe('28');
            expect(mark?.getAttribute('mode') ?? 'indeterminate').toBe(
                'indeterminate'
            );
        });

        it('marks the card with a logo too, without touching its <img>', () => {
            const src = (card: HTMLElement) =>
                card.querySelector(`${logo} img`)?.getAttribute('src');
            const [quiet] = show(rows, null);
            const before = src(quiet);
            const [tf1] = show(rows, new Set(['101']));

            expect(before).toBeTruthy();
            expect(starting(tf1)).toEqual(busy);
            expect(src(tf1)).toBe(before);
            expect(tf1.querySelectorAll(`${logo} img`)).toHaveLength(1);
        });

        it('marks no card without a list, or with an empty one', () => {
            expect(show(rows, null).map(starting)).toEqual([idle, idle]);
            expect(show(rows, new Set()).map(starting)).toEqual([idle, idle]);
        });

        it('takes the spinner off once the key leaves the list', () => {
            const [, france2] = show(rows, new Set(['102']));
            expect(starting(france2)).toEqual(busy);

            const [tf1, after] = show(rows, new Set(['101']));

            expect(starting(after)).toEqual(idle);
            expect(starting(tf1)).toEqual(busy);
            expect(show(rows, new Set()).map(starting)).toEqual([idle, idle]);
        });

        it('says no word and no figure: the card’s name stays the same', () => {
            const [, quiet] = show(rows, null);
            const label = quiet.getAttribute('aria-label');
            const [, france2] = show(rows, new Set(['102']));

            expect(france2.getAttribute('aria-label')).toBe(label);
            expect(spinner(france2)?.textContent?.trim()).toBe('');
        });
    });

    it('marks nothing on the other grids by default (the input is null)', () => {
        fixture.componentRef.setInput('items', channels());
        fixture.componentRef.setInput('type', 'live');
        fixture.componentRef.setInput('variant', 'logo');
        fixture.componentRef.setInput('auroraTiles', true);
        fixture.detectChanges();

        expect(
            Array.from(host.querySelectorAll<HTMLElement>('mat-card')).map(
                starting
            )
        ).toEqual([idle, idle]);
    });
});
