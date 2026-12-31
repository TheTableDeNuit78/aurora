import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { PlaylistBackupImportSummary } from '@iptvnator/services/playlist-backup';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';
import { SettingsBackupSectionComponent } from './settings-backup-section.component';
import {
    SIGNED_IN,
    makeBridge,
    status,
} from './test-stubs/firebase-backup-bridge.stub';

describe('SettingsBackupSectionComponent export availability', () => {
    it.each([true, false])(
        'keeps import available when export support is %s',
        async (supported) => {
            await TestBed.configureTestingModule({
                imports: [
                    SettingsBackupSectionComponent,
                    TranslateModule.forRoot(),
                ],
            }).compileComponents();
            const fixture = TestBed.createComponent(
                SettingsBackupSectionComponent
            );
            fixture.componentRef.setInput('playlistDeleteSummary', {
                total: 0,
                m3u: 0,
                xtream: 0,
                stalker: 0,
            });
            fixture.componentRef.setInput('supportsExport', supported);
            fixture.detectChanges();
            await fixture.whenStable();
            const buttons = Array.from(
                fixture.nativeElement.querySelectorAll('button')
            ) as HTMLButtonElement[];
            expect(
                buttons.some((button) =>
                    button.textContent?.includes('SETTINGS.EXPORT_DATA')
                )
            ).toBe(supported);
            const importButton = buttons.find((button) =>
                button.textContent?.includes('SETTINGS.IMPORT_DATA')
            );
            expect(importButton).toBeDefined();
            expect(importButton?.disabled).toBe(false);
        }
    );
});

// The mobile app, 4.2 (Hugo, 23 Dec 2026 at 03:22, #367): the page is back in
// the phone app, for the Firebase backup it reads itself. « Remove all » stays
// away from a phone held upright (C395 c).
describe('SettingsBackupSectionComponent in the phone app', () => {
    const app = globalThis as { AuroraPhone?: unknown };
    const matchMedia = globalThis.matchMedia;

    afterEach(() => {
        delete app.AuroraPhone;
        globalThis.matchMedia = matchMedia;
    });

    async function rows(phoneApp: boolean, upright: boolean) {
        if (phoneApp) app.AuroraPhone = { tell: jest.fn() };
        globalThis.matchMedia = ((query: string) => ({
            matches: upright && query === TOUCH_PHONE_MEDIA,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
        })) as unknown as typeof globalThis.matchMedia;
        await TestBed.configureTestingModule({
            imports: [
                SettingsBackupSectionComponent,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(SettingsBackupSectionComponent);
        fixture.componentRef.setInput('playlistDeleteSummary', {
            total: 1,
            m3u: 0,
            xtream: 1,
            stalker: 0,
        });
        fixture.detectChanges();
        await fixture.whenStable();
        const page = fixture.nativeElement as HTMLElement;
        return Array.from(page.querySelectorAll('[data-setting-id]')).map(
            (row) => row.getAttribute('data-setting-id')
        );
    }

    it('shows the Firebase backup first, then « Import », never « Remove all »', async () => {
        expect(await rows(true, true)).toEqual([
            'firebase-backup',
            'import-export-data',
        ]);
    });

    it('keeps the PC’s page as it was', async () => {
        expect(await rows(false, false)).toEqual([
            'import-export-data',
            'remove-all-playlists',
        ]);
    });
});

// « Remove all » counts Stalker portals (C546 D) and M3U playlists (#3309)
// only when there are some.
describe.each(['stalker', 'm3u'] as const)(
    'SettingsBackupSectionComponent %s count',
    (kind) => {
        async function pill(count: number) {
            await TestBed.configureTestingModule({
                imports: [
                    SettingsBackupSectionComponent,
                    TranslateModule.forRoot(),
                ],
            }).compileComponents();
            const fixture = TestBed.createComponent(
                SettingsBackupSectionComponent
            );
            fixture.componentRef.setInput('playlistDeleteSummary', {
                total: 1 + count,
                m3u: 0,
                xtream: 1,
                stalker: 0,
                [kind]: count,
            });
            fixture.detectChanges();
            await fixture.whenStable();
            return (fixture.nativeElement as HTMLElement).querySelector(
                `[data-test-id="remove-all-${kind}-count"]`
            );
        }

        it('draws no count while there is none', async () => {
            expect(await pill(0)).toBeNull();
        });

        it('counts those about to go', async () => {
            expect((await pill(2))?.textContent).toContain('2');
        });
    }
);

// 3R-SAUVEGARDE-DOSSIER-CHOISIR (Hugo, 7 Dec 2026 at 03:14): under the summary
// of a restore, the backup's download folder and « Choose this folder ».
describe('SettingsBackupSectionComponent backup download folder', () => {
    const summary: PlaylistBackupImportSummary = {
        imported: 0,
        merged: 1,
        skipped: 0,
        failed: 0,
        errors: [],
    };

    async function render({
        offer = null,
        chosen = null,
        choosing = false,
        importFailed = false,
        busy = false,
        importing = false,
        withSummary = true,
    }: {
        offer?: string | null;
        chosen?: string | null;
        choosing?: boolean;
        importFailed?: boolean;
        busy?: boolean;
        importing?: boolean;
        withSummary?: boolean;
    }) {
        await TestBed.configureTestingModule({
            imports: [
                SettingsBackupSectionComponent,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            SETTINGS: {
                BACKUP_DOWNLOAD_FOLDER_OFFER:
                    'In your backup, downloads went to {{folder}}.',
                BACKUP_DOWNLOAD_FOLDER_CHOOSE: 'Choose this folder',
                BACKUP_DOWNLOAD_FOLDER_CHOSEN:
                    'Downloads will go to {{folder}}.',
            },
        });
        translate.use('en');
        const fixture = TestBed.createComponent(SettingsBackupSectionComponent);
        fixture.componentRef.setInput('playlistDeleteSummary', {
            total: 0,
            m3u: 0,
            xtream: 0,
            stalker: 0,
        });
        fixture.componentRef.setInput('isBackupBusy', busy);
        fixture.componentRef.setInput('isImportingData', importing);
        fixture.componentRef.setInput(
            'importSummary',
            withSummary ? summary : null
        );
        fixture.componentRef.setInput('importFailed', importFailed);
        fixture.componentRef.setInput('downloadFolderOffer', offer);
        fixture.componentRef.setInput('downloadFolderChosen', chosen);
        fixture.componentRef.setInput('isChoosingDownloadFolder', choosing);
        fixture.detectChanges();
        await fixture.whenStable();
        const element = fixture.nativeElement as HTMLElement;
        return {
            fixture,
            result: element.querySelector('.backup-result') as HTMLElement,
            button: element.querySelector<HTMLButtonElement>(
                '.backup-result button'
            ),
        };
    }

    it('offers the backup folder under the summary', async () => {
        const { fixture, result, button } = await render({
            offer: 'C:\\Films',
        });
        const emitted = jest.fn();
        fixture.componentInstance.chooseDownloadFolder.subscribe(emitted);

        expect(result.textContent).toContain(
            'In your backup, downloads went to C:\\Films.'
        );
        expect(button).not.toBeNull();
        expect(button?.textContent).toContain('Choose this folder');
        expect(button?.disabled).toBe(false);
        expect(button?.getAttribute('aria-busy')).toBe('false');
        const parentClick = jest.fn();
        result.addEventListener('click', parentClick);
        const click = new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
        });
        button?.dispatchEvent(click);
        expect(click.defaultPrevented).toBe(true);
        expect(parentClick).not.toHaveBeenCalled();
        expect(emitted).toHaveBeenCalledTimes(1);
        const text = result.textContent ?? '';
        const summaryAt = text.indexOf('SETTINGS.BACKUP_IMPORT_SUMMARY');
        expect(summaryAt).toBeGreaterThanOrEqual(0);
        expect(summaryAt).toBeLessThan(
            text.indexOf('In your backup, downloads went to')
        );
    });

    it('disables the button while the dialog is open', async () => {
        const { fixture, result, button } = await render({
            offer: 'C:\\Films',
            choosing: true,
        });
        const emitted = jest.fn();
        fixture.componentInstance.chooseDownloadFolder.subscribe(emitted);
        expect(button?.disabled).toBe(true);
        expect(button?.getAttribute('aria-busy')).toBe('true');
        expect(result.textContent).toContain(
            'In your backup, downloads went to C:\\Films.'
        );
        button?.click();
        expect(emitted).not.toHaveBeenCalled();
    });

    it('disables the button while another backup task runs', async () => {
        const { fixture, button } = await render({
            offer: 'C:\\Films',
            busy: true,
        });
        const emitted = jest.fn();
        fixture.componentInstance.chooseDownloadFolder.subscribe(emitted);
        expect(button).not.toBeNull();
        expect(button?.disabled).toBe(true);
        expect(button?.getAttribute('aria-busy')).toBe('false');
        button?.click();
        expect(emitted).not.toHaveBeenCalled();
    });

    it('says where downloads go once the folder is chosen', async () => {
        const { result, button } = await render({ chosen: 'C:\\Films' });

        expect(button).toBeNull();
        expect(result.textContent).toContain('Downloads will go to C:\\Films.');
    });

    it('offers nothing when the restore failed', async () => {
        const { result, button } = await render({
            offer: 'C:\\Films',
            importFailed: true,
        });

        expect(button).toBeNull();
        expect(result.textContent).toContain('SETTINGS.BACKUP_IMPORT_FAILED');
        expect(result.textContent).not.toContain('C:\\Films');
    });

    it.each([
        { importing: true, withSummary: true },
        { importing: false, withSummary: false },
    ])(
        'offers nothing while restoring or without a summary (%o)',
        async (state) => {
            const { fixture, button } = await render({
                offer: 'C:\\Films',
                ...state,
            });
            expect(button).toBeNull();
            expect(
                (fixture.nativeElement as HTMLElement).textContent
            ).not.toContain('C:\\Films');
        }
    );

    it('reads only what is added to the result zone', async () => {
        const { result } = await render({ offer: 'C:\\Films' });

        expect(result.getAttribute('aria-atomic')).toBe('false');
    });

    it('describes « Choose this folder » by the offered folder', async () => {
        const { fixture, button } = await render({ offer: 'C:\\Films' });
        document.body.appendChild(fixture.nativeElement);
        try {
            expect(button?.getAttribute('aria-describedby')).toBe(
                'backup-download-folder-offer'
            );
            expect(
                document.getElementById('backup-download-folder-offer')
                    ?.textContent
            ).toContain('C:\\Films');
        } finally {
            (fixture.nativeElement as HTMLElement).remove();
        }
    });

    it('moves the focus to « Import » once the folder is chosen here', async () => {
        const { fixture, button } = await render({ offer: 'C:\\Films' });
        const element = fixture.nativeElement as HTMLElement;
        document.body.appendChild(element);
        try {
            const importButton = Array.from(
                element.querySelectorAll('button')
            ).find(
                (candidate) =>
                    candidate.textContent?.trim() === 'SETTINGS.IMPORT_DATA'
            );
            expect(importButton).toBeDefined();
            expect(button).not.toBeNull();
            button?.focus();
            expect(document.activeElement).toBe(button);
            button?.click();

            fixture.componentRef.setInput('downloadFolderOffer', null);
            fixture.componentRef.setInput('downloadFolderChosen', 'C:\\Films');
            fixture.detectChanges();
            await fixture.whenStable();

            expect(document.activeElement).not.toBe(document.body);
            expect(document.activeElement).toBe(importButton);
        } finally {
            element.remove();
        }
    });

    it('leaves the focus where it moved while the dialog was open', async () => {
        const { fixture, button } = await render({ offer: 'C:\\Films' });
        const emitted = jest.fn();
        fixture.componentInstance.chooseDownloadFolder.subscribe(emitted);
        const element = fixture.nativeElement as HTMLElement;
        document.body.appendChild(element);
        const elsewhere = document.createElement('input');
        document.body.appendChild(elsewhere);
        try {
            expect(button).not.toBeNull();
            button?.focus();
            expect(document.activeElement).toBe(button);
            button?.click();
            expect(emitted).toHaveBeenCalledTimes(1);
            elsewhere.focus();
            expect(document.activeElement).toBe(elsewhere);

            fixture.componentRef.setInput('downloadFolderOffer', null);
            fixture.componentRef.setInput('downloadFolderChosen', 'C:\\Films');
            fixture.detectChanges();
            await fixture.whenStable();

            expect(document.activeElement).toBe(elsewhere);
        } finally {
            elsewhere.remove();
            element.remove();
        }
    });

    it('takes the focus once per click, never for a later choice', async () => {
        const { fixture, button } = await render({ offer: 'C:\\Films' });
        const element = fixture.nativeElement as HTMLElement;
        document.body.appendChild(element);
        try {
            const importButton = Array.from(
                element.querySelectorAll('button')
            ).find(
                (candidate) =>
                    candidate.textContent?.trim() === 'SETTINGS.IMPORT_DATA'
            );
            expect(importButton).toBeDefined();
            button?.focus();
            button?.click();
            fixture.componentRef.setInput('downloadFolderOffer', null);
            fixture.componentRef.setInput('downloadFolderChosen', 'C:\\Films');
            fixture.detectChanges();
            await fixture.whenStable();
            expect(document.activeElement).not.toBe(document.body);
            expect(document.activeElement).toBe(importButton);
            (document.activeElement as HTMLElement | null)?.blur();
            expect(document.activeElement).toBe(document.body);

            fixture.componentRef.setInput('downloadFolderChosen', 'D:\\Videos');
            fixture.detectChanges();
            await fixture.whenStable();

            expect(document.activeElement).toBe(document.body);
        } finally {
            element.remove();
        }
    });

    it('focuses « Import » once the dialog closes on a choice, as the facade sets it', async () => {
        const { fixture, button } = await render({ offer: 'C:\\Films' });
        const element = fixture.nativeElement as HTMLElement;
        document.body.appendChild(element);
        try {
            const importButton = Array.from(
                element.querySelectorAll('button')
            ).find(
                (candidate) =>
                    candidate.textContent?.trim() === 'SETTINGS.IMPORT_DATA'
            );
            button?.focus();
            button?.click();
            fixture.componentRef.setInput('isChoosingDownloadFolder', true);
            fixture.componentRef.setInput('isBackupBusy', true);
            fixture.detectChanges();
            expect(importButton?.disabled).toBe(true);

            fixture.componentRef.setInput('downloadFolderOffer', null);
            fixture.componentRef.setInput('downloadFolderChosen', 'C:\\Films');
            fixture.componentRef.setInput('isChoosingDownloadFolder', false);
            fixture.componentRef.setInput('isBackupBusy', false);
            fixture.detectChanges();
            await fixture.whenStable();

            expect(document.activeElement).toBe(importButton);
        } finally {
            element.remove();
        }
    });

    it('never takes the focus for a folder chosen elsewhere', async () => {
        const { fixture } = await render({});
        const element = fixture.nativeElement as HTMLElement;
        document.body.appendChild(element);
        try {
            (document.activeElement as HTMLElement | null)?.blur();
            expect(document.activeElement).toBe(document.body);

            fixture.componentRef.setInput('downloadFolderChosen', 'C:\\Films');
            fixture.detectChanges();
            await fixture.whenStable();

            expect(document.activeElement).toBe(document.body);
        } finally {
            element.remove();
        }
    });
});

// 3R-FIREBASE-COMPTE-ENVOI-AUTO-F1 (C549 A, Hugo, 15 Dec 2026 at 10:12): the
// Firebase card of a PC not connected yet offers this section's import —
// the same output, greyed as « Importer », and the last restore's summary.
describe('SettingsBackupSectionComponent — the Firebase card offers its import', () => {
    const host = window as unknown as { electron?: unknown };

    afterEach(() => {
        delete host.electron;
    });

    async function render(
        electron: unknown = {
            firebaseBackupStatus: jest.fn(() => Promise.resolve(status())),
            firebaseBackupConnect: jest.fn(),
            firebaseBackupDisconnect: jest.fn(),
            firebaseBackupSendNow: jest.fn(),
            firebaseBackupImportConnection: jest.fn(),
        }
    ) {
        host.electron = electron;
        await TestBed.configureTestingModule({
            imports: [
                SettingsBackupSectionComponent,
                TranslateModule.forRoot(),
            ],
            providers: [provideRouter([])],
        }).compileComponents();
        const fixture = TestBed.createComponent(SettingsBackupSectionComponent);
        fixture.componentRef.setInput('playlistDeleteSummary', {
            total: 0,
            m3u: 0,
            xtream: 0,
            stalker: 0,
        });
        const imports = jest.fn();
        fixture.componentInstance.importData.subscribe(imports);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;
        const offerButton = () =>
            element.querySelector<HTMLButtonElement>(
                '[data-test="import-offer-button"]'
            );
        const settle = async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            fixture.detectChanges();
        };
        return { fixture, element, imports, offerButton, settle };
    }

    it('its button asks the same import as « Importer »', async () => {
        const { imports, offerButton, settle } = await render();
        expect(offerButton()).not.toBeNull();
        offerButton()?.click();
        await settle();
        expect(imports).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['the library not ready', 'unavailable'],
        ['a reset under way', 'isRemovingAllPlaylists'],
        ['another backup command', 'isBackupBusy'],
    ])('greyed as « Importer » with %s', async (_label, input) => {
        const { fixture, offerButton, settle } = await render();
        fixture.componentRef.setInput(input, true);
        await settle();
        expect(offerButton()?.disabled).toBe(true);
    });

    it('a restore under way: busy; its summary without a connection: why, in the card', async () => {
        const { fixture, element, offerButton, settle } = await render();
        fixture.componentRef.setInput('isImportingData', true);
        await settle();
        expect(offerButton()?.getAttribute('aria-busy')).toBe('true');

        fixture.componentRef.setInput('isImportingData', false);
        fixture.componentRef.setInput('importSummary', {
            imported: 1,
            merged: 0,
            skipped: 0,
            failed: 0,
            errors: [],
        } satisfies PlaylistBackupImportSummary);
        await settle();
        expect(
            element.querySelector('[data-test="import-note"]')?.textContent
        ).toContain('SETTINGS.FIREBASE_BACKUP.IMPORT_NO_CONNECTION');
    });

    // The mobile app, 5.3 (Hugo, 30 Dec 2026 at 02:05): « Téléphone perdu ? »,
    // under the card whose password cuts that phone off.
    async function lostPhone(electron: unknown) {
        const { element, settle } = await render(electron);
        const find = (selector: string) =>
            element.querySelector<HTMLElement>(selector);
        const press = async (selector: string) => {
            find(selector)?.click();
            await settle();
        };
        const steps = () =>
            Array.from(element.querySelectorAll('.lost-phone__step')).map(
                (step) => step.getAttribute('data-test')
            );
        return { element, find, press, steps };
    }
    const TOGGLE = '[data-test="lost-phone-toggle"]';
    const CHANGE = '[data-test="lost-phone-password"] button';

    it('the phone lost: what to do, in order, once asked for; its password button leads to the card’s box', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        const { element, find, press, steps } = await lostPhone(bridge);
        expect(
            Array.from(element.querySelectorAll('[data-setting-id]')).map(
                (row) => row.getAttribute('data-setting-id')
            )
        ).toEqual([
            'import-export-data',
            'firebase-backup-pc',
            'lost-phone',
            'remove-all-playlists',
        ]);
        expect(steps()).toEqual([]);

        await press(TOGGLE);
        expect(find(TOGGLE)?.getAttribute('aria-expanded')).toBe('true');
        // The backup's password before the provider's, or the lost phone
        // would be sent the new account.
        expect(steps()).toEqual([
            'lost-phone-lock',
            'lost-phone-erase',
            'lost-phone-password',
            'lost-phone-provider',
        ]);
        expect(
            Array.from(element.querySelectorAll('.lost-phone__step a')).map(
                (link) => link.getAttribute('href')
            )
        ).toEqual([
            'https://android.com/lock',
            'https://www.android.com/find',
            '/workspace/sources',
        ]);

        const OLD = '[data-test="old-password"]';
        await press(CHANGE);
        expect(find(OLD)).not.toBeNull();
        expect(document.activeElement).toBe(find(OLD));
        // The box is open already: the cursor comes back to it.
        find(TOGGLE)?.focus();
        await press(CHANGE);
        expect(document.activeElement).toBe(find(OLD));

        // Greyed as the card's own while it sends.
        bridge.firebaseBackupSendNow.mockReturnValueOnce(
            new Promise(() => undefined)
        );
        await press('[data-test="send-now"]');
        expect((find(CHANGE) as HTMLButtonElement).disabled).toBe(true);
    });

    it('the phone lost, no backup on this PC: no password to change, the three others', async () => {
        const { press, steps } = await lostPhone(makeBridge(status()).bridge);
        await press(TOGGLE);
        expect(steps()).toEqual([
            'lost-phone-lock',
            'lost-phone-erase',
            'lost-phone-provider',
        ]);
    });
});
