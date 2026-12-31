import {
    makeEnvironmentProviders,
    type EnvironmentProviders,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import {
    listenToXtreamUserDataEdits,
    LIVE_ELSEWHERE,
    LIVE_PC_FILM_EVENT,
    PcPlayingFilmService,
    PlaylistsService,
    writeXtreamUserDataMap,
    XTREAM_USER_DATA_KEYS,
    type XtreamUserDataEdit,
} from '@iptvnator/services';
import type { LiveHeard } from '@iptvnator/shared/firebase-backup';
import type { PhoneLiveDeps } from '@iptvnator/shared/firebase-backup/phone';
import {
    AURORA_HOME_HIDDEN_EVENT,
    AURORA_OWN_LISTS_EVENT,
    AURORA_TITLE_LISTS_EVENT,
} from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { fileURLToPath } from 'node:url';
import { of } from 'rxjs';
import type {
    connectPhoneFirebase,
    forgetPhoneFirebase,
    PhoneFirebaseAnswer,
    PhoneFirebaseConnection,
    quietMoment,
    rereadPhoneFirebase,
} from '../phone-firebase/phone-firebase';
import type { PhoneListeningHost } from '../phone-firebase/phone-listening';
import type { PhoneSenderHost } from '../phone-firebase/phone-outgoing';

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
const quiet = jest.fn<Promise<void>, Parameters<typeof quietMoment>>();
jest.unstable_mockModule(
    fileURLToPath(
        new URL('../phone-firebase/phone-firebase.ts', import.meta.url)
    ),
    () => ({
        connectPhoneFirebase: connect,
        rereadPhoneFirebase: reread,
        forgetPhoneFirebase: forget,
        quietMoment: quiet,
    })
);
/** What sends to Firebase (5.1): tested against the PC's own code
 *  (electron-backend, `phone-backup-read.spec.ts`). */
class FakeSender {
    readonly changed = jest.fn();
    readonly flush = jest.fn(async () => undefined);
    readonly retry = jest.fn();
    readonly stop = jest.fn();
    constructor(
        readonly owner: string,
        _injector: unknown,
        readonly address: object,
        readonly host: PhoneSenderHost
    ) {
        senders.push(this);
    }
}
const senders: FakeSender[] = [];
jest.unstable_mockModule(
    fileURLToPath(
        new URL('../phone-firebase/phone-outgoing.ts', import.meta.url)
    ),
    () => ({ PhoneSender: FakeSender, phoneDeviceId: () => 'this phone' })
);
/** What his devices say as they play (5.1): tested as `FakeSender` is. */
class FakeLive {
    readonly changed = jest.fn();
    readonly flush = jest.fn(async () => undefined);
    readonly stop = jest.fn();
    readonly read = jest.fn(async (): Promise<readonly LiveHeard[]> => []);
    readonly takeFilm = jest.fn();
    constructor(readonly deps: PhoneLiveDeps) {
        lives.push(this);
    }
}
const lives: FakeLive[] = [];
jest.unstable_mockModule('@iptvnator/shared/firebase-backup/phone', () => ({
    PhoneLive: FakeLive,
    phoneHashedSegment: jest.fn(),
}));
/** What hears his PCs (5.1): when it takes, `phone-firebase.spec.ts`. */
class FakeListening {
    hasNews = false;
    readonly start = jest.fn();
    readonly pause = jest.fn();
    readonly stop = jest.fn();
    readonly readingEnded = jest.fn();
    readonly reading = jest.fn((client: unknown, _kept?: boolean) => ({
        client: { heardBy: client },
        taken: jest.fn(),
    }));
    constructor(
        readonly owner: string,
        readonly address: object,
        readonly host: PhoneListeningHost
    ) {
        ears.push(this);
    }
}
const ears: FakeListening[] = [];
jest.unstable_mockModule(
    fileURLToPath(
        new URL('../phone-firebase/phone-listening.ts', import.meta.url)
    ),
    () => ({ PhoneListening: FakeListening })
);
// jsdom has none, and the clients `FakeLive` is given take it at once.
Object.assign(globalThis, { fetch: jest.fn() });
const { SettingsFirebasePhoneComponent } =
    await import('./settings-firebase-phone.component');
const { PhoneFirebaseService } =
    await import('../phone-firebase/phone-firebase.service');
const { providePhoneHeardTitles } =
    await import('../phone-firebase/phone-heard-start');
const { waitingGestures } = await import('../phone-firebase/phone-gestures');
const { accountMark, keepHeardPlaces } =
    await import('../phone-firebase/phone-heard-places');
// Loaded by the start of the app, or the first question: quick, below.
await import('../phone-firebase/phone-playing.service');
const { PlayingStreamsService } =
    await import('@iptvnator/ui/playback/playing-streams');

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
        quiet.mockReset().mockResolvedValue(undefined);
        openApp();
    });

    /** The app as it starts: nothing held but what the phone kept. */
    function openApp(providers: EnvironmentProviders[] = []): void {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            imports: [
                SettingsFirebasePhoneComponent,
                TranslateModule.forRoot(),
                MatIconTestingModule,
                NoopAnimationsModule,
            ],
            providers,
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
            key: btoa('k'.repeat(32)),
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

        // 4.65: what a PC changed since is here, with nothing to press.
        describe('and at each opening', () => {
            const MINUTE = 60_000;
            const service = () => TestBed.inject(PhoneFirebaseService);
            const readAt = () => service().project().readAt;
            let now: number;
            /** « Lecture… », as the backup is taken. */
            let shown: boolean;

            beforeEach(() => {
                now = Date.now() + MINUTE;
                jest.spyOn(Date, 'now').mockImplementation(() => now);
                shown = false;
                // It comes, then is taken only if it still may.
                reread.mockImplementation(async (...asked) => {
                    const mayTake = asked[3];
                    if (mayTake && !(await mayTake()))
                        return refusal('not-taken');
                    shown = service().reading();
                    return { ok: true, outcome: 'taken', connection: HELD };
                });
                openApp();
            });

            afterEach(() => {
                jest.restoreAllMocks();
            });

            async function opened(): Promise<void> {
                await service().rereadQuietly();
                await settle();
            }

            it('takes it once he is quiet, a minute apart, and says nothing', async () => {
                const before = readAt();
                let calm: () => void = () => undefined;
                quiet.mockReturnValueOnce(
                    new Promise((resolve) => {
                        calm = resolve;
                    })
                );
                const opening = opened();
                await settle();
                expect(reread.mock.calls[0][2]).toEqual(HELD);
                // Under his finger, nothing moves, and « Relire » stays his.
                expect(textOf('state')).toBe(
                    'SETTINGS.PHONE_FIREBASE.CONNECTED'
                );
                expect(readAt()).toBe(before);
                // Seen again meanwhile: it is asked for already.
                await opened();
                expect(reread).toHaveBeenCalledTimes(1);

                calm();
                await opening;
                expect(shown).toBe(true);
                expect(service().reading()).toBe(false);
                expect(readAt()).toBe(now);
                for (const word of ['done', 'error'])
                    expect(find(word)).toBeNull();

                now += MINUTE - 1;
                await opened();
                expect(reread).toHaveBeenCalledTimes(1);
                now += 1;
                await opened();
                expect(reread).toHaveBeenCalledTimes(2);
            });

            it('reads anew what waited for a whole film', async () => {
                quiet.mockImplementationOnce(async () => {
                    now += 120 * MINUTE;
                });
                await opened();
                expect(reread).toHaveBeenCalledTimes(2);
                expect(quiet).toHaveBeenCalledTimes(2);
                expect(readAt()).toBe(now);
            });

            it('takes nothing once the app is left, and reads at its return', async () => {
                const before = readAt();
                const hidden = jest.spyOn(document, 'hidden', 'get');
                quiet.mockImplementationOnce(async () => {
                    hidden.mockReturnValue(true);
                });
                await opened();
                expect(readAt()).toBe(before);
                hidden.mockReturnValue(false);
                await opened();
                expect(readAt()).toBe(now);
            });

            it('gives way to « Relire » and « Se déconnecter »', async () => {
                quiet.mockImplementationOnce(() => press('read-again'));
                await opened();
                expect(reread).toHaveBeenCalledTimes(2);
                expect(textOf('done')).toContain(
                    'SETTINGS.PHONE_FIREBASE.TAKEN'
                );

                now += MINUTE;
                quiet.mockImplementationOnce(() => press('sign-out'));
                await opened();
                expect(reread).toHaveBeenCalledTimes(3);
                expect(vault).toBeNull();
                expect(localStorage.length).toBe(0);
                await opened();
                expect(reread).toHaveBeenCalledTimes(3);
            });

            it('says only what asks for the password again', async () => {
                reread.mockResolvedValueOnce(refusal('offline'));
                await opened();
                reread.mockRejectedValueOnce(new Error('no code'));
                await opened();
                expect(find('error')).toBeNull();
                expect(textOf('state')).toBe(
                    'SETTINGS.PHONE_FIREBASE.CONNECTED'
                );
                // Said at his press; no longer true once an opening read it.
                reread.mockResolvedValueOnce(refusal('offline'));
                await press('read-again');
                expect(find('error')).not.toBeNull();
                await opened();
                expect(readAt()).toBe(now);
                expect(find('error')).toBeNull();

                now += MINUTE;
                reread.mockResolvedValueOnce(refusal('unreadable'));
                await opened();
                expect(textOf('state')).toBe(
                    'SETTINGS.FIREBASE_BACKUP.STATE_OFF'
                );
                expect(textOf('error')).toBe(
                    'SETTINGS.FIREBASE_BACKUP.ERROR_NEEDS_BACKUP_KEY'
                );
                expect(vault).toBeNull();
            });

            it('starts with the app, then at each of its returns', async () => {
                const timers = jest.spyOn(globalThis, 'setTimeout');
                openApp([providePhoneHeardTitles()]);
                const start = timers.mock.calls.findIndex(
                    ([, ms]) => ms === 5_000
                );
                // Not waited for: run at once, below.
                clearTimeout(timers.mock.results[start].value);
                const looked = jest.spyOn(service(), 'rereadQuietly');
                const sent = jest.spyOn(service(), 'send');
                const lists = jest
                    .spyOn(service(), 'followLists')
                    .mockImplementation(() => undefined);
                ears.length = 0;
                lives.length = 0;
                await settle();
                expect(looked).not.toHaveBeenCalled();
                (timers.mock.calls[start][0] as () => void)();
                await settle();
                await settle();
                expect(reread).toHaveBeenCalledTimes(1);
                // From then on, his PCs know what plays here.
                expect(lives).toHaveLength(1);
                expect(lives[0].changed).toHaveBeenCalled();
                // What he did here first: the backup read then has it (5.1).
                expect(sent.mock.invocationCallOrder[0]).toBeLessThan(
                    looked.mock.invocationCallOrder[0]
                );
                sent.mockClear();
                // Then it hears his PCs, and reads what it heard.
                const [ear] = ears;
                expect(ear.start).toHaveBeenCalled();
                expect(ear.pause).not.toHaveBeenCalled();
                ear.start.mockClear();

                now += MINUTE;
                const hidden = jest.spyOn(document, 'hidden', 'get');
                for (const left of [true, false]) {
                    hidden.mockReturnValue(left);
                    document.dispatchEvent(new Event('visibilitychange'));
                    await settle();
                    await settle();
                    // Behind too: his PC has it before Android stops the app.
                    expect(sent).toHaveBeenCalled();
                    expect(ear.pause).toHaveBeenCalledTimes(1);
                    expect(ear.start.mock.calls.length > 0).toBe(!left);
                }
                expect(looked).toHaveBeenCalledTimes(2);
                expect(reread).toHaveBeenCalledTimes(2);
                ear.start.mockClear();
                window.dispatchEvent(new Event('online'));
                await settle();
                expect(ear.start.mock.calls).toEqual([[true]]);
                expect(ears).toHaveLength(1);
                // Not once more at each return: a change would be told twice.
                expect(lists).toHaveBeenCalledTimes(1);
            });
        });

        // 5.1: a favourite, a title watched, a place in a film.
        describe('and what he does on this phone', () => {
            const service = () => TestBed.inject(PhoneFirebaseService);
            const added = (id: number): XtreamUserDataEdit => ({
                key: XTREAM_USER_DATA_KEYS.favorites,
                before: { 'phone-1': [] },
                after: { 'phone-1': [`movie:${id}`] },
            });

            beforeEach(() => {
                senders.length = 0;
                lives.length = 0;
            });

            afterEach(() => {
                listenToXtreamUserDataEdits(null);
                jest.restoreAllMocks();
            });

            it('leaves as he does it, at once behind, and once the internet is back', async () => {
                // Nothing waits: not even its code is loaded.
                await service().send();
                expect(senders).toHaveLength(0);

                await service().gesture(added(1), 5);
                expect(senders).toHaveLength(1);
                const [sender] = senders;
                expect(sender.address).toMatchObject({
                    apiKey: KEY,
                    databaseUrl: ADDRESS,
                });
                expect(sender.host.connection()).toEqual(HELD);
                expect(sender.flush).toHaveBeenCalledTimes(1);
                // The same list again: nothing he did.
                const { after } = added(1);
                await service().gesture({ ...added(1), before: after }, 6);
                expect(sender.flush).toHaveBeenCalledTimes(1);
                // Taken off just after: his PC does not wait 30 s for it.
                const off = { before: after, after: { 'phone-1': [] } };
                await service().gesture({ ...added(1), ...off }, 7);
                expect(sender.flush).toHaveBeenCalledTimes(2);
                expect(sender.changed).not.toHaveBeenCalled();

                /** Of a film that plays: said again every few seconds. */
                const place = (updatedAt: string): XtreamUserDataEdit => ({
                    key: XTREAM_USER_DATA_KEYS.playbackPositions,
                    before: {},
                    after: {
                        'phone-1': [
                            {
                                contentXtreamId: 9,
                                contentType: 'vod',
                                updatedAt,
                            },
                        ],
                    },
                });
                await service().gesture(place('2026-12-30T14:00:00Z'), 8);
                expect(sender.changed).toHaveBeenCalledTimes(1);
                expect(sender.flush).toHaveBeenCalledTimes(2);

                const hidden = jest
                    .spyOn(document, 'hidden', 'get')
                    .mockReturnValue(true);
                await service().gesture(place('2026-12-30T14:00:15Z'), 9);
                hidden.mockReturnValue(false);
                expect(sender.changed).toHaveBeenCalledTimes(1);
                expect(sender.flush).toHaveBeenCalledTimes(3);
                await service().send();
                expect(sender.flush).toHaveBeenCalledTimes(4);
                await service().retrySend();
                expect(sender.retry).toHaveBeenCalledTimes(1);
                expect(senders).toHaveLength(1);
            });

            it('is noted from the start of the app, by its lists alone', async () => {
                openApp([providePhoneHeardTitles()]);
                writeXtreamUserDataMap(localStorage, added(1).key, {
                    'phone-1': ['movie:1'],
                });
                await settle();
                await settle();
                expect(senders).toHaveLength(1);
                window.dispatchEvent(new Event('online'));
                await settle();
                expect(senders[0].retry).toHaveBeenCalledTimes(1);

                // 5.2: he leaves in the middle of a film. The same word pauses
                // it and its place is written just after: the page stays awake
                // until that place has left, and his PCs know what he let go.
                await TestBed.inject(LIVE_ELSEWHERE)?.();
                let told: () => void = () => undefined;
                lives[0].flush.mockReturnValueOnce(
                    new Promise<undefined>((resolve) => {
                        told = () => resolve(undefined);
                    })
                );
                const timers = jest.spyOn(globalThis, 'setTimeout');
                const work: Promise<unknown>[] = [];
                /** The wait it began, by its call; -1: none. */
                const leave = async (): Promise<number> => {
                    const waitUntil = (one: Promise<unknown>) =>
                        // As `phone.js`: an app of a test before answers no more.
                        work.push(one.catch(() => undefined));
                    window.dispatchEvent(
                        new CustomEvent('aurora:leave', {
                            detail: { playing: [], waitUntil },
                        })
                    );
                    await settle();
                    return timers.mock.calls
                        .map(([, ms]) => ms)
                        .lastIndexOf(500);
                };
                const { flush } = senders[0];
                // The favourite above left as it was put.
                expect(flush).toHaveBeenCalledTimes(1);
                flush.mockClear();
                const wait = await leave();
                // Not waited for: run at once, below.
                clearTimeout(timers.mock.results[wait].value);
                expect(flush).not.toHaveBeenCalled();
                let left: () => void = () => undefined;
                flush.mockReturnValueOnce(
                    new Promise<undefined>((resolve) => {
                        left = () => resolve(undefined);
                    })
                );
                const asleep = jest.fn();
                void work[work.length - 1].then(asleep);
                (timers.mock.calls[wait][0] as () => void)();
                await settle();
                expect(flush).toHaveBeenCalledTimes(1);
                expect(asleep).not.toHaveBeenCalled();
                left();
                await settle();
                expect(asleep).not.toHaveBeenCalled();
                told();
                await settle();
                expect(asleep).toHaveBeenCalled();

                // Signed out, nothing is to leave: it sleeps at once.
                await press('sign-out');
                timers.mockClear();
                expect(await leave()).toBe(-1);
                await work[work.length - 1];
            });

            it('is what he plays too, and « Compte plein » asks what his other devices play', async () => {
                openApp([providePhoneHeardTitles()]);
                const streams = TestBed.inject(PlayingStreamsService);
                const asked = async () => TestBed.inject(LIVE_ELSEWHERE)?.();
                const at = (id: number) => `http://srv.example/movie/u/p/${id}`;
                const letGo = streams.begin(at(1));
                streams.filmNow.set({ title: 'Dune' });
                expect(await asked()).toEqual({
                    pcPlaying: [],
                    pcLost: [],
                    stopped: [],
                    seen: [],
                });
                const [{ deps, changed, read, stop }] = lives;
                expect(deps.connection()).toEqual(HELD);
                expect(deps.deviceId()).toBe('this phone');
                expect(deps.said()).toEqual({
                    pc: false,
                    playing: [at(1)],
                    without: [],
                    stopped: [],
                    losses: [],
                    seen: [],
                    film: { title: 'Dune' },
                });
                await settle();
                changed.mockClear();
                letGo();
                await settle();
                expect(changed).toHaveBeenCalled();
                expect(deps.said()).toMatchObject({
                    playing: [],
                    stopped: [{ url: at(1) }],
                });

                // His PC, then his tablet: what it plays is not « ton PC ».
                const pc: LiveHeard = {
                    device: 'pc-1',
                    pc: true,
                    playing: [at(2)],
                    without: [],
                    stopped: [{ url: at(3), at: 3 }],
                    losses: [{ url: at(4), at: 4 }],
                    seen: [{ username: 'u', at: 5 }],
                    film: null,
                    playsUntil: 6,
                };
                const tablet: LiveHeard = {
                    ...pc,
                    device: 'tablet',
                    pc: false,
                    playing: [at(7)],
                    stopped: [{ url: at(8), at: 8 }],
                    losses: [],
                    seen: [{ username: 'v', at: 9 }],
                };
                read.mockResolvedValueOnce([pc, tablet]);
                expect(await asked()).toEqual({
                    pcPlaying: pc.playing,
                    pcLost: pc.losses,
                    stopped: [...pc.stopped, ...tablet.stopped],
                    seen: [...pc.seen, ...tablet.seen],
                });

                deps.onSession({ ...HELD.session, idToken: 'renewed' });
                await settle();
                expect(vault).toContain('renewed');
                await press('sign-out');
                expect(await asked()).toBeNull();
                expect(stop).toHaveBeenCalled();
                expect(deps.connection()).toBeNull();
                expect(lives).toHaveLength(1);
            });

            it('goes on here with the film his PC plays, its account by its id on this phone (idea 174)', async () => {
                const account = {
                    _id: 'typed-here',
                    serverUrl: 'http://srv.example',
                    username: 'u',
                    password: 'p',
                } as never;
                const mark = accountMark(account) as string;
                const { uid } = HELD.session;
                const ids = { [mark]: ['on-the-pc'] };
                keepHeardPlaces(uid, { askedAt: 0, places: {}, ids });
                openApp([
                    providePhoneHeardTitles(),
                    makeEnvironmentProviders([
                        {
                            provide: PlaylistsService,
                            useValue: { getAllPlaylists: () => of([account]) },
                        },
                    ]),
                ]);
                await TestBed.inject(LIVE_ELSEWHERE)?.();
                const [{ read, takeFilm }] = lives;
                const card = TestBed.inject(PcPlayingFilmService);
                expect([card.available, card.told]).toEqual([true, true]);
                const QUIET = {
                    ...{ playing: [], without: [], stopped: [] },
                    ...{ losses: [], seen: [], film: null },
                };
                const plays = (device: string, title: string, more = 0) => ({
                    ...{ ...QUIET, device, pc: !device.startsWith('tab') },
                    film: { title },
                    playsUntil: Date.now() + 100_000 + more,
                });
                read.mockResolvedValue([
                    plays('pc-1', 'Alien'),
                    plays('pc-2', 'Dune', 1),
                    plays('tablet', 'Heat', 2),
                ]);
                const timers = jest.spyOn(globalThis, 'setTimeout');
                /** Not waited for: run at once. */
                const runs = (wait: (ms: number) => boolean) => {
                    const at = timers.mock.calls
                        .map(([, ms]) => wait(ms ?? 0))
                        .lastIndexOf(true);
                    clearTimeout(timers.mock.results[at].value);
                    (timers.mock.calls[at][0] as () => void)();
                };
                const first = card.refresh();
                // The Home shows first.
                runs((ms) => ms === 1_500);
                expect(await first).toBe(true);
                expect(card.film()).toEqual({ title: 'Dune' });

                // Cut without a word, or its place in the film just came: the
                // Home is told, once.
                const told = jest.fn();
                const stop = card.onChecked(told);
                runs((ms) => ms > 90_000);
                window.dispatchEvent(new Event(LIVE_PC_FILM_EVENT));
                expect(told).not.toHaveBeenCalled();
                runs((ms) => ms === 3_000);
                expect(told).toHaveBeenCalledTimes(1);
                stop();

                const film = (id: string) => ({
                    playlistId: id,
                    position: {
                        contentXtreamId: 42,
                        contentType: 'vod',
                        positionSeconds: 641,
                    },
                    at: 5,
                    url: `/workspace/xtream/${id}/vod/1/42`,
                    state: null,
                });
                takeFilm.mockResolvedValueOnce(film('on-the-pc'));
                expect(await card.take()).toEqual(film('typed-here'));
                expect(takeFilm.mock.calls).toEqual([['pc-2']]);
                // Its card holds its place until the sheet shows.
                expect(card.film()).toEqual({ title: 'Dune' });
                takeFilm.mockResolvedValueOnce(null);
                expect(await card.take()).toBeNull();
                expect(card.film()).toBeNull();
                takeFilm.mockRejectedValueOnce(new Error('no answer'));
                await expect(card.take()).rejects.toThrow('no answer');

                read.mockRejectedValueOnce(new Error('offline'));
                expect(await card.refresh()).toBe(false);
                await press('sign-out');
                expect(await card.refresh()).toBe(true);
                expect(card.film()).toBeNull();
            });

            it('is each of his lists too, by the app’s own word that it changed', async () => {
                service().followLists();
                const changes = [
                    [AURORA_HOME_HIDDEN_EVENT, ['homeHidden']],
                    [AURORA_TITLE_LISTS_EVENT, ['titleLists']],
                    [
                        AURORA_OWN_LISTS_EVENT,
                        [
                            'hiddenTitles',
                            'liveVersions',
                            'waitedSearches',
                            'sheetChoices',
                        ],
                    ],
                ] as const;
                const waiting: string[] = [];
                for (const [event, names] of changes) {
                    window.dispatchEvent(new Event(event));
                    await settle();
                    waiting.push(...names);
                    expect(senders).toHaveLength(1);
                    expect(
                        waitingGestures(senders[0].owner).map(({ kind, id }) =>
                            [kind, id].join(' ')
                        )
                    ).toEqual(waiting.map((name) => `list ${name}`));
                }
                expect(senders[0].flush).toHaveBeenCalledTimes(3);
            });

            it('is this phone’s alone once he signed out', async () => {
                await service().gesture(added(1), 5);
                await press('sign-out');
                expect(senders[0].stop).toHaveBeenCalled();
                expect(senders[0].host.connection()).toBeNull();
                await service().gesture(added(2), 6);
                await settle();
                expect(senders).toHaveLength(1);
                expect(localStorage.length).toBe(0);
            });

            it('waits while his password is asked again, and leaves once it is typed', async () => {
                await service().gesture(added(1), 5);
                senders[0].host.onRefused('unreadable');
                await settle();
                expect(textOf('state')).toBe(
                    'SETTINGS.FIREBASE_BACKUP.STATE_OFF'
                );
                expect(textOf('error')).toBe(
                    'SETTINGS.FIREBASE_BACKUP.ERROR_NEEDS_BACKUP_KEY'
                );
                expect(vault).toBeNull();
                expect(senders[0].stop).toHaveBeenCalled();
                await service().gesture(added(2), 6);
                expect(senders).toHaveLength(1);
                expect(kept()).toContain('movie');

                type('password', PASSWORD);
                await press('sign-in');
                await settle();
                expect(senders).toHaveLength(2);
                expect(senders[1].flush).toHaveBeenCalledTimes(1);
                // The one of before says nothing more.
                senders[0].host.onRefused('signed-out');
                expect(service().connected()).toBe(true);
            });

            it('keeps a session it renewed, and stops no quiet reading', async () => {
                await service().gesture(added(1), 5);
                const project = service().project();
                const [{ host }] = senders;
                host.onSession({ ...HELD.session, idToken: 'renewed' });
                await settle();
                expect(vault).toContain('renewed');
                expect(host.connection()?.session.idToken).toBe('renewed');
                expect(service().project()).toBe(project);
                // Of another account: signed out, then in, meanwhile.
                host.onSession({ ...HELD.session, uid: 'uid-2' });
                expect(host.connection()?.session.uid).toBe('uid-1');
            });
        });

        // 5.1: and what he does on his PCs comes, the app open.
        describe('and what he does on his PCs', () => {
            const service = () => TestBed.inject(PhoneFirebaseService);
            let ear: FakeListening;

            beforeEach(async () => {
                reread.mockImplementation(async (...asked) => {
                    const mayTake = asked[3];
                    return mayTake && !(await mayTake())
                        ? refusal('not-taken')
                        : { ok: true, outcome: 'taken', connection: HELD };
                });
                openApp();
                ears.length = 0;
                await service().listen();
                [ear] = ears;
            });

            afterEach(() => {
                jest.restoreAllMocks();
            });

            /** What the reading before asked Firebase through. */
            const through = (call: number) =>
                reread.mock.calls[call][4]?.('network' as never).client;

            it('comes as he does it, whatever the hour of the last reading', async () => {
                expect(ears).toHaveLength(1);
                expect(ear.start.mock.calls).toEqual([[false]]);
                expect(ear.address).toMatchObject({ databaseUrl: ADDRESS });
                expect(ear.host.connection()).toEqual(HELD);
                // What it takes by itself goes in this app, never while a
                // reading replaces its lists (`shown`, above, tells when).
                const { app: into } = ear.host;
                expect(into.injector.get(PhoneFirebaseService)).toBe(service());
                expect(into.reading).toBe(service().reading);

                // Read a moment ago, and nothing heard since: nothing to do.
                await service().rereadQuietly();
                expect(reread).not.toHaveBeenCalled();
                ear.host.onNews();
                await settle();
                expect(reread).toHaveBeenCalledTimes(1);
                expect(ear.readingEnded.mock.calls).toEqual([[true]]);
                // The rest as it was: only what he just did is wanted.
                expect(through(0)).toEqual({ heardBy: 'network' });
                expect(ear.reading).toHaveBeenLastCalledWith('network', true);

                // Heard behind: taken at the app's return, with all the rest.
                ear.hasNews = true;
                await service().rereadQuietly();
                expect(reread).toHaveBeenCalledTimes(2);
                through(1);
                expect(ear.reading).toHaveBeenLastCalledWith('network', false);

                // « Relire » asks Firebase for it all.
                await press('read-again');
                expect(through(2)).toBeUndefined();
            });

            it('leaves on the card what « Relire » said, until something new comes', async () => {
                await press('read-again');
                const said = 'SETTINGS.PHONE_FIREBASE.TAKEN';
                expect(textOf('done')).toContain(said);
                reread.mockResolvedValueOnce({
                    ok: true,
                    outcome: 'same',
                    connection: HELD,
                });
                ear.host.onNews();
                await settle();
                expect(textOf('done')).toContain(said);
                ear.host.onNews();
                await settle();
                expect(find('done')).toBeNull();

                reread.mockResolvedValueOnce(refusal('offline'));
                ear.readingEnded.mockClear();
                ear.host.onNews();
                await settle();
                expect(ear.readingEnded.mock.calls).toEqual([[false]]);
                expect(find('error')).toBeNull();
            });

            it('gives his own gestures the dates it heard', async () => {
                senders.length = 0;
                await service().gesture(
                    {
                        key: XTREAM_USER_DATA_KEYS.favorites,
                        before: {},
                        after: { 'phone-1': ['movie:1'] },
                    },
                    5
                );
                expect(senders[0].host.heard?.('network' as never)).toEqual({
                    heardBy: 'network',
                });
            });

            it('stops once he signs out, or his password changed on a PC', async () => {
                const hidden = jest.spyOn(document, 'hidden', 'get');
                hidden.mockReturnValue(true);
                openApp();
                await service().listen();
                expect(ears).toHaveLength(1);
                hidden.mockReturnValue(false);
                await service().listen();
                expect(ears).toHaveLength(2);

                const [, second] = ears;
                second.host.onRefused('signed-out');
                await settle();
                expect(second.stop).toHaveBeenCalled();
                expect(second.host.connection()).toBeNull();
                expect(textOf('state')).toBe(
                    'SETTINGS.FIREBASE_BACKUP.STATE_OFF'
                );
                await service().listen();
                expect(ears).toHaveLength(2);

                type('password', PASSWORD);
                await press('sign-in');
                await settle();
                expect(ears).toHaveLength(3);
                // The one of before says nothing more.
                second.host.onRefused('signed-out');
                expect(service().connected()).toBe(true);
                await press('sign-out');
                expect(ears[2].stop).toHaveBeenCalled();
            });
        });

        // 4.36: the phone's own backup file carries it, as the PC's does.
        describe('and its backup file', () => {
            const FILE = {
                apiKey: KEY,
                databaseUrl: ADDRESS,
                email: EMAIL,
                ...HELD,
            };
            const service = () => TestBed.inject(PhoneFirebaseService);
            /** A file read back: what JSON keeps of it. */
            const take = (connection: unknown) =>
                service().takeFromFile(JSON.parse(JSON.stringify(connection)));

            it('connects a new phone with nothing to type, and reads at once', async () => {
                expect(await service().connectionForFile()).toEqual(FILE);
                // Asked right after a start, before the vault has answered.
                openApp();
                expect(await service().connectionForFile()).toEqual(FILE);
                await press('sign-out');
                await settle();
                expect(await service().connectionForFile()).toBeUndefined();

                reread.mockResolvedValue({
                    ok: true,
                    outcome: 'taken',
                    connection: HELD,
                });
                expect(await take(FILE)).toBe('restored');
                await settle();
                expect(reread).toHaveBeenCalledTimes(1);
                expect(reread.mock.calls[0][1]).toMatchObject({
                    apiKey: KEY,
                    databaseUrl: ADDRESS,
                });
                expect(reread.mock.calls[0][2]).toEqual(HELD);
                expect(textOf('done')).toContain(
                    'SETTINGS.PHONE_FIREBASE.TAKEN'
                );
                openApp();
                expect(textOf('state')).toBe(
                    'SETTINGS.PHONE_FIREBASE.CONNECTED'
                );
                expect(textOf('email')).toBe(EMAIL);
            });

            it('is written without it when the vault does not answer', async () => {
                delete app.AuroraPhone;
                openApp();
                expect(textOf('state')).toBe(
                    'SETTINGS.PHONE_FIREBASE.CONNECTED'
                );
                expect(await service().connectionForFile()).toBeUndefined();
            });

            it("never takes another backup's place", async () => {
                const other = { ...FILE, email: 'other@example.test' };
                // Already connected: the file's may be older than its own.
                expect(await take(FILE)).toBe('kept');
                expect(await take(other)).toBe('kept');
                // Its password changed on a PC: it waits for the new one.
                reread.mockResolvedValue(refusal('unreadable'));
                await press('read-again');
                expect(await take(other)).toBe('kept');
                expect(
                    await take({ ...FILE, databaseUrl: `${ADDRESS}/other` })
                ).toBe('kept');
                expect(textOf('state')).toBe(
                    'SETTINGS.FIREBASE_BACKUP.STATE_OFF'
                );
                expect(await take(FILE)).toBe('restored');
                await settle();
            });

            it('asks for the password alone when the file no longer opens it', async () => {
                await press('sign-out');
                reread.mockResolvedValue(refusal('signed-out'));
                expect(await take(FILE)).toBe('restored');
                await settle();
                expect(textOf('state')).toBe(
                    'SETTINGS.FIREBASE_BACKUP.STATE_OFF'
                );
                expect(valueOf('api-key')).toBe(KEY);
                expect(valueOf('database-url')).toBe(ADDRESS);
                expect(valueOf('email-field')).toBe(EMAIL);
                expect(valueOf('password')).toBe('');
            });

            it('takes nothing of a broken one', async () => {
                await press('sign-out');
                await settle();
                for (const broken of [
                    null,
                    'a text',
                    { ...FILE, apiKey: '' },
                    { ...FILE, databaseUrl: undefined },
                    { ...FILE, key: 'short' },
                    { ...FILE, session: undefined },
                    { ...FILE, session: { ...HELD.session, idToken: 1 } },
                    { ...FILE, session: { ...HELD.session, refreshToken: '' } },
                    { ...FILE, session: { ...HELD.session, expiresAt: null } },
                ])
                    expect(await take(broken)).toBe('invalid');
                // A file written before, or on a phone not connected.
                expect(await service().takeFromFile(undefined)).toBeUndefined();
                expect(reread).not.toHaveBeenCalled();
                expect(vault).toBeNull();
                expect(localStorage.length).toBe(0);
            });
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
