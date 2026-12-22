import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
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
 * card, never with the « Restaurer ? » question, the cursor in « Mot de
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
        expect(find('restore')?.nextElementSibling).toBe(button);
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

    it('the box: in the card, three hidden fields, the cursor in « Mot de passe actuel »; never with the « Restaurer ? » question', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        await click('restore');
        expect(find('restore-confirm')).not.toBeNull();
        await click('change-password');
        const box = find('password-change');
        expect(box).not.toBeNull();
        expect(card()?.contains(box)).toBe(true);
        expect(box?.getAttribute('role')).toBe('group');
        expect(find('restore-confirm')).toBeNull();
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
        await click('restore');
        expect(find('restore-confirm')).not.toBeNull();
        expect(find('password-change')).toBeNull();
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
            'restore',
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

    it('the 14 texts of « Changer le mot de passe », and « Remplis tous les champs. » (three fields here, four to sign in)', () => {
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
        ];
        expect(texts).toHaveLength(15);
        for (const [key, french, english] of texts) {
            expect([key, fr[key]]).toEqual([key, french]);
            expect([key, en[key]]).toEqual([key, english]);
        }
    });
});
