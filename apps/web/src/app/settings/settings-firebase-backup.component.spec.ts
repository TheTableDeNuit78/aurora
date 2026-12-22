import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import type {
    FirebaseBackupAnswer,
    FirebaseBackupSignIn,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import { SettingsFirebaseBackupComponent } from './settings-firebase-backup.component';

/**
 * Settings → Backup → « Sauvegarde Firebase » (3R-FIREBASE): the fields
 * when not signed in, the state and its buttons when signed in, the
 * restore only after its confirmation, the error kept with the fields,
 * and nothing at all without the PC app's bridge.
 */

const host = window as unknown as { electron?: unknown };
const KEY = 'SETTINGS.FIREBASE_BACKUP.';

function status(
    over: Partial<FirebaseBackupStatus> = {}
): FirebaseBackupStatus {
    return {
        configured: false,
        state: 'off',
        lastSuccessAt: null,
        lastError: null,
        apiKey: null,
        databaseUrl: null,
        email: null,
        ...over,
    };
}

const SIGNED_IN = status({
    configured: true,
    state: 'ready',
    lastSuccessAt: new Date(2026, 11, 1, 19, 39).getTime(),
    apiKey: 'web-key',
    databaseUrl: 'https://aurora.firebasedatabase.app',
    email: 'hugo@example.test',
});

function answer(
    ok: boolean,
    error: string | null,
    state: FirebaseBackupStatus
): Promise<FirebaseBackupAnswer> {
    return Promise.resolve({ ok, error, status: state });
}

function makeBridge(initial: FirebaseBackupStatus) {
    let push: ((next: FirebaseBackupStatus) => void) | null = null;
    const unsubscribe = jest.fn();
    const bridge = {
        firebaseBackupStatus: jest.fn(() => Promise.resolve(initial)),
        firebaseBackupConnect: jest.fn((_input: FirebaseBackupSignIn) =>
            answer(true, null, SIGNED_IN)
        ),
        firebaseBackupDisconnect: jest.fn(() =>
            answer(true, null, status({ email: SIGNED_IN.email }))
        ),
        firebaseBackupRestore: jest.fn(() => answer(true, null, SIGNED_IN)),
        firebaseBackupSendNow: jest.fn(() => answer(true, null, SIGNED_IN)),
        onFirebaseBackupStatus: jest.fn(
            (callback: (next: FirebaseBackupStatus) => void) => {
                push = callback;
                return unsubscribe;
            }
        ),
    };
    return {
        bridge,
        unsubscribe,
        push: (next: FirebaseBackupStatus) => push?.(next),
    };
}

describe('SettingsFirebaseBackupComponent', () => {
    let fixture: ComponentFixture<SettingsFirebaseBackupComponent>;

    const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
    const find = (test: string): HTMLElement | null =>
        el().querySelector(`[data-test="${test}"]`);
    const text = (): string => el().textContent ?? '';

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
        }).compileComponents();
        fixture = TestBed.createComponent(SettingsFirebaseBackupComponent);
        fixture.detectChanges();
        await settle();
    }

    function typeInto(test: string, value: string): void {
        const input = find(test) as HTMLInputElement;
        input.value = value;
        input.dispatchEvent(new Event('input'));
    }

    async function click(test: string): Promise<void> {
        const button = find(test) as HTMLButtonElement | null;
        if (button === null) throw new Error(`no button ${test}`);
        button.click();
        await settle();
    }

    afterEach(() => {
        delete host.electron;
    });

    it('without the PC app (no window.electron): no card at all', async () => {
        await mount(undefined);
        expect(el().querySelector('#firebase-backup')).toBeNull();
        expect(text().trim()).toBe('');
    });

    it('a PC app without the backup commands: no card either', async () => {
        await mount({ getAppUpdateStatus: jest.fn() });
        expect(el().querySelector('#firebase-backup')).toBeNull();
    });

    it('not signed in: the 4 fields, the warning about the password, the two buttons', async () => {
        const { bridge } = makeBridge(status());
        await mount(bridge);
        for (const field of [
            'api-key',
            'database-url',
            'email-field',
            'password',
        ])
            expect(find(field)).not.toBeNull();
        expect((find('password') as HTMLInputElement).type).toBe('password');
        expect(find('password-warning')?.textContent).toContain(
            `${KEY}PASSWORD_WARNING`
        );
        expect(find('sign-in')).not.toBeNull();
        expect(find('create')).not.toBeNull();
        expect(find('send-now')).toBeNull();
        expect(find('restore')).toBeNull();
        expect(find('sign-out')).toBeNull();
    });

    it('signs in: the typed fields go to the main process, then the password leaves the page', async () => {
        const { bridge } = makeBridge(status());
        await mount(bridge);
        typeInto('api-key', 'web-key');
        typeInto('database-url', 'https://aurora.firebasedatabase.app');
        typeInto('email-field', 'hugo@example.test');
        typeInto('password', 'Tres-Secret-42');
        await click('sign-in');
        expect(bridge.firebaseBackupConnect).toHaveBeenCalledTimes(1);
        expect(bridge.firebaseBackupConnect).toHaveBeenCalledWith({
            apiKey: 'web-key',
            databaseUrl: 'https://aurora.firebasedatabase.app',
            email: 'hugo@example.test',
            password: 'Tres-Secret-42',
            create: false,
        });
        expect(fixture.componentInstance.password()).toBe('');
        expect(find('password')).toBeNull();
        expect(find('state')?.textContent).toContain(`${KEY}STATE_READY`);
        expect(find('done')?.textContent).toContain(`${KEY}CONNECTED`);
    });

    it('« Créer le compte » asks for a new account', async () => {
        const { bridge } = makeBridge(status());
        await mount(bridge);
        await click('create');
        expect(bridge.firebaseBackupConnect).toHaveBeenCalledWith(
            expect.objectContaining({ create: true })
        );
    });

    it('a sign-in that fails: its message, and the fields kept as typed', async () => {
        const { bridge } = makeBridge(status());
        bridge.firebaseBackupConnect.mockImplementation(() =>
            answer(false, 'wrong-credentials', status())
        );
        await mount(bridge);
        typeInto('api-key', 'web-key');
        typeInto('email-field', 'hugo@example.test');
        typeInto('password', 'pas-le-bon');
        await click('sign-in');
        expect(find('error')?.textContent).toContain(
            `${KEY}ERROR_WRONG_CREDENTIALS`
        );
        expect((find('api-key') as HTMLInputElement).value).toBe('web-key');
        expect((find('email-field') as HTMLInputElement).value).toBe(
            'hugo@example.test'
        );
        expect((find('password') as HTMLInputElement).value).toBe('pas-le-bon');
        expect(find('send-now')).toBeNull();
    });

    it('e-mail sign-in off in the console (3R-FIREBASE-MESSAGE-AUTH): its own message, which says where to turn it on', async () => {
        const { bridge } = makeBridge(status());
        bridge.firebaseBackupConnect.mockImplementation(() =>
            answer(false, 'sign-in-disabled', status())
        );
        await mount(bridge);
        await click('create');
        expect(find('error')?.textContent).toContain(
            `${KEY}ERROR_SIGN_IN_DISABLED`
        );
        // ES modules here (no __dirname): from the workspace root or apps/web.
        const i18n =
            [
                resolve(process.cwd(), 'apps/web/src/assets/i18n'),
                resolve(process.cwd(), 'src/assets/i18n'),
            ].find((dir) => existsSync(join(dir, 'fr.json'))) ?? '';
        for (const lang of ['fr', 'en']) {
            const texts = JSON.parse(
                readFileSync(join(i18n, `${lang}.json`), 'utf8')
            );
            const text = texts.SETTINGS.FIREBASE_BACKUP.ERROR_SIGN_IN_DISABLED;
            expect({ lang, text }).toEqual({
                lang,
                text: expect.stringContaining('Authentication'),
            });
        }
    });

    it('an unknown code or a bridge that throws: the generic message, never a crash', async () => {
        const { bridge } = makeBridge(status());
        bridge.firebaseBackupConnect.mockImplementationOnce(() =>
            answer(false, 'something-new', status())
        );
        await mount(bridge);
        await click('sign-in');
        expect(find('error')?.textContent).toContain(`${KEY}ERROR_UNKNOWN`);
        bridge.firebaseBackupConnect.mockImplementationOnce(() =>
            Promise.reject(new Error('ipc closed'))
        );
        await click('sign-in');
        expect(find('error')?.textContent).toContain(`${KEY}ERROR_UNKNOWN`);
        expect(find('sign-in')).not.toBeNull();
    });

    it('signed in: the state in words, the account, the last send, and no field', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        expect(find('state')?.textContent).toContain(`${KEY}STATE_READY`);
        expect(find('email')?.textContent).toContain(`${KEY}SIGNED_IN_AS`);
        expect(find('last-success')?.textContent).toContain(
            `${KEY}LAST_SUCCESS`
        );
        expect(find('password')).toBeNull();
        expect(find('send-now')).not.toBeNull();
        expect(find('restore')).not.toBeNull();
        expect(find('sign-out')).not.toBeNull();
    });

    const looks: Array<[Partial<FirebaseBackupStatus>, string]> = [
        [{ state: 'sending' }, 'STATE_SENDING'],
        [{ state: 'restoring' }, 'STATE_RESTORING'],
        [{ lastError: 'offline' }, 'STATE_OFFLINE'],
        [{ lastError: 'timeout' }, 'STATE_OFFLINE'],
    ];

    it.each(looks)('state %p reads %s', async (over, key) => {
        const { bridge } = makeBridge({ ...SIGNED_IN, ...over });
        await mount(bridge);
        expect(find('state')?.textContent).toContain(`${KEY}${key}`);
    });

    it('a sign-in to do again: « à reconnecter », the fields filled but the password, and « Se déconnecter »', async () => {
        const { bridge } = makeBridge(
            status({
                state: 'needs-sign-in',
                apiKey: 'web-key',
                databaseUrl: 'https://aurora.firebasedatabase.app',
                email: 'hugo@example.test',
            })
        );
        await mount(bridge);
        expect(find('state')?.textContent).toContain(
            `${KEY}STATE_NEEDS_SIGN_IN`
        );
        expect((find('api-key') as HTMLInputElement).value).toBe('web-key');
        expect((find('email-field') as HTMLInputElement).value).toBe(
            'hugo@example.test'
        );
        expect((find('password') as HTMLInputElement).value).toBe('');
        expect(find('sign-out')).not.toBeNull();
        expect(find('send-now')).toBeNull();
    });

    it('« Envoyer maintenant »: one send, and its result', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        await click('send-now');
        expect(bridge.firebaseBackupSendNow).toHaveBeenCalledTimes(1);
        expect(find('done')?.textContent).toContain(`${KEY}SENT`);
        bridge.firebaseBackupSendNow.mockImplementationOnce(() =>
            answer(false, 'offline', { ...SIGNED_IN, lastError: 'offline' })
        );
        await click('send-now');
        expect(find('error')?.textContent).toContain(`${KEY}ERROR_OFFLINE`);
        expect(find('state')?.textContent).toContain(`${KEY}STATE_OFFLINE`);
    });

    // 3R-FIREBASE-ENVOI-BLOQUE (Hugo, 3 Dec 2026 at 15:08): a send longer than
    // the wait reads « en cours », never « La sauvegarde démarre encore ».
    it('« Envoyer maintenant » while a send goes on: its own words, in French and English', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        bridge.firebaseBackupSendNow.mockImplementationOnce(() =>
            answer(false, 'sending', { ...SIGNED_IN, state: 'sending' })
        );
        await mount(bridge);
        await click('send-now');
        expect(find('error')?.textContent).toContain(`${KEY}ERROR_SENDING`);
        expect(find('error')?.textContent).not.toContain(
            `${KEY}ERROR_NOT_READY`
        );
        const i18n =
            [
                resolve(process.cwd(), 'apps/web/src/assets/i18n'),
                resolve(process.cwd(), 'src/assets/i18n'),
            ].find((dir) => existsSync(join(dir, 'fr.json'))) ?? '';
        for (const lang of ['fr', 'en']) {
            const texts = JSON.parse(
                readFileSync(join(i18n, `${lang}.json`), 'utf8')
            );
            expect({
                lang,
                text: texts.SETTINGS.FIREBASE_BACKUP.ERROR_SENDING,
            }).toEqual({ lang, text: expect.stringMatching(/\S/) });
        }
    });

    it('« Restaurer »: nothing before the confirmation, which says nothing newer is overwritten', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        await click('restore');
        expect(bridge.firebaseBackupRestore).not.toHaveBeenCalled();
        expect(find('restore-confirm')?.textContent).toContain(
            `${KEY}RESTORE_CONFIRM`
        );
        await click('restore-no');
        expect(find('restore-confirm')).toBeNull();
        expect(bridge.firebaseBackupRestore).not.toHaveBeenCalled();
        await click('restore');
        await click('restore-yes');
        expect(bridge.firebaseBackupRestore).toHaveBeenCalledTimes(1);
        expect(find('restore-confirm')).toBeNull();
        expect(find('done')?.textContent).toContain(`${KEY}RESTORED`);
    });

    it('« Se déconnecter »: the fields come back, filled with the e-mail', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        await click('sign-out');
        expect(bridge.firebaseBackupDisconnect).toHaveBeenCalledTimes(1);
        expect(find('send-now')).toBeNull();
        expect((find('email-field') as HTMLInputElement).value).toBe(
            'hugo@example.test'
        );
        expect(find('done')?.textContent).toContain(`${KEY}SIGNED_OUT`);
    });

    it('a click while a command runs is not sent twice', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        let finish: (() => void) | null = null;
        bridge.firebaseBackupSendNow.mockImplementationOnce(
            () =>
                new Promise<FirebaseBackupAnswer>((resolve) => {
                    finish = () =>
                        resolve({ ok: true, error: null, status: SIGNED_IN });
                })
        );
        await mount(bridge);
        void fixture.componentInstance.sendNow();
        void fixture.componentInstance.sendNow();
        expect(bridge.firebaseBackupSendNow).toHaveBeenCalledTimes(1);
        (finish as (() => void) | null)?.();
        await settle();
    });

    it('the status pushed by the main process updates the card; the listener goes with the card', async () => {
        const { bridge, push, unsubscribe } = makeBridge(SIGNED_IN);
        await mount(bridge);
        expect(bridge.onFirebaseBackupStatus).toHaveBeenCalledTimes(1);
        push({ ...SIGNED_IN, state: 'sending' });
        await settle();
        expect(find('state')?.textContent).toContain(`${KEY}STATE_SENDING`);
        fixture.destroy();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });
});
