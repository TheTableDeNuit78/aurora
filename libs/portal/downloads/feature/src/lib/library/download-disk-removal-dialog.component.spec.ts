import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DownloadDiskRemovalDialogComponent } from './download-disk-removal-dialog.component';
import type { DiskRemovalDialogData } from './download-disk-removal';

// C66 3 B (Hugo: « une confirmation qui les liste avec leur taille »): the
// box names each file and its size, what it frees, and closes with `true`
// only on « Retirer du disque ». The real French texts.
const FR = JSON.parse(
    readFileSync(
        join(
            __dirname,
            '../../../../../../../apps/web/src/assets/i18n/fr.json'
        ),
        'utf8'
    )
);

function text(element: Element | null | undefined): string {
    return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

describe('DownloadDiskRemovalDialogComponent', () => {
    const close = jest.fn();

    async function render(data: DiskRemovalDialogData) {
        await TestBed.configureTestingModule({
            imports: [
                DownloadDiskRemovalDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: MAT_DIALOG_DATA, useValue: data },
                { provide: MatDialogRef, useValue: { close } },
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
        const fixture = TestBed.createComponent(
            DownloadDiskRemovalDialogComponent
        );
        fixture.detectChanges();
        await fixture.whenStable();
        return fixture.nativeElement as HTMLElement;
    }

    beforeEach(() => close.mockClear());

    it('lists each file with its size, says what it frees and that nothing goes to the Recycle Bin', async () => {
        const root = await render({
            files: [
                { title: 'Orbite Basse', size: '3,2 Go' },
                { title: 'Canal Saint-Ours - S02E01 - Nuit 1', size: '1,1 Go' },
            ],
            total: '4,3 Go',
        });

        expect(text(root.querySelector('h2'))).toBe(
            'Retirer 2 fichiers du disque ?'
        );
        expect(text(root)).toContain('sans passer par la corbeille');
        expect(
            [
                ...root.querySelectorAll('[data-test-id="disk-removal-file"]'),
            ].map((file) => [
                text(file.querySelector('.disk-removal__title')),
                text(file.querySelector('.disk-removal__size')),
            ])
        ).toEqual([
            ['Orbite Basse', '3,2 Go'],
            ['Canal Saint-Ours - S02E01 - Nuit 1', '1,1 Go'],
        ]);
        expect(
            text(root.querySelector('[data-test-id="disk-removal-total"]'))
        ).toBe('Libère 4,3 Go');
    });

    it('says « 1 fichier » for one', async () => {
        const root = await render({
            files: [{ title: 'Orbite Basse', size: '3,2 Go' }],
            total: '3,2 Go',
        });
        expect(text(root.querySelector('h2'))).toBe(
            'Retirer 1 fichier du disque ?'
        );
    });

    it('closes with true on « Retirer du disque », with nothing on Annuler', async () => {
        const root = await render({
            files: [{ title: 'Orbite Basse', size: '3,2 Go' }],
            total: '3,2 Go',
        });
        const confirm = root.querySelector<HTMLButtonElement>(
            '[data-test-id="disk-removal-confirm"]'
        );
        expect(text(confirm)).toBe('Retirer du disque');
        expect(confirm?.classList.contains('app-destructive-button')).toBe(
            true
        );
        confirm?.click();
        expect(close).toHaveBeenLastCalledWith(true);

        const cancel = [...root.querySelectorAll('button')].find(
            (button) => text(button) === 'Annuler'
        );
        expect(cancel).toBeDefined();
        cancel?.click();
        expect(close).toHaveBeenLastCalledWith('');
    });
});
