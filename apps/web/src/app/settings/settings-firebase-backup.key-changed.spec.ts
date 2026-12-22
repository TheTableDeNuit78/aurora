import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import type { FirebaseBackupAnswer } from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { SettingsFirebaseBackupComponent } from './settings-firebase-backup.component';
import {
    makeBridge,
    SIGNED_IN,
} from './test-stubs/firebase-backup-bridge.stub';

const host = window as unknown as { electron?: unknown };
const KEY = 'SETTINGS.FIREBASE_BACKUP.';
const NEEDS_KEY = { ...SIGNED_IN, state: 'needs-backup-key' as const };

/**
 * 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5 (Hugo, 8 Dec 2026 at 14:35: « j'ai dû
 * redémarrer et taper le nouveau mdp »; his « fait ton avis », 21:12):
 * the password changed on another PC, « Envoyer maintenant » clicked here —
 * the card says « Mot de passe à retaper », the cursor in « Mot de passe »,
 * for that click only: a status pushed alone never takes the focus, and a
 * field typed in elsewhere keeps it.
 */
describe('SettingsFirebaseBackupComponent — the password changed on another PC', () => {
    let fixture: ComponentFixture<SettingsFirebaseBackupComponent>;
    let originalScrollIntoView: Element['scrollIntoView'];
    let outside: HTMLInputElement;

    const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
    const find = (test: string): HTMLElement | null =>
        el().querySelector(`[data-test="${test}"]`);

    async function settle(): Promise<void> {
        for (let round = 0; round < 3; round++) {
            await new Promise((resolve) => setTimeout(resolve, 0));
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
        fixture.detectChanges();
        await settle();
    }

    /** A bridge whose send waits until `finish`. */
    function heldSend() {
        const made = makeBridge(SIGNED_IN);
        let finish: (answer: FirebaseBackupAnswer) => void = () => undefined;
        made.bridge.firebaseBackupSendNow.mockImplementationOnce(
            () =>
                new Promise<FirebaseBackupAnswer>((resolve) => {
                    finish = resolve;
                })
        );
        return {
            ...made,
            finish: (next: FirebaseBackupAnswer) => finish(next),
        };
    }

    /** « Envoyer maintenant » clicked, focused as a real click leaves it. */
    async function clickSend(): Promise<void> {
        const send = find('send-now') as HTMLButtonElement;
        send.focus();
        send.click();
        await settle();
    }

    beforeEach(() => {
        // jsdom has no scrollIntoView (the card's error scrolls into view).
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

    it('« Envoyer maintenant » clicked, the password changed elsewhere: « Mot de passe à retaper », the cursor in « Mot de passe »', async () => {
        const held = heldSend();
        await mount(held.bridge);
        await clickSend();
        expect(document.activeElement).toBe(find('send-now'));

        held.finish({ ok: false, error: 'unreadable', status: NEEDS_KEY });
        await settle();

        expect(find('state')?.textContent).toContain(`${KEY}STATE_NEEDS_KEY`);
        expect(find('done')).toBeNull();
        expect(find('send-now')).toBeNull();
        expect(find('password')).not.toBeNull();
        expect(document.activeElement).toBe(find('password'));
    });

    it('the same status pushed alone (no click): the fields, no focus taken', async () => {
        const { bridge, push } = makeBridge(SIGNED_IN);
        await mount(bridge);
        push(NEEDS_KEY);
        await settle();

        expect(find('state')?.textContent).toContain(`${KEY}STATE_NEEDS_KEY`);
        expect(find('password')).not.toBeNull();
        expect(document.activeElement).toBe(document.body);
    });

    it('a field typed in elsewhere while the send runs: it keeps the focus', async () => {
        const held = heldSend();
        await mount(held.bridge);
        await clickSend();
        outside.focus();

        held.finish({ ok: false, error: 'unreadable', status: NEEDS_KEY });
        await settle();

        expect(find('password')).not.toBeNull();
        expect(document.activeElement).toBe(outside);
    });

    it('the send clicked ends otherwise (sent): no focus moved to « Mot de passe »', async () => {
        const held = heldSend();
        await mount(held.bridge);
        await clickSend();

        held.finish({ ok: true, error: null, status: SIGNED_IN });
        await settle();

        expect(find('done')?.textContent).toContain(`${KEY}SENT`);
        expect(find('password')).toBeNull();
        expect(document.activeElement).toBe(find('send-now'));
    });
});
