import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslatePipe } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { GridListComponent, type GridListItem } from './grid-list.component';

// #10 (19 Nov 2026, the defect C64 A found on Direct's tiles): on PC the grid
// follows its cards by place, so a sort moves the films, not the cards. A
// card kept its <img> and Chrome kept painting the previous film's poster
// under the new title while the new one loaded — Films and Series, as cards
// and as rows, and IPTVnator's own cards.
describe('GridListComponent — a sort never leaves a poster behind', () => {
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

    const film = (id: number): GridListItem => ({
        xtream_id: id,
        title: `Film ${id}`,
        poster_url: `https://posters.example/${id}.jpg`,
    });
    const images = (selector: string) =>
        Array.from(host.querySelectorAll<HTMLImageElement>(selector));
    const show = (items: GridListItem[]) => {
        fixture.componentRef.setInput('items', items);
        fixture.detectChanges();
    };

    const cases: {
        name: string;
        inputs: Record<string, unknown>;
        image: string;
    }[] = [
        {
            name: 'the Films and Series cards',
            inputs: { type: 'vod', auroraCards: true },
            image: '.card-thumbnail-container img.stream-icon',
        },
        {
            name: 'the list view rows',
            inputs: { type: 'vod', auroraCards: true, listRows: true },
            image: '.grid-row-thumb img',
        },
        {
            name: "IPTVnator's cards",
            inputs: { type: 'series' },
            image: '.card-thumbnail-container img.stream-icon',
        },
        {
            name: "Direct's tiles (C64 A)",
            inputs: { type: 'live', variant: 'logo', auroraTiles: true },
            image: '.channel-tile-logo img',
        },
    ];

    for (const { name, inputs, image } of cases) {
        it(`gives each poster its own <img> on ${name}`, () => {
            for (const [key, value] of Object.entries(inputs)) {
                fixture.componentRef.setInput(key, value);
            }
            show([film(1), film(2)]);
            const before = images(image);
            expect(before).toHaveLength(2);

            // Re-creating the <img> is the point: tracked by its URL, never
            // by identity, Angular's dev mode does not warn (NG0956) on
            // each card at each sort (#10, 120 warnings for 120 cards).
            const warn = jest
                .spyOn(console, 'warn')
                .mockImplementation(() => undefined);
            show([film(2), film(1)]);
            const warnings = warn.mock.calls.map((call) => String(call[0]));
            warn.mockRestore();
            expect(warnings.filter((w) => w.includes('NG0956'))).toEqual([]);
            const after = images(image);
            expect(after.map((img) => img.getAttribute('src'))).toEqual([
                'https://posters.example/2.jpg',
                'https://posters.example/1.jpg',
            ]);
            // An <img> still in the page shows the poster it had.
            for (const img of after) {
                const kept = before.indexOf(img);
                if (kept >= 0) {
                    expect(img.getAttribute('src')).toBe(
                        `https://posters.example/${kept + 1}.jpg`
                    );
                }
            }

            // The same poster at the same place keeps its loaded picture.
            show([film(2), film(3)]);
            expect(images(image)[0]).toBe(after[0]);
        });
    }
});
