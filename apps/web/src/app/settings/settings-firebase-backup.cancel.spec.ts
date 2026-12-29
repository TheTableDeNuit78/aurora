import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import type { FirebaseBackupAnswer } from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { SettingsFirebaseBackupComponent } from './settings-firebase-backup.component';
import {
    answer,
    makeBridge,
    SIGNED_IN,
} from './test-stubs/firebase-backup-bridge.stub';

const host = window as unknown as { electron?: unknown };
const KEY = 'SETTINGS.FIREBASE_BACKUP.';

/**
 * 3R-FIREBASE-ANNULER-ENVOI-F5 (Hugo, 8 Dec 2026 at 14:35: « impossible
 * d'annuler pendant l'envoi »): Settings → Backup, « Annuler » while a send
 * goes on — present and clickable, asked once, « Envoi annulé » said (never
 * as an error), the card back as it was.
 */
describe('SettingsFirebaseBackupComponent — « Annuler » during a send', () => {
    let fixture: ComponentFixture<SettingsFirebaseBackupComponent>;
    let originalScrollIntoView: Element['scrollIntoView'];

    const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
    const find = (test: string): HTMLElement | null =>
        el().querySelector(`[data-test="${test}"]`);
    const button = (test: string): HTMLButtonElement =>
        find(test) as HTMLButtonElement;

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
        fixture.detectChanges();
        await settle();
    }

    async function click(test: string): Promise<void> {
        const target = find(test) as HTMLButtonElement | null;
        if (target === null) throw new Error(`no button ${test}`);
        target.click();
        await settle();
    }

    /** A bridge with « Annuler », its send held until `finish`. */
    function heldSend() {
        const made = makeBridge(SIGNED_IN);
        let finish: (answer: FirebaseBackupAnswer) => void = () => undefined;
        made.bridge.firebaseBackupSendNow.mockImplementationOnce(
            () =>
                new Promise<FirebaseBackupAnswer>((resolve) => {
                    finish = resolve;
                })
        );
        // The main answers the held send `cancelled`, then « Annuler » ok.
        const firebaseBackupCancelSend = jest.fn(() => {
            finish({ ok: false, error: 'cancelled', status: SIGNED_IN });
            return answer(true, null, SIGNED_IN);
        });
        return {
            ...made,
            firebaseBackupCancelSend,
            electron: { ...made.bridge, firebaseBackupCancelSend },
            finish: (next: FirebaseBackupAnswer) => finish(next),
        };
    }

    beforeEach(() => {
        // jsdom has no scrollIntoView (the card's error scrolls into view).
        originalScrollIntoView = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = jest.fn();
    });

    afterEach(() => {
        delete host.electron;
        Element.prototype.scrollIntoView = originalScrollIntoView;
    });

    it('during the send: « Annuler » present and active; its click asks once; « Envoi annulé », never an error; the card as before', async () => {
        const held = heldSend();
        await mount(held.electron);
        // No send: no « Annuler ».
        expect(find('cancel-send')).toBeNull();

        await click('send-now');
        expect(held.bridge.firebaseBackupSendNow).toHaveBeenCalledTimes(1);
        expect(find('cancel-send')).not.toBeNull();
        expect(button('cancel-send').disabled).toBe(false);
        expect(button('send-now').disabled).toBe(true);

        // Twice, fast: asked once.
        button('cancel-send').click();
        button('cancel-send').click();
        await settle();

        expect(held.firebaseBackupCancelSend).toHaveBeenCalledTimes(1);
        expect(find('cancel-send')).toBeNull();
        expect(find('error')).toBeNull();
        expect(fixture.componentInstance.error()).toBeNull();
        expect(find('done')?.textContent).toContain(`${KEY}SEND_CANCELLED`);
        expect(find('state')?.textContent).toContain(`${KEY}STATE_READY`);
        expect(button('send-now').disabled).toBe(false);
        // The button clicked is gone: the focus back on « Envoyer maintenant ».
        expect(document.activeElement).toBe(find('send-now'));
    });

    it('a send the status says (the schedule’s): « Annuler » shows and stops it', async () => {
        const held = heldSend();
        await mount(held.electron);

        held.push({ ...SIGNED_IN, state: 'sending' });
        await settle();
        expect(button('cancel-send').disabled).toBe(false);

        await click('cancel-send');
        expect(held.firebaseBackupCancelSend).toHaveBeenCalledTimes(1);
        expect(find('cancel-send')).toBeNull();
        expect(find('done')?.textContent).toContain(`${KEY}SEND_CANCELLED`);
        expect(find('state')?.textContent).toContain(`${KEY}STATE_READY`);

        // DEFAUT-FIREBASE-A-JOUR-APRES-REFUS-F1: the send before had failed:
        // still said, beside « Envoi annulé ».
        const failed = { ...SIGNED_IN, lastError: 'quota' };
        held.firebaseBackupCancelSend.mockImplementationOnce(() =>
            answer(true, null, failed)
        );
        held.push({ ...failed, state: 'sending' });
        await settle();
        await click('cancel-send');
        expect(find('done')?.textContent).toContain(`${KEY}SEND_CANCELLED`);
        expect(find('state')?.textContent).toContain(`${KEY}STATE_FAILED`);
        expect(find('failed-reason')?.textContent).toContain(
            `${KEY}ERROR_QUOTA`
        );
    });

    it('nothing under way any more (`not-sending`): « Annuler » says nothing, the send’s own answer does', async () => {
        const held = heldSend();
        held.firebaseBackupCancelSend.mockImplementationOnce(() =>
            answer(false, 'not-sending', { ...SIGNED_IN, state: 'sending' })
        );
        await mount(held.electron);
        await click('send-now');

        await click('cancel-send');
        expect(held.firebaseBackupCancelSend).toHaveBeenCalledTimes(1);
        expect(find('done')).toBeNull();
        expect(find('error')).toBeNull();

        held.finish({ ok: true, error: null, status: SIGNED_IN });
        await settle();
        expect(find('done')?.textContent).toContain(`${KEY}SENT`);
        expect(find('cancel-send')).toBeNull();
    });

    it('a main without « Annuler »: no button, the send as before', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        let finish: (answer: FirebaseBackupAnswer) => void = () => undefined;
        bridge.firebaseBackupSendNow.mockImplementationOnce(
            () =>
                new Promise<FirebaseBackupAnswer>((resolve) => {
                    finish = resolve;
                })
        );
        await mount(bridge);
        await click('send-now');
        expect(find('cancel-send')).toBeNull();
        finish({ ok: true, error: null, status: SIGNED_IN });
        await settle();
        expect(find('done')?.textContent).toContain(`${KEY}SENT`);
    });

    // The survivors of the Stryker of 8 Dec 2026 at 21:29.
    it('no main (the browser), or no status read yet: « Annuler » neither shows nor fails', async () => {
        await mount(undefined);
        const page = fixture.componentInstance;
        expect(page.canCancelSend()).toBe(false);
        await page.cancelSend();
        expect(page.error()).toBeNull();
        TestBed.resetTestingModule();

        const held = heldSend();
        held.bridge.firebaseBackupStatus.mockImplementation(
            () => new Promise<typeof SIGNED_IN>(() => undefined)
        );
        await mount(held.electron);
        expect(fixture.componentInstance.status()).toBeNull();
        expect(fixture.componentInstance.canCancelSend()).toBe(false);
    });

    it('no status, a send that fails: « unknown » said, nothing thrown', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        bridge.firebaseBackupStatus.mockImplementation(
            () => new Promise<typeof SIGNED_IN>(() => undefined)
        );
        bridge.firebaseBackupSendNow.mockRejectedValueOnce(new Error('gone'));
        await mount(bridge);
        const page = fixture.componentInstance;

        await expect(page.sendNow()).resolves.toBeUndefined();
        expect(page.error()).toBe('unknown');
    });

    it('a main without « Annuler », asked anyway: nothing happens, never an error', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        const page = fixture.componentInstance;

        await page.cancelSend();
        expect(page.error()).toBeNull();
        expect(page.done()).toBeNull();
    });

    it('« Annuler » that fails: « unknown » said; asked again, it is asked again', async () => {
        const held = heldSend();
        held.firebaseBackupCancelSend.mockImplementationOnce(() =>
            Promise.reject(new Error('gone'))
        );
        await mount(held.electron);
        const page = fixture.componentInstance;

        await page.cancelSend();
        expect(page.error()).toBe('unknown');
        expect(page.cancelling()).toBe(false);

        await page.cancelSend();
        expect(held.firebaseBackupCancelSend).toHaveBeenCalledTimes(2);
        expect(page.done()).toBe(`${KEY}SEND_CANCELLED`);
    });

    it('a send the main stopped itself (`cancelled`), no click: « Envoi annulé », never an error', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        bridge.firebaseBackupSendNow.mockImplementationOnce(() =>
            answer(false, 'cancelled', SIGNED_IN)
        );
        await mount(bridge);

        await click('send-now');
        expect(find('error')).toBeNull();
        expect(fixture.componentInstance.error()).toBeNull();
        expect(find('done')?.textContent).toContain(`${KEY}SEND_CANCELLED`);
    });

    it('stopped while nothing holds the focus (`activeElement` null): the focus goes to « Envoyer maintenant »', async () => {
        const held = heldSend();
        await mount(held.electron);
        await click('send-now');
        const focus = jest.spyOn(HTMLElement.prototype, 'focus');
        Object.defineProperty(document, 'activeElement', {
            configurable: true,
            get: () => null,
        });
        try {
            await click('cancel-send');
            expect(focus.mock.contexts).toContain(find('send-now'));
        } finally {
            delete (document as { activeElement?: unknown }).activeElement;
            focus.mockRestore();
        }
    });
});
