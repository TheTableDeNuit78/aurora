import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { FirebaseBackupAnswer } from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { SettingsFirebaseBackupComponent } from './settings-firebase-backup.component';
import {
    SIGNED_IN,
    answer,
    makeBridge,
    status,
} from './test-stubs/firebase-backup-bridge.stub';

/**
 * Settings → Backup → « Sauvegarde Firebase » → « Changer le mot de passe »
 * (3R-FIREBASE-CHANGER-MDP, Hugo, 6 Dec 2026 at 23:31, C373 C): violet, just
 * before « Se déconnecter », whenever the backup is set on this PC (« Mot de
 * passe à retaper » too: it finishes a cut change). Its box opens in the
 * card, the cursor in « Mot de
 * passe actuel »; what the main would refuse is refused there, unsent; the
 * main's answer is said in the card's message; closed, the box forgets the
 * passwords.
 */

const host = window as unknown as { electron?: unknown };
const KEY = 'SETTINGS.FIREBASE_BACKUP.';
const OLD = 'ancien-secret';
const NEW = 'nouveau-secret';

describe('SettingsFirebaseBackupComponent: « Changer le mot de passe »', () => {
    let fixture: ComponentFixture<SettingsFirebaseBackupComponent>;
    const originalScrollIntoView = Element.prototype.scrollIntoView;

    beforeEach(() => {
        // jsdom has none: an error under the fields scrolls into view.
        Element.prototype.scrollIntoView = jest.fn<
            void,
            Parameters<Element['scrollIntoView']>,
            Element
        >();
    });

    afterEach(() => {
        delete host.electron;
        Element.prototype.scrollIntoView = originalScrollIntoView;
    });

    const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
    const find = (test: string): HTMLElement | null =>
        el().querySelector(`[data-test="${test}"]`);
    const card = (): HTMLElement | null =>
        el().querySelector<HTMLElement>('.firebase-backup__card');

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
                        openConfirmDialog: () => Promise.resolve(),
                    } satisfies Pick<DialogService, 'openConfirmDialog'>,
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(SettingsFirebaseBackupComponent);
        fixture.detectChanges();
        await settle();
    }

    async function click(test: string): Promise<void> {
        const button = find(test) as HTMLButtonElement | null;
        if (button === null) throw new Error(`no button ${test}`);
        button.click();
        await settle();
    }

    /** The box's three fields, typed in. */
    function fill(current: string, next: string, again: string): void {
        const typed: Array<[string, string]> = [
            ['old-password', current],
            ['new-password', next],
            ['new-password-again', again],
        ];
        for (const [test, value] of typed) {
            const input = find(test) as HTMLInputElement;
            input.value = value;
            input.dispatchEvent(new Event('input'));
        }
    }

    /** Signed in, the box open and filled in, then « Changer ». */
    async function changeTo(
        bridge: ReturnType<typeof makeBridge>['bridge'],
        current: string,
        next: string,
        again: string
    ): Promise<void> {
        await mount(bridge);
        await click('change-password');
        fill(current, next, again);
        await click('password-change-yes');
    }

    it('signed in: « Changer le mot de passe », violet, in the card’s row just before « Se déconnecter »', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        expect(find('change-password')).not.toBeNull();
        const button = find('change-password') as HTMLElement;
        expect(button.classList).toContain('mat-mdc-unelevated-button');
        expect(button.classList).toContain('settings-primary-button');
        expect(find('send-now')?.nextElementSibling).toBe(button);
        expect(button.nextElementSibling).toBe(find('sign-out'));
        expect(button.textContent).toContain(`${KEY}CHANGE_PASSWORD`);
    });

    it.each([
        {
            name: 'an older main, without the bridge’s method',
            bridge: () => {
                const older: Partial<ReturnType<typeof makeBridge>['bridge']> =
                    { ...makeBridge(SIGNED_IN).bridge };
                delete older.firebaseBackupChangePassword;
                return older;
            },
        },
        {
            name: 'not set on this PC (« À reconnecter », the fields)',
            bridge: () => makeBridge(status({ state: 'needs-sign-in' })).bridge,
        },
    ])('$name: no « Changer le mot de passe »', async ({ bridge }) => {
        await mount(bridge());
        expect(find('sign-out')).not.toBeNull();
        expect(find('change-password')).toBeNull();
    });

    it('« Mot de passe à retaper » (set, the fields shown): the button stays, to finish a cut change', async () => {
        const { bridge } = makeBridge(
            status({ ...SIGNED_IN, state: 'needs-backup-key' })
        );
        await mount(bridge);
        expect(find('password')).not.toBeNull();
        expect(find('change-password')).not.toBeNull();
    });

    it('the box: in the card, three hidden fields, the cursor in « Mot de passe actuel »', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        await click('change-password');
        const box = find('password-change');
        expect(box).not.toBeNull();
        expect(card()?.contains(box)).toBe(true);
        expect(box?.getAttribute('role')).toBe('group');
        expect(find('old-password')?.getAttribute('type')).toBe('password');
        expect(find('new-password')?.getAttribute('type')).toBe('password');
        expect(find('new-password-again')?.getAttribute('type')).toBe(
            'password'
        );
        expect(find('old-password')?.getAttribute('autocomplete')).toBe(
            'current-password'
        );
        expect(find('new-password')?.getAttribute('autocomplete')).toBe(
            'new-password'
        );
        expect(find('new-password-again')?.getAttribute('autocomplete')).toBe(
            'new-password'
        );
        expect(document.activeElement).toBe(find('old-password'));
        expect(box?.textContent).toContain(`${KEY}CHANGE_PASSWORD_HELP`);
    });

    it.each([
        {
            name: 'empty',
            current: '',
            next: NEW,
            again: NEW,
            key: 'ERROR_MISSING_FIELDS',
        },
        {
            name: 'too short',
            current: OLD,
            next: 'abc12',
            again: 'abc12',
            key: 'ERROR_WEAK_PASSWORD',
        },
        {
            name: 'different',
            current: OLD,
            next: NEW,
            again: `${NEW}!`,
            key: 'ERROR_PASSWORD_MISMATCH',
        },
        {
            name: 'the same',
            current: OLD,
            next: OLD,
            again: OLD,
            key: 'ERROR_SAME_PASSWORD',
        },
    ])(
        'the passwords $name: $key, the bridge never called, the box open',
        async ({ current, next, again, key }) => {
            const { bridge } = makeBridge(SIGNED_IN);
            await changeTo(bridge, current, next, again);
            expect(bridge.firebaseBackupChangePassword).not.toHaveBeenCalled();
            expect(find('error')?.textContent).toContain(`${KEY}${key}`);
            expect(find('password-change')).not.toBeNull();
        }
    );

    it('changed: the bridge called once with both passwords only, the box closed, « Mot de passe changé »; reopened, empty', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await changeTo(bridge, OLD, NEW, NEW);
        expect(bridge.firebaseBackupChangePassword).toHaveBeenCalledTimes(1);
        expect(bridge.firebaseBackupChangePassword).toHaveBeenCalledWith({
            oldPassword: OLD,
            newPassword: NEW,
        });
        expect(find('password-change')).toBeNull();
        expect(find('done')?.textContent).toContain(`${KEY}PASSWORD_CHANGED`);
        // As « Annuler »: the focus back on the button, not lost on the page.
        expect(document.activeElement).toBe(find('change-password'));
        await click('change-password');
        expect((find('old-password') as HTMLInputElement).value).toBe('');
        expect((find('new-password') as HTMLInputElement).value).toBe('');
        expect((find('new-password-again') as HTMLInputElement).value).toBe('');
    });

    it('« wrong-credentials » from the main: « rien n’a changé », the box open with its fields', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        bridge.firebaseBackupChangePassword.mockImplementationOnce(() =>
            answer(false, 'wrong-credentials', SIGNED_IN)
        );
        await changeTo(bridge, OLD, NEW, NEW);
        expect(find('error')?.textContent).toContain(
            `${KEY}ERROR_PASSWORD_WRONG_CREDENTIALS`
        );
        expect(find('password-change')).not.toBeNull();
        expect((find('old-password') as HTMLInputElement).value).toBe(OLD);
        expect((find('new-password') as HTMLInputElement).value).toBe(NEW);
        expect((find('new-password-again') as HTMLInputElement).value).toBe(
            NEW
        );
    });

    it.each([
        { code: 'password-half', key: 'ERROR_PASSWORD_HALF' },
        { code: 'busy', key: 'ERROR_BUSY' },
    ])('« $code » from the main: $key', async ({ code, key }) => {
        const { bridge } = makeBridge(SIGNED_IN);
        bridge.firebaseBackupChangePassword.mockImplementationOnce(() =>
            answer(false, code, SIGNED_IN)
        );
        await changeTo(bridge, OLD, NEW, NEW);
        expect(find('error')?.textContent).toContain(`${KEY}${key}`);
        expect(find('password-change')).not.toBeNull();
    });

    it('two clicks on « Changer » while the main works: one call; the box and the card’s actions greyed meanwhile', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        let finish: ((done: FirebaseBackupAnswer) => void) | null = null;
        bridge.firebaseBackupChangePassword.mockImplementationOnce(
            () =>
                new Promise<FirebaseBackupAnswer>((resolve) => {
                    finish = resolve;
                })
        );
        await mount(bridge);
        await click('change-password');
        fill(OLD, NEW, NEW);
        const yes = find('password-change-yes') as HTMLButtonElement;
        yes.click();
        yes.click();
        await settle();
        expect(bridge.firebaseBackupChangePassword).toHaveBeenCalledTimes(1);
        for (const test of [
            'password-change-yes',
            'password-change-no',
            'old-password',
            'send-now',
            'change-password',
            'sign-out',
        ]) {
            expect((find(test) as HTMLButtonElement).disabled).toBe(true);
        }
        (finish as ((done: FirebaseBackupAnswer) => void) | null)?.({
            ok: true,
            error: null,
            status: SIGNED_IN,
        });
        await settle();
        expect(find('password-change')).toBeNull();
        expect(bridge.firebaseBackupChangePassword).toHaveBeenCalledTimes(1);
    });

    it.each(['Annuler', 'Échap'])(
        '%s: the box closed, nothing sent, the focus back on « Changer le mot de passe »',
        async (how) => {
            const { bridge } = makeBridge(SIGNED_IN);
            await mount(bridge);
            await click('change-password');
            fill(OLD, NEW, NEW);
            if (how === 'Annuler') {
                await click('password-change-no');
            } else {
                find('new-password')?.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'Escape',
                        bubbles: true,
                    })
                );
                await settle();
            }
            expect(find('password-change')).toBeNull();
            expect(bridge.firebaseBackupChangePassword).not.toHaveBeenCalled();
            expect(document.activeElement).toBe(find('change-password'));
        }
    );

    it('signed out meanwhile (a status no longer set): the box goes with the button', async () => {
        const { bridge, push } = makeBridge(SIGNED_IN);
        await mount(bridge);
        await click('change-password');
        push(status({ email: SIGNED_IN.email }));
        await settle();
        expect(find('change-password')).toBeNull();
        expect(find('password-change')).toBeNull();
    });

    /**
     * « Mot de passe oublié ? » (Hugo #3210, 29 Dec 2026 at 15:47): opened
     * from the box above, or beside « Se connecter » when the password
     * changed elsewhere; (1) Firebase's e-mail, (2) the new password, a
     * sign-in the main finishes with the key this PC kept.
     */
    describe('« Mot de passe oublié ? »', () => {
        /** The password changed with the e-mail's link: the fields shown. */
        const TO_SIGN_IN = status({ ...SIGNED_IN, state: 'needs-sign-in' });

        async function openFrom(
            from: 'change' | 'fields',
            bridge: ReturnType<typeof makeBridge>['bridge']
        ): Promise<void> {
            await mount(bridge);
            if (from === 'change') await click('change-password');
            await click(
                from === 'change'
                    ? 'password-change-forgotten'
                    : 'forgot-password'
            );
        }

        function type(value: string): void {
            const input = find('forgotten-password') as HTMLInputElement;
            input.value = value;
            input.dispatchEvent(new Event('input'));
        }

        async function press(key: string): Promise<void> {
            find('forgotten-password')?.dispatchEvent(
                new KeyboardEvent('keydown', { key, bubbles: true })
            );
            await settle();
        }

        it.each([
            { from: 'change', how: 'Annuler', back: 'change-password' },
            { from: 'fields', how: 'Échap', back: 'forgot-password' },
        ] as const)(
            'opened from $from: alone in the card, the address said, the focus on the first step; $how: closed, nothing sent, the focus on $back; reopened, empty',
            async ({ from, how, back }) => {
                const { bridge } = makeBridge(
                    from === 'change' ? SIGNED_IN : TO_SIGN_IN
                );
                await openFrom(from, bridge);
                const translate = TestBed.inject(TranslateService);
                translate.setTranslation('fr', i18nText('fr'));
                translate.use('fr');
                await settle();
                expect(card()?.contains(find('password-forgotten'))).toBe(true);
                expect(find('password-change')).toBeNull();
                expect(find('password')).toBeNull();
                expect(find('forgotten-step-mail')?.textContent).toContain(
                    'hugo@example.test'
                );
                expect(find('forgotten-password')?.getAttribute('type')).toBe(
                    'password'
                );
                expect(document.activeElement).toBe(find('forgotten-send'));
                type(NEW);
                if (how === 'Annuler') await click('forgotten-no');
                else await press('Escape');
                expect(find('password-forgotten')).toBeNull();
                expect(document.activeElement).toBe(find(back));
                expect(
                    bridge.firebaseBackupForgotPassword
                ).not.toHaveBeenCalled();
                expect(bridge.firebaseBackupConnect).not.toHaveBeenCalled();
                if (from === 'change') await click('change-password');
                await click(
                    from === 'change'
                        ? 'password-change-forgotten'
                        : 'forgot-password'
                );
                expect(
                    (find('forgotten-password') as HTMLInputElement).value
                ).toBe('');
            }
        );

        it('no backup set on this PC: the fields without « Mot de passe oublié ? », no key could open it', async () => {
            await mount(makeBridge(status()).bridge);
            expect(find('sign-in')).not.toBeNull();
            expect(find('forgot-password')).toBeNull();
        });

        it('« Recevoir l’e-mail »: asked once, all greyed meanwhile (Échap too); sent, the box stays, the cursor in the new password', async () => {
            const { bridge } = makeBridge(TO_SIGN_IN);
            let finish: (done: FirebaseBackupAnswer) => void = () => undefined;
            bridge.firebaseBackupForgotPassword.mockImplementationOnce(
                () => new Promise((resolve) => (finish = resolve))
            );
            await openFrom('fields', bridge);
            const send = find('forgotten-send') as HTMLButtonElement;
            send.click();
            send.click();
            // Chrome drops the focus of a button once greyed; jsdom keeps it,
            // and ignores blur() on a greyed one: done just before.
            send.blur();
            await settle();
            expect(document.activeElement).toBe(document.body);
            for (const test of [
                'forgotten-send',
                'forgotten-password',
                'forgotten-yes',
                'forgotten-no',
            ])
                expect((find(test) as HTMLButtonElement).disabled).toBe(true);
            await press('Escape');
            expect(find('password-forgotten')).not.toBeNull();
            finish({ ok: true, error: null, status: TO_SIGN_IN });
            await settle();
            expect(bridge.firebaseBackupForgotPassword).toHaveBeenCalledTimes(
                1
            );
            expect(find('done')?.textContent).toContain(
                `${KEY}FORGOT_MAIL_SENT`
            );
            expect(find('password-forgotten')).not.toBeNull();
            expect(document.activeElement).toBe(find('forgotten-password'));
        });

        it('« Valider » (Entrée too): a sign-in with this backup’s own project and address, never a new account; the box closed, « tout est rechiffré »', async () => {
            const { bridge } = makeBridge(TO_SIGN_IN);
            await openFrom('fields', bridge);
            type(NEW);
            await press('Enter');
            expect(bridge.firebaseBackupConnect.mock.calls).toEqual([
                [
                    {
                        apiKey: SIGNED_IN.apiKey,
                        databaseUrl: SIGNED_IN.databaseUrl,
                        email: SIGNED_IN.email,
                        password: NEW,
                        create: false,
                    },
                ],
            ]);
            expect(find('password-forgotten')).toBeNull();
            expect(find('done')?.textContent).toContain(`${KEY}FORGOT_DONE`);
            expect(document.activeElement).toBe(find('change-password'));
        });

        it.each([
            { typed: '', key: 'ERROR_MISSING_FIELDS' },
            { typed: 'abc12', key: 'ERROR_WEAK_PASSWORD' },
        ])('« $typed » typed: $key, nothing sent', async ({ typed, key }) => {
            const { bridge } = makeBridge(SIGNED_IN);
            await openFrom('change', bridge);
            type(typed);
            await click('forgotten-yes');
            expect(find('error')?.textContent).toContain(`${KEY}${key}`);
            expect(bridge.firebaseBackupConnect).not.toHaveBeenCalled();
            expect(find('password-forgotten')).not.toBeNull();
        });

        it.each([
            ['e-mail', 'needs-backup-key', 'ERROR_FORGOT_NO_KEY'],
            ['e-mail', 'unreadable', 'ERROR_FORGOT_NO_KEY'],
            ['e-mail', 'wrong-credentials', 'ERROR_FORGOT_EMAIL'],
            ['e-mail', 'offline', 'ERROR_FORGOT_NO_ANSWER'],
            ['e-mail', 'timeout', 'ERROR_FORGOT_NO_ANSWER'],
            ['e-mail', 'too-many-attempts', 'ERROR_TOO_MANY_ATTEMPTS'],
            ['password', 'unreadable', 'ERROR_FORGOT_NO_KEY'],
            ['password', 'wrong-credentials', 'ERROR_FORGOT_NOT_YET'],
            ['password', 'password-cut', 'ERROR_PASSWORD_CUT'],
            ['password', 'offline', 'ERROR_OFFLINE'],
        ])(
            'the %s refused, « %s »: %s, the box open, the password kept',
            async (step, code, key) => {
                const { bridge } = makeBridge(TO_SIGN_IN);
                const refuse = () => answer(false, code, TO_SIGN_IN);
                bridge.firebaseBackupForgotPassword.mockImplementation(refuse);
                bridge.firebaseBackupConnect.mockImplementation(refuse);
                await openFrom('fields', bridge);
                type(NEW);
                await click(
                    step === 'e-mail' ? 'forgotten-send' : 'forgotten-yes'
                );
                expect(find('error')?.textContent).toContain(`${KEY}${key}`);
                expect(find('done')).toBeNull();
                expect(
                    (find('forgotten-password') as HTMLInputElement).value
                ).toBe(NEW);
            }
        );
    });

    /** The part of a translation file this test reads. */
    type I18nFile = { SETTINGS: { FIREBASE_BACKUP: Record<string, string> } };

    /** apps/web/src/assets/i18n/<lang>.json, from the root or apps/web. */
    function i18nText(lang: 'en' | 'fr'): I18nFile {
        const dir = [
            resolve(process.cwd(), 'apps/web/src/assets/i18n'),
            resolve(process.cwd(), 'src/assets/i18n'),
        ].find((d) => existsSync(join(d, `${lang}.json`)));
        if (dir === undefined) {
            throw new Error(`${lang}.json not found from ${process.cwd()}`);
        }
        return JSON.parse(
            readFileSync(join(dir, `${lang}.json`), 'utf8')
        ) as I18nFile;
    }

    it('the 14 texts of « Changer le mot de passe », the 14 of « Mot de passe oublié ? », and « Remplis tous les champs. » (three fields here, four to sign in)', () => {
        const nb = '\u00a0';
        const fr = i18nText('fr').SETTINGS.FIREBASE_BACKUP;
        const en = i18nText('en').SETTINGS.FIREBASE_BACKUP;
        const texts: Array<[string, string, string]> = [
            ['CHANGE_PASSWORD', 'Changer le mot de passe', 'Change password'],
            [
                'CHANGE_PASSWORD_HELP',
                'Tout ce qui est chiffré dans Firebase sera rechiffré avec le nouveau. Sur tes autres PC, Aurora te demandera le nouveau.',
                'Everything encrypted in Firebase is encrypted again with the new one. On your other PCs, Aurora will ask for the new one.',
            ],
            ['OLD_PASSWORD', 'Mot de passe actuel', 'Current password'],
            ['NEW_PASSWORD', 'Nouveau mot de passe', 'New password'],
            [
                'NEW_PASSWORD_AGAIN',
                'Retape le nouveau',
                'Type the new one again',
            ],
            ['CHANGE_PASSWORD_CONFIRM', 'Changer', 'Change'],
            [
                'PASSWORD_CHANGED',
                `Mot de passe changé${nb}: tout est rechiffré.`,
                'Password changed: everything is encrypted again.',
            ],
            [
                'ERROR_SAME_PASSWORD',
                "Le nouveau mot de passe est le même que l'actuel.",
                'The new password is the same as the current one.',
            ],
            [
                'ERROR_PASSWORD_MISMATCH',
                'Les deux nouveaux mots de passe ne sont pas pareils.',
                'The two new passwords are not the same.',
            ],
            [
                'ERROR_PASSWORD_HALF',
                `Le changement s'est arrêté en route${nb}: refais «${nb}Changer le mot de passe${nb}» avec les deux mêmes mots de passe pour le finir.`,
                'The change stopped midway: do “Change password” again with the same two passwords to finish it.',
            ],
            [
                'ERROR_PASSWORD_WRONG_CREDENTIALS',
                `Mot de passe actuel faux${nb}: rien n'a changé.`,
                'Wrong current password: nothing changed.',
            ],
            [
                'ERROR_PASSWORD_UNREADABLE',
                `Ce mot de passe n'ouvre pas la sauvegarde${nb}: rien n'a changé.`,
                'This password does not open the backup: nothing changed.',
            ],
            [
                'ERROR_PASSWORD_OFFLINE',
                `Pas de connexion${nb}: rien n'a changé, ton mot de passe actuel reste le bon.`,
                'No connection: nothing changed, your current password still works.',
            ],
            [
                'ERROR_PASSWORD_TIMEOUT',
                `Firebase ne répond pas${nb}: rien n'a changé, ton mot de passe actuel reste le bon.`,
                'Firebase does not answer: nothing changed, your current password still works.',
            ],
            [
                'ERROR_MISSING_FIELDS',
                'Remplis tous les champs.',
                'Fill in all the fields.',
            ],
            [
                'PASSWORD_WARNING',
                `Ce mot de passe chiffre aussi tes comptes${nb}: garde-le bien. Si tu l'oublies, seul un PC encore branché à ta sauvegarde peut en mettre un nouveau.`,
                'This password also encrypts your accounts: keep it safe. If you forget it, only a PC still connected to your backup can set a new one.',
            ],
            [
                'FORGOT_PASSWORD',
                `Mot de passe oublié${nb}?`,
                'Forgot password?',
            ],
            [
                'FORGOT_HELP',
                `Ce PC garde la clé de ta sauvegarde${nb}: il peut tout rechiffrer avec un nouveau mot de passe, sans l'ancien. Ne te déconnecte pas avant la fin.`,
                "This PC keeps your backup's key: it can encrypt everything again with a new password, without the old one. Don't sign out before the end.",
            ],
            [
                'FORGOT_STEP_MAIL',
                "1. Reçois l'e-mail de Firebase à {{email}}, ouvre son lien et choisis ton nouveau mot de passe.",
                "1. Get Firebase's e-mail at {{email}}, open its link and choose your new password.",
            ],
            ['FORGOT_SEND', "Recevoir l'e-mail", 'Get the e-mail'],
            [
                'FORGOT_STEP_NEW',
                `2. Tape ici ce nouveau mot de passe${nb}: tout sera rechiffré avec lui. Sur ton téléphone et tes autres PC, tape-le seulement après.`,
                '2. Type that new password here: everything will be encrypted again with it. On your phone and your other PCs, type it only afterwards.',
            ],
            ['FORGOT_CONFIRM', 'Valider', 'Confirm'],
            [
                'FORGOT_MAIL_SENT',
                `E-mail envoyé${nb}: regarde aussi dans tes indésirables.`,
                'E-mail sent: check your spam folder too.',
            ],
            [
                'FORGOT_DONE',
                `Nouveau mot de passe validé${nb}: tout est rechiffré.`,
                'New password confirmed: everything is encrypted again.',
            ],
            [
                'ERROR_FORGOT_NO_KEY',
                `Ce PC n'a pas la bonne clé de ta sauvegarde${nb}: fais-le depuis le PC où elle marche encore.`,
                'This PC does not have the right key of your backup: do it from the PC where it still works.',
            ],
            [
                'ERROR_FORGOT_EMAIL',
                `Firebase ne connaît pas l'adresse de cette sauvegarde${nb}: aucun e-mail envoyé.`,
                "Firebase does not know this backup's address: no e-mail sent.",
            ],
            [
                'ERROR_FORGOT_NO_ANSWER',
                `Firebase ne répond pas${nb}: vérifie ta connexion, puis redemande l'e-mail.`,
                'Firebase does not answer: check your connection, then ask for the e-mail again.',
            ],
            [
                'ERROR_FORGOT_NOT_YET',
                `Firebase refuse ce mot de passe${nb}: choisis-le d'abord avec le lien de l'e-mail, puis retape le même ici.`,
                "Firebase refuses this password: choose it first with the e-mail's link, then type the same one here.",
            ],
            [
                'ERROR_PASSWORD_CUT',
                `Ça s'est coupé en route${nb}: retape le même mot de passe pour finir.`,
                'It was cut midway: type the same password again to finish.',
            ],
        ];
        expect(texts).toHaveLength(29);
        for (const [key, french, english] of texts) {
            expect([key, fr[key]]).toEqual([key, french]);
            expect([key, en[key]]).toEqual([key, english]);
        }
    });
});
