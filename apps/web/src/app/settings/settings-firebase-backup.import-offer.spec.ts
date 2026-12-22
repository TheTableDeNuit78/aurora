import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import type { PlaylistBackupImportSummary } from '@iptvnator/services/playlist-backup';
import type {
    FirebaseBackupFileRestore,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { SettingsFirebaseBackupComponent } from './settings-firebase-backup.component';
import {
    makeBridge,
    SIGNED_IN,
    status,
} from './test-stubs/firebase-backup-bridge.stub';

/**
 * 3R-FIREBASE-COMPTE-ENVOI-AUTO-F1 (C549 A, Hugo, 15 Dec 2026 at 10:12:
 * « c549a »; #2322, 14 Dec at 13:28: « pas besoin de mettre la clé sur
 * chaque appareil. Pareil pour le compte Firebase »): on a PC not connected
 * yet, the Firebase card first offers the other PC's backup file — the
 * connection and every setting come with it — with the section's own
 * import; it says why this PC is still not connected after a file that
 * could not do it, and never once it is.
 */

const host = window as unknown as { electron?: unknown };
const KEY = 'SETTINGS.FIREBASE_BACKUP.';

function summaryOf(
    firebase?: FirebaseBackupFileRestore
): PlaylistBackupImportSummary {
    return {
        imported: 1,
        merged: 0,
        skipped: 0,
        failed: 0,
        errors: [],
        ...(firebase === undefined ? {} : { firebase }),
    };
}

/** The bridge of a main that takes the file's connection. */
function bridgeWithImport(initial: FirebaseBackupStatus) {
    const made = makeBridge(initial);
    return {
        ...made,
        bridge: {
            ...made.bridge,
            firebaseBackupImportConnection: jest.fn(() =>
                Promise.resolve<FirebaseBackupFileRestore>('restored')
            ),
        },
    };
}

describe('SettingsFirebaseBackupComponent — the backup file offered on a PC not connected yet', () => {
    let fixture: ComponentFixture<SettingsFirebaseBackupComponent>;
    let asked: jest.Mock;
    let outside: HTMLInputElement;
    let originalScrollIntoView: Element['scrollIntoView'];

    const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
    const find = (test: string): HTMLElement | null =>
        el().querySelector(`[data-test="${test}"]`);
    const offerButton = (): HTMLButtonElement | null =>
        find('import-offer-button') as HTMLButtonElement | null;

    async function settle(): Promise<void> {
        for (let round = 0; round < 3; round++) {
            await new Promise((done) => setTimeout(done, 0));
            fixture.detectChanges();
        }
    }

    async function mount(electron: unknown): Promise<void> {
        host.electron = electron;
        await TestBed.configureTestingModule({
            imports: [
                SettingsFirebaseBackupComponent,
                TranslateModule.forRoot(),
                MatIconTestingModule,
                NoopAnimationsModule,
            ],
            providers: [
                {
                    provide: DialogService,
                    useValue: {
                        openConfirmDialog: jest.fn(() => Promise.resolve()),
                    } satisfies Pick<DialogService, 'openConfirmDialog'>,
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(SettingsFirebaseBackupComponent);
        document.body.appendChild(fixture.nativeElement as HTMLElement);
        fixture.componentInstance.importBackup.subscribe(() => asked());
        fixture.detectChanges();
        await settle();
    }

    async function setInput(name: string, value: unknown): Promise<void> {
        fixture.componentRef.setInput(name, value);
        await settle();
    }

    /** One of the app's translation files, from the root or from apps/web. */
    function i18n(lang: 'en' | 'fr'): Record<string, string> {
        const dir = [
            resolve(process.cwd(), 'apps/web/src/assets/i18n'),
            resolve(process.cwd(), 'src/assets/i18n'),
        ].find((d) => existsSync(join(d, `${lang}.json`)));
        if (dir === undefined) throw new Error(`${lang}.json not found`);
        return (
            JSON.parse(readFileSync(join(dir, `${lang}.json`), 'utf8')) as {
                SETTINGS: { FIREBASE_BACKUP: Record<string, string> };
            }
        ).SETTINGS.FIREBASE_BACKUP;
    }

    beforeEach(() => {
        asked = jest.fn();
        originalScrollIntoView = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = jest.fn();
        outside = document.createElement('input');
        document.body.appendChild(outside);
    });

    afterEach(() => {
        delete host.electron;
        Element.prototype.scrollIntoView = originalScrollIntoView;
        outside.remove();
        (fixture?.nativeElement as HTMLElement | undefined)?.remove();
    });

    it("not connected yet: the offer first in the card, its words and its button, which asks the section's import once", async () => {
        await mount(bridgeWithImport(status()).bridge);

        const offer = find('import-offer');
        expect(offer).not.toBeNull();
        const card = el().querySelector('#firebase-backup .settings-card');
        expect(card?.firstElementChild).toBe(offer);
        expect(offer?.textContent).toContain(`${KEY}IMPORT_OFFER`);
        const button = offerButton();
        expect(button?.textContent).toContain(`${KEY}IMPORT_OFFER_BUTTON`);
        expect(button?.disabled).toBe(false);
        expect(button?.getAttribute('aria-describedby')).toBe(
            'firebase-import-offer-text'
        );
        expect(
            document.getElementById('firebase-import-offer-text')?.textContent
        ).toContain(`${KEY}IMPORT_OFFER`);
        // The sign-in fields stay under it.
        expect(find('api-key')).not.toBeNull();
        expect(find('import-note')).toBeNull();

        button?.click();
        await settle();
        expect(asked).toHaveBeenCalledTimes(1);
    });

    it('no offer: connected, connected but its engine halted, waiting for its password (connected), the status not known yet, or a main that cannot take the connection', async () => {
        await mount(bridgeWithImport(SIGNED_IN).bridge);
        expect(find('import-offer')).toBeNull();
        TestBed.resetTestingModule();
        (fixture.nativeElement as HTMLElement).remove();

        // Set on this PC, its engine stopped for good: also « off »
        // (backup-service-state.ts idleStateOf) — connected all the same.
        await mount(bridgeWithImport({ ...SIGNED_IN, state: 'off' }).bridge);
        expect(find('import-offer')).toBeNull();
        TestBed.resetTestingModule();
        (fixture.nativeElement as HTMLElement).remove();

        await mount(
            bridgeWithImport({ ...SIGNED_IN, state: 'needs-sign-in' }).bridge
        );
        expect(find('import-offer')).toBeNull();
        expect(find('api-key')).not.toBeNull();
        TestBed.resetTestingModule();
        (fixture.nativeElement as HTMLElement).remove();

        const pending = bridgeWithImport(status());
        pending.bridge.firebaseBackupStatus = jest.fn(
            () => new Promise<FirebaseBackupStatus>(() => undefined)
        );
        await mount(pending.bridge);
        expect(find('import-offer')).toBeNull();
        TestBed.resetTestingModule();
        (fixture.nativeElement as HTMLElement).remove();

        // An older main: the file would bring no connection.
        await mount(makeBridge(status()).bridge);
        expect(find('import-offer')).toBeNull();
    });

    it("greyed as the section's « Importer », busy with a spinner while a file is restored; a click then asks nothing", async () => {
        await mount(bridgeWithImport(status()).bridge);

        await setInput('importDisabled', true);
        expect(offerButton()?.disabled).toBe(true);
        fixture.componentInstance.askImport();
        expect(asked).not.toHaveBeenCalled();

        await setInput('importDisabled', false);
        await setInput('importing', true);
        expect(offerButton()?.disabled).toBe(true);
        expect(offerButton()?.getAttribute('aria-busy')).toBe('true');
        expect(
            offerButton()?.querySelector('mat-progress-spinner')
        ).not.toBeNull();
        fixture.componentInstance.askImport();
        expect(asked).not.toHaveBeenCalled();

        await setInput('importing', false);
        expect(offerButton()?.disabled).toBe(false);
        expect(offerButton()?.getAttribute('aria-busy')).toBe('false');
        expect(offerButton()?.querySelector('mat-progress-spinner')).toBeNull();
    });

    it('still not connected after a restore: why, under the button, in the live region — no connection, a broken one, not written here', async () => {
        await mount(bridgeWithImport(status()).bridge);
        const live = find('import-note-live');
        expect(live?.getAttribute('role')).toBe('status');
        expect(live?.getAttribute('aria-live')).toBe('polite');

        const cases: [FirebaseBackupFileRestore | undefined, string | null][] =
            [
                [undefined, `${KEY}IMPORT_NO_CONNECTION`],
                ['invalid', `${KEY}IMPORT_INVALID`],
                ['failed', `${KEY}IMPORT_WRITE_FAILED`],
                // Restored: the status pushed shows the account, nothing here.
                ['restored', null],
            ];
        for (const [firebase, note] of cases) {
            await setInput('importSummary', summaryOf(firebase));
            if (note === null) expect(find('import-note')).toBeNull();
            else expect(find('import-note')?.textContent?.trim()).toBe(note);
            // Inside the live region that is always there.
            if (note !== null)
                expect(live?.contains(find('import-note'))).toBe(true);
        }

        // A restore under way (the section empties its summary): no note.
        await setInput('importSummary', summaryOf());
        await setInput('importSummary', null);
        expect(find('import-note')).toBeNull();
    });

    it("connected (by the file or the fields): the offer goes, and that restore's note never comes back — a new file says its own", async () => {
        const { bridge, push } = bridgeWithImport(status());
        await mount(bridge);
        const without = summaryOf();
        await setInput('importSummary', without);
        expect(find('import-note')).not.toBeNull();

        push(SIGNED_IN);
        await settle();
        expect(find('import-offer')).toBeNull();
        expect(find('import-note')).toBeNull();

        // Signed out later: the offer is back, without the old note.
        push(status({ email: SIGNED_IN.email }));
        await settle();
        expect(find('import-offer')).not.toBeNull();
        expect(find('import-note')).toBeNull();

        // Another file without a connection: its note.
        await setInput('importSummary', summaryOf());
        expect(find('import-note')?.textContent?.trim()).toBe(
            `${KEY}IMPORT_NO_CONNECTION`
        );
    });

    it('connected by the file asked here: its button gone with the offer, the focus on « Envoyer maintenant »', async () => {
        const { bridge, push } = bridgeWithImport(status());
        await mount(bridge);
        const button = offerButton();
        button?.focus();
        button?.click();
        await settle();
        expect(asked).toHaveBeenCalledTimes(1);

        push({ ...SIGNED_IN, state: 'restoring' });
        await settle();
        expect(find('import-offer')).toBeNull();
        expect(document.activeElement).toBe(find('send-now'));
    });

    it('never taken elsewhere: a field focused meanwhile keeps it; a status pushed without the offer clicked takes nothing', async () => {
        const first = bridgeWithImport(status());
        await mount(first.bridge);
        offerButton()?.focus();
        offerButton()?.click();
        await settle();
        outside.focus();
        first.push(SIGNED_IN);
        await settle();
        expect(document.activeElement).toBe(outside);
        TestBed.resetTestingModule();
        (fixture.nativeElement as HTMLElement).remove();

        const second = bridgeWithImport(status());
        await mount(second.bridge);
        (document.activeElement as HTMLElement | null)?.blur();
        second.push(SIGNED_IN);
        await settle();
        expect(document.activeElement).toBe(document.body);
    });

    it('its words, in French with « tu » and in English, for each key the card uses', () => {
        const fr = i18n('fr');
        const en = i18n('en');
        const nb = ' ';
        expect(fr['IMPORT_OFFER']).toBe(
            `Ton autre PC est déjà branché${nb}? Importe son fichier de sauvegarde${nb}: la connexion et tous tes réglages viennent avec.`
        );
        expect(fr['IMPORT_OFFER_BUTTON']).toBe(
            'Importer le fichier de sauvegarde'
        );
        expect(en['IMPORT_OFFER_BUTTON']).toBe('Import the backup file');
        for (const key of [
            'IMPORT_OFFER',
            'IMPORT_OFFER_BUTTON',
            'IMPORT_NO_CONNECTION',
            'IMPORT_INVALID',
            'IMPORT_WRITE_FAILED',
        ]) {
            expect(fr[key]?.length).toBeGreaterThan(0);
            expect(en[key]?.length).toBeGreaterThan(0);
            expect(fr[key]).not.toMatch(/\bvous\b|\bvotre\b|\bvos\b/i);
        }
        // Never the same name as the section's « Import » button: the
        // e2e find that one by its exact name.
        expect(en['IMPORT_OFFER_BUTTON']).not.toBe('Import');
    });
});
