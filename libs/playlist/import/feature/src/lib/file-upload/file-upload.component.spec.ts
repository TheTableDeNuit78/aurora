import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PlaylistFileImportService } from '@iptvnator/playlist/shared/util';
import { FileUploadComponent } from './file-upload.component';

describe('FileUploadComponent', () => {
    let fixture: ComponentFixture<FileUploadComponent>;
    let component: FileUploadComponent;
    let importService: {
        canImportFromNativeDialog: jest.Mock;
        importFile: jest.Mock;
        importFromNativeDialog: jest.Mock;
        isSupportedFile: jest.Mock;
    };

    beforeEach(async () => {
        importService = {
            canImportFromNativeDialog: jest.fn().mockReturnValue(false),
            importFile: jest.fn(),
            importFromNativeDialog: jest.fn(),
            isSupportedFile: jest.fn().mockReturnValue(true),
        };

        await TestBed.configureTestingModule({
            imports: [FileUploadComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: PlaylistFileImportService,
                    useValue: importService,
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(FileUploadComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('uses the native Electron picker when it is available', async () => {
        const imported = jest.fn();
        const hiddenInput = {
            value: 'previous',
            click: jest.fn(),
        } as unknown as HTMLInputElement;
        importService.canImportFromNativeDialog.mockReturnValue(true);
        importService.importFromNativeDialog.mockResolvedValue({
            ok: true,
            title: 'Local Source',
        });
        component.imported.subscribe(imported);

        await component.openPicker(hiddenInput);

        expect(hiddenInput.click).not.toHaveBeenCalled();
        expect(importService.importFromNativeDialog).toHaveBeenCalledTimes(1);
        expect(imported).toHaveBeenCalledWith({ title: 'Local Source' });
    });

    it('falls back to the hidden file input outside Electron', async () => {
        const hiddenInput = {
            value: 'previous',
            click: jest.fn(),
        } as unknown as HTMLInputElement;

        await component.openPicker(hiddenInput);

        expect(hiddenInput.value).toBe('');
        expect(hiddenInput.click).toHaveBeenCalledTimes(1);
        expect(importService.importFromNativeDialog).not.toHaveBeenCalled();
    });

    // APK-MOBILE.md, 4.53: no other window to drag a file from on a phone.
    it('says to drop a file, never in the phone app, which only browses', () => {
        const texts = (shown: ComponentFixture<FileUploadComponent>) => {
            shown.detectChanges();
            return Array.from(
                (shown.nativeElement as HTMLElement).querySelectorAll(
                    '.file-drop span'
                ),
                (text) => text.textContent?.trim()
            );
        };
        expect(texts(fixture)).toEqual([
            'HOME.FILE_UPLOAD.DRAG_DROP',
            'HOME.FILE_UPLOAD.OR',
            'HOME.FILE_UPLOAD.BROWSE',
        ]);

        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn() };
        try {
            expect(texts(TestBed.createComponent(FileUploadComponent))).toEqual(
                ['HOME.FILE_UPLOAD.BROWSE']
            );
        } finally {
            delete app.AuroraPhone;
        }
    });

    // 3R-POIDS-FICHIER-EN-FRANCAIS-F5: it wrote « 1.4 MB » on a French screen.
    it('writes the weight of the chosen file in the language shown', () => {
        const translate = TestBed.inject(TranslateService);
        for (const language of ['fr', 'en']) {
            translate.setTranslation(
                language,
                JSON.parse(
                    readFileSync(
                        resolve(
                            process.cwd(),
                            `apps/web/src/assets/i18n/${language}.json`
                        ),
                        'utf8'
                    )
                )
            );
        }
        translate.use('fr');
        const file = new File(['#EXTM3U'], 'chaînes.m3u');
        Object.defineProperty(file, 'size', { value: 1.4 * 1024 ** 2 });
        component.onFilesDropped([file] as unknown as FileList);
        fixture.detectChanges();

        const weight = () =>
            (fixture.nativeElement as HTMLElement).querySelector(
                '.file-selected__size'
            )?.textContent;
        expect(weight()).toBe('1,4\u00a0Mo');
        translate.use('en');
        fixture.detectChanges();
        expect(weight()).toBe('1.4\u00a0MB');
    });
});
