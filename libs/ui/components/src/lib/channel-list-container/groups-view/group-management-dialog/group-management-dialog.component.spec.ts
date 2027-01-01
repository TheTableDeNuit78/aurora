import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';

import {
    GroupManagementDialogComponent,
    GroupManagementDialogData,
} from './group-management-dialog.component';

describe('GroupManagementDialogComponent', () => {
    const dialogRef = { close: jest.fn() };

    async function create(
        data: GroupManagementDialogData
    ): Promise<ComponentFixture<GroupManagementDialogComponent>> {
        await TestBed.configureTestingModule({
            imports: [
                GroupManagementDialogComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: MatDialogRef, useValue: dialogRef },
                { provide: MAT_DIALOG_DATA, useValue: data },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(GroupManagementDialogComponent);
        fixture.detectChanges();
        return fixture;
    }

    const groups = [
        { key: 'News', count: 3 },
        { key: 'Adult', count: 2 },
    ];

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('names each visibility checkbox, including the ungrouped fallback', async () => {
        const fixture = await create({
            groups: [...groups, { key: '', count: 1 }],
            hiddenGroupTitles: [],
        });
        const inputs = Array.from(
            fixture.nativeElement.querySelectorAll('input[type="checkbox"]')
        ) as HTMLInputElement[];
        expect(inputs.map((input) => input.getAttribute('aria-label'))).toEqual(
            ['News', 'Adult', 'CHANNELS.UNGROUPED']
        );
    });

    // 3R-M3U-GROUPE-NOM-CHANGE-PAR-TITLECASE-F4 (20 Dec 2026).
    it('writes each group as the list does', async () => {
        const fixture = await create({
            groups: [
                { key: "Sports d'hiver", count: 3 },
                { key: 'SPORT FR', count: 2 },
            ],
            hiddenGroupTitles: [],
        });

        expect(
            Array.from(
                (fixture.nativeElement as HTMLElement).querySelectorAll(
                    '.group-name'
                ),
                (name) => name.textContent?.trim()
            )
        ).toEqual(["Sports d'hiver", 'SPORT FR']);
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): no relock
    // closes the editor, and saving returns the hidden groups only.
    it('saves the hidden groups only, with no lock list', async () => {
        const fixture = await create({ groups, hiddenGroupTitles: ['News'] });
        const component = fixture.componentInstance;

        component.toggleGroup(component.groups()[1]);
        component.save();

        expect(dialogRef.close).toHaveBeenCalledTimes(1);
        expect(dialogRef.close).toHaveBeenCalledWith({
            hiddenGroupTitles: ['News', 'Adult'],
        });
    });

    // 5-CATEGORIES-F7: the box of the categories has the whole of it
    // (`category-management-dialog.component.spec.ts`).
    it('builds the rows its list shows first, the others after the image; « Rien » takes them all', async () => {
        const height = window.innerHeight;
        const setHeight = (value: number) =>
            Object.defineProperty(window, 'innerHeight', {
                configurable: true,
                writable: true,
                value,
            });
        const frames: FrameRequestCallback[] = [];
        const frame = jest
            .spyOn(window, 'requestAnimationFrame')
            .mockImplementation((callback) => frames.push(callback));
        setHeight(500);
        try {
            const keys = Array.from({ length: 30 }, (_, i) => `Groupe ${i}`);
            const fixture = await create({
                groups: keys.map((key) => ({ key, count: 1 })),
                hiddenGroupTitles: [],
            });
            const box = fixture.nativeElement as HTMLElement;
            const built = () =>
                Array.from(box.querySelectorAll('.group-name'), (name) =>
                    name.textContent?.trim()
                );
            const room = () =>
                box.querySelector<HTMLElement>('.rows-to-come')?.style.height;
            expect(built()).toEqual(keys.slice(0, 10));
            expect(room()).toBe('590px');

            fixture.componentInstance.deselectAll();
            fixture.componentInstance.save();
            expect(dialogRef.close).toHaveBeenCalledWith({
                hiddenGroupTitles: keys,
            });

            frames.splice(0).forEach((callback) => callback(0));
            await new Promise((done) => setTimeout(done, 0));
            fixture.detectChanges();
            expect(built()).toEqual(keys);
            expect(room()).toBeUndefined();

            // A phone lays the whole page out to tell its window's size: asked
            // for at a resize alone, never as a box is built.
            const rowsOfAnother = (): number => {
                const another = TestBed.createComponent(
                    GroupManagementDialogComponent
                );
                another.detectChanges();
                const names = (
                    another.nativeElement as HTMLElement
                ).querySelectorAll('.group-name').length;
                another.destroy();
                return names;
            };
            setHeight(1000);
            expect(rowsOfAnother()).toBe(10);
            window.dispatchEvent(new Event('resize'));
            expect(rowsOfAnother()).toBe(19);
        } finally {
            frame.mockRestore();
            setHeight(height);
        }
    });

    it('asks for the field first, then the ticks, under no icon', async () => {
        const fixture = await create({ groups, hiddenGroupTitles: ['News'] });
        const box = fixture.nativeElement as HTMLElement;

        expect(
            Array.from(
                box.querySelectorAll('.group-management > *'),
                (part) => part.className
            )
        ).toEqual([
            'search-inline',
            'header-actions',
            'group-hint',
            'groups-list',
        ]);
        expect(box.querySelector('.app-dialog__icon')).toBeNull();
    });
});

// As « Catégories à afficher »: « Tout » and « Rien » take the rows on screen.
// IPTVnator's took every group, even those a search had put away.
describe('GroupManagementDialogComponent — « Tout » and « Rien »', () => {
    let fixture: ComponentFixture<GroupManagementDialogComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                GroupManagementDialogComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: MatDialogRef, useValue: { close: jest.fn() } },
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        groups: [
                            { key: 'News', count: 3 },
                            { key: 'Adult', count: 2 },
                        ],
                        hiddenGroupTitles: [],
                    } satisfies GroupManagementDialogData,
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(GroupManagementDialogComponent);
        fixture.detectChanges();
    });

    const hidden = (): string[] =>
        fixture.componentInstance
            .groups()
            .filter((group) => !group.selected)
            .map((group) => group.key);

    function bulk(): HTMLButtonElement[] {
        fixture.detectChanges();
        return Array.from(
            (fixture.nativeElement as HTMLElement).querySelectorAll(
                '.bulk-action'
            )
        );
    }

    it('take the whole list without a search', () => {
        expect(bulk().map((button) => button.disabled)).toEqual([true, false]);
        bulk()[1].click();
        expect(hidden()).toEqual(['News', 'Adult']);
        expect(bulk().map((button) => button.disabled)).toEqual([false, true]);
        expect(bulk().map((button) => button.title)).toEqual([
            'CHANNELS.GROUP_MANAGEMENT.SELECT_ALL',
            'CHANNELS.GROUP_MANAGEMENT.DESELECT_ALL',
        ]);
        bulk()[0].click();
        expect(hidden()).toEqual([]);
    });

    it('leave alone what a search has put away, and say so', () => {
        fixture.componentInstance.searchTerm.set('adu');

        expect(bulk().map((button) => button.title)).toEqual([
            'CHANNELS.GROUP_MANAGEMENT.SELECT_FILTERED',
            'CHANNELS.GROUP_MANAGEMENT.DESELECT_FILTERED',
        ]);
        bulk()[1].click();
        expect(hidden()).toEqual(['Adult']);
        // Nothing left to uncheck on screen, though « News » is checked.
        expect(bulk().map((button) => button.disabled)).toEqual([false, true]);
    });

    it('have nothing to do when no group matches', () => {
        fixture.componentInstance.searchTerm.set('zzz');

        expect(bulk().map((button) => button.disabled)).toEqual([true, true]);
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '.empty-message'
            )?.textContent
        ).toContain('CHANNELS.GROUP_MANAGEMENT.NO_RESULTS');
    });
});
