import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { fileURLToPath } from 'node:url';
import type {
    connectPhoneFirebase,
    forgetPhoneFirebase,
    PhoneFirebaseAnswer,
    PhoneFirebaseConnection,
    rereadPhoneFirebase,
} from '../phone-firebase/phone-firebase';

/**
 * Settings → Backup in the phone app (the mobile app, 4.2): Hugo connects to
 * his Firebase backup without the PC. The card and what holds its state
 * (`phone-firebase.service.ts`); the reading itself is faked here, and has
 * its own file (`phone-firebase.spec.ts`).
 */

const connect = jest.fn<
    Promise<PhoneFirebaseAnswer>,
    Parameters<typeof connectPhoneFirebase>
>();
const reread = jest.fn<
    Promise<PhoneFirebaseAnswer>,
    Parameters<typeof rereadPhoneFirebase>
>();
const forget = jest.fn<void, Parameters<typeof forgetPhoneFirebase>>();
jest.unstable_mockModule(
    fileURLToPath(
        new URL('../phone-firebase/phone-firebase.ts', import.meta.url)
    ),
    () => ({
        connectPhoneFirebase: connect,
        rereadPhoneFirebase: reread,
        forgetPhoneFirebase: forget,
    })
);
const { SettingsFirebasePhoneComponent } =
    await import('./settings-firebase-phone.component');

const KEY = 'AIzaSyFakeFakeFakeFakeFakeFakeFakeFake0';
const ADDRESS = 'https://fake-default-rtdb.europe-west1.firebasedatabase.app';
const EMAIL = 'hugo@example.test';
const PASSWORD = 'secret-phrase';
const BLOCK = `const firebaseConfig = { apiKey: "${KEY}", authDomain: "fake.firebaseapp.com", databaseURL: "${ADDRESS}", projectId: "fake" };`;

const CONNECTION = {
    name: 'connection',
} as unknown as PhoneFirebaseConnection;
const answer = (outcome: 'taken' | 'same' | 'partly'): PhoneFirebaseAnswer => ({
    ok: true,
    outcome,
    connection: CONNECTION,
});
const refusal = (error: string): PhoneFirebaseAnswer => ({ ok: false, error });

describe('SettingsFirebasePhoneComponent', () => {
    let fixture: ComponentFixture<
        InstanceType<typeof SettingsFirebasePhoneComponent>
    >;

    beforeEach(() => {
        localStorage.clear();
        connect.mockReset().mockResolvedValue(answer('taken'));
        reread.mockReset().mockResolvedValue(answer('same'));
        forget.mockReset();
        openApp();
    });

    /** The app as it starts: nothing held but what the phone kept. */
    function openApp(): void {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            imports: [
                SettingsFirebasePhoneComponent,
                TranslateModule.forRoot(),
                MatIconTestingModule,
                NoopAnimationsModule,
            ],
        });
        openSettings();
    }

    function openSettings(): void {
        fixture = TestBed.createComponent(SettingsFirebasePhoneComponent);
        fixture.detectChanges();
    }

    const find = <T extends HTMLElement>(test: string): T | null =>
        (fixture.nativeElement as HTMLElement).querySelector<T>(
            `[data-test="${test}"]`
        );
    const textOf = (test: string): string | undefined =>
        find(test)?.textContent?.trim();
    const valueOf = (test: string): string | undefined =>
        find<HTMLInputElement>(test)?.value;

    async function settle(): Promise<void> {
        for (let round = 0; round < 3; round++) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            fixture.detectChanges();
        }
    }

    function type(test: string, value: string): void {
        const input = find<HTMLInputElement>(test) as HTMLInputElement;
        input.value = value;
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
    }

    async function press(test: string): Promise<void> {
        (find(test) as HTMLButtonElement).click();
        await settle();
    }

    async function signIn(): Promise<void> {
        type('api-key', BLOCK);
        type('email-field', ` ${EMAIL} `);
        type('password', PASSWORD);
        await press('sign-in');
    }

    it('fills the key and the address from the whole block of the console', () => {
        type('api-key', BLOCK);
        expect(valueOf('api-key')).toBe(KEY);
        expect(valueOf('database-url')).toBe(ADDRESS);
        // The same block again, and the same with its fields in quotes.
        type('api-key', BLOCK);
        expect(valueOf('api-key')).toBe(KEY);
        type('api-key', '{"apiKey": "other", "projectId": "fake"}');
        expect(valueOf('api-key')).toBe('other');
        expect(valueOf('database-url')).toBe(ADDRESS);
        // A plain key stays as typed.
        type('api-key', KEY);
        expect(valueOf('api-key')).toBe(KEY);
    });

    it('reads the backup, and keeps all but the password', async () => {
        await signIn();
        expect(connect).toHaveBeenCalledTimes(1);
        expect(connect.mock.calls[0][1]).toEqual({
            apiKey: KEY,
            databaseUrl: ADDRESS,
            email: EMAIL,
            password: PASSWORD,
        });
        expect(textOf('state')).toBe('SETTINGS.PHONE_FIREBASE.CONNECTED');
        expect(textOf('email')).toBe(EMAIL);
        expect(textOf('done')).toContain('SETTINGS.PHONE_FIREBASE.TAKEN');
        expect(find('last-read')).not.toBeNull();
        expect(find('sign-in')).toBeNull();
        expect(fixture.componentInstance.password()).toBe('');
        expect(JSON.stringify({ ...localStorage })).not.toContain(PASSWORD);

        // The next start of an app older than the page, with no vault to ask:
        // the password alone is to be typed again.
        openApp();
        expect(textOf('state')).toBe('SETTINGS.FIREBASE_BACKUP.STATE_OFF');
        expect(valueOf('api-key')).toBe(KEY);
        expect(valueOf('database-url')).toBe(ADDRESS);
        expect(valueOf('email-field')).toBe(EMAIL);
        expect(valueOf('password')).toBe('');
    });

    it('sends nothing while a field is empty', async () => {
        type('api-key', BLOCK);
        type('email-field', EMAIL);
        type('password', '   ');
        await press('sign-in');
        expect(connect).not.toHaveBeenCalled();
        expect(textOf('error')).toBe(
            'SETTINGS.FIREBASE_BACKUP.ERROR_MISSING_FIELDS'
        );
    });

    it.each([
        ['wrong-credentials', 'FIREBASE_BACKUP.ERROR_WRONG_CREDENTIALS'],
        ['unreadable', 'FIREBASE_BACKUP.ERROR_UNREADABLE'],
        // The PC card's words for these speak of the PC.
        ['offline', 'PHONE_FIREBASE.ERROR_OFFLINE'],
        ['timeout', 'PHONE_FIREBASE.ERROR_TIMEOUT'],
        ['no-backup', 'PHONE_FIREBASE.ERROR_NO_BACKUP'],
        ['never-heard-of', 'FIREBASE_BACKUP.ERROR_UNKNOWN'],
    ])('says why it failed: %s', async (code, words) => {
        connect.mockResolvedValue(refusal(code));
        await signIn();
        expect(textOf('error')).toBe(`SETTINGS.${words}`);
        expect(find('done')).toBeNull();
        // Nothing to type again.
        expect(valueOf('api-key')).toBe(KEY);
        expect(valueOf('password')).toBe(PASSWORD);
    });

    it('says so when the reading breaks, and can start again', async () => {
        connect.mockRejectedValueOnce(new Error(`about ${PASSWORD}`));
        await signIn();
        expect(textOf('error')).toBe('SETTINGS.FIREBASE_BACKUP.ERROR_UNKNOWN');
        await press('sign-in');
        expect(find('error')).toBeNull();
        expect(textOf('state')).toBe('SETTINGS.PHONE_FIREBASE.CONNECTED');
    });

    it('goes on when Settings are left, and reads once at a time', async () => {
        let end: (answered: PhoneFirebaseAnswer) => void = () => undefined;
        connect.mockReturnValue(
            new Promise((resolve) => {
                end = resolve;
            })
        );
        await signIn();
        expect(textOf('state')).toBe('SETTINGS.PHONE_FIREBASE.READING');
        expect(find<HTMLButtonElement>('sign-in')?.disabled).toBe(true);
        await fixture.componentInstance.connect();
        expect(connect).toHaveBeenCalledTimes(1);

        fixture.destroy();
        end(answer('partly'));
        openSettings();
        await settle();
        expect(textOf('state')).toBe('SETTINGS.PHONE_FIREBASE.CONNECTED');
        expect(textOf('done')).toContain('SETTINGS.PHONE_FIREBASE.PARTLY');
    });

    it('reads again without asking for anything', async () => {
        await signIn();
        await press('read-again');
        expect(reread).toHaveBeenCalledTimes(1);
        expect(reread.mock.calls[0][1]).toMatchObject({
            apiKey: KEY,
            databaseUrl: ADDRESS,
        });
        expect(reread.mock.calls[0][2]).toBe(CONNECTION);
        expect(textOf('done')).toContain('SETTINGS.PHONE_FIREBASE.SAME');
    });

    it('asks for the password again once it changed on a PC', async () => {
        await signIn();
        reread.mockResolvedValue(refusal('unreadable'));
        await press('read-again');
        expect(textOf('state')).toBe('SETTINGS.FIREBASE_BACKUP.STATE_OFF');
        expect(textOf('error')).toBe(
            'SETTINGS.FIREBASE_BACKUP.ERROR_NEEDS_BACKUP_KEY'
        );
        expect(valueOf('email-field')).toBe(EMAIL);
        expect(valueOf('password')).toBe('');
    });

    it('stays connected when the network fails', async () => {
        await signIn();
        reread.mockResolvedValue(refusal('offline'));
        await press('read-again');
        expect(textOf('state')).toBe('SETTINGS.PHONE_FIREBASE.CONNECTED');
        expect(textOf('error')).toBe('SETTINGS.PHONE_FIREBASE.ERROR_OFFLINE');
        await press('read-again');
        expect(reread).toHaveBeenCalledTimes(2);
    });

    it('forgets the account at « Se déconnecter »', async () => {
        await signIn();
        await press('sign-out');
        expect(forget).toHaveBeenCalledWith(CONNECTION);
        expect(textOf('state')).toBe('SETTINGS.FIREBASE_BACKUP.STATE_OFF');
        for (const field of ['api-key', 'database-url', 'email-field'])
            expect(valueOf(field)).toBe('');
        expect(find('last-read')).toBeNull();
        expect(localStorage.length).toBe(0);
    });

    describe("with the phone's vault (4.3)", () => {
        const app = globalThis as { AuroraPhone?: unknown };
        const HELD: PhoneFirebaseConnection = {
            session: {
                uid: 'uid-1',
                email: EMAIL,
                idToken: 'id-token',
                refreshToken: 'refresh-token',
                expiresAt: 1,
            },
            key: 'key-of-the-backup',
        };
        /** What it holds; `null`: nothing, or nothing that opens any more. */
        let vault: string | null;
        /** False: this phone's key does not work. */
        let closes: boolean;
        let answersAfter: number;

        /** Vault.java, as the page hears it. */
        const phone = {
            tell: (order: string, secret: string | null) => {
                if (order === 'keepVault') vault = closes ? secret : null;
                const detail =
                    order === 'keepVault'
                        ? { order: 'vaultKept', args: [vault !== null] }
                        : { order: 'vault', args: [vault] };
                setTimeout(() => {
                    // The app says other things meanwhile, at any time.
                    for (const said of [{ order: 'calm', args: [] }, detail])
                        window.dispatchEvent(
                            new CustomEvent('aurora:app', { detail: said })
                        );
                }, answersAfter);
            },
        };

        beforeEach(async () => {
            vault = null;
            closes = true;
            answersAfter = 0;
            app.AuroraPhone = phone;
            connect.mockResolvedValue({
                ok: true,
                outcome: 'taken',
                connection: HELD,
            });
            await signIn();
            await settle();
        });

        afterEach(() => {
            delete app.AuroraPhone;
        });

        const kept = (): string => JSON.stringify({ ...localStorage });

        it('stays connected from one start to the next, with nothing to type', async () => {
            for (const secret of [PASSWORD, 'refresh-token', HELD.key])
                expect(kept()).not.toContain(secret);
            expect(vault).not.toContain(PASSWORD);

            openApp();
            expect(textOf('state')).toBe('SETTINGS.PHONE_FIREBASE.CONNECTED');
            expect(textOf('email')).toBe(EMAIL);
            expect(find('password')).toBeNull();
            await press('read-again');
            expect(reread.mock.calls[0][1]).toMatchObject({
                apiKey: KEY,
                databaseUrl: ADDRESS,
            });
            expect(reread.mock.calls[0][2]).toEqual(HELD);
            expect(textOf('done')).toContain('SETTINGS.PHONE_FIREBASE.SAME');
        });

        it.each([
            ['its key is lost', null],
            [
                'what it gives is not a connection',
                '{"key":"k","session":{"expiresAt":1}}',
            ],
        ])('says to connect again when %s', async (_, held) => {
            vault = held;
            openApp();
            await settle();
            expect(textOf('state')).toBe('SETTINGS.FIREBASE_BACKUP.STATE_OFF');
            expect(textOf('error')).toBe(
                'SETTINGS.PHONE_FIREBASE.ERROR_VAULT_LOST'
            );
            // Only the password is missing.
            expect(valueOf('api-key')).toBe(KEY);
            expect(valueOf('database-url')).toBe(ADDRESS);
            expect(valueOf('email-field')).toBe(EMAIL);
            type('password', PASSWORD);
            await press('sign-in');
            await settle();
            expect(find('error')).toBeNull();
            openApp();
            expect(textOf('state')).toBe('SETTINGS.PHONE_FIREBASE.CONNECTED');
        });

        it('asks the app again when it did not answer at the start', async () => {
            delete app.AuroraPhone;
            openApp();
            await settle();
            expect(textOf('state')).toBe('SETTINGS.PHONE_FIREBASE.CONNECTED');
            app.AuroraPhone = phone;
            await press('read-again');
            await settle();
            expect(reread.mock.calls[0][2]).toEqual(HELD);
        });

        it('empties it at « Se déconnecter », even right after a start', async () => {
            openApp();
            await press('sign-out');
            await settle();
            expect(vault).toBeNull();
            expect(forget).toHaveBeenCalledWith(HELD);
            expect(localStorage.length).toBe(0);
        });

        it('stays signed out when the vault answers after « Se déconnecter »', async () => {
            answersAfter = 100;
            await press('read-again');
            await press('sign-out');
            await new Promise((resolve) => setTimeout(resolve, 150));
            expect(localStorage.length).toBe(0);
        });

        it('asks for the password at each start on a phone whose vault does not close', async () => {
            closes = false;
            await press('read-again');
            await settle();
            openApp();
            expect(textOf('state')).toBe('SETTINGS.FIREBASE_BACKUP.STATE_OFF');
            expect(find('error')).toBeNull();
        });

        it('empties it once the password changed on a PC', async () => {
            reread.mockResolvedValue(refusal('signed-out'));
            await press('read-again');
            await settle();
            expect(vault).toBeNull();
            openApp();
            expect(textOf('state')).toBe('SETTINGS.FIREBASE_BACKUP.STATE_OFF');
            expect(find('error')).toBeNull();
        });
    });
});
