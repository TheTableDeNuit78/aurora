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
});
