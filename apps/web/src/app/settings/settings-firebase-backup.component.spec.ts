import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ApplicationRef } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import type {
    FirebaseBackupAnswer,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import { ConfirmDialogData, DialogService } from '@iptvnator/ui/components';
import { SettingsFirebaseBackupComponent } from './settings-firebase-backup.component';
import {
    SIGNED_IN,
    answer,
    makeBridge,
    status,
} from './test-stubs/firebase-backup-bridge.stub';

/**
 * Settings → Backup → « Sauvegarde Firebase » (3R-FIREBASE): the fields
 * when not signed in, the state and its buttons when signed in, the
 * restore only after its confirmation, the error kept with the fields,
 * and nothing at all without the PC app's bridge. C375 B (Hugo, 6 Dec 2026
 * at 23:34): the three buttons on the line of « À jour », at the right of
 * the card, the message inside the card under « Dernier envoi » (under
 * the state when that line is not there: not signed in), the sign-in
 * fields under the card. « Envoyer maintenant », « Restaurer depuis
 * Firebase » and « Se connecter » violet filled (Hugo, 7 Dec 2026 at 03:14),
 * the question's « Restaurer » too (choice 1, night of 7 Dec 2026); the
 * question named, « Annuler » focused, Échap closes it; « Se déconnecter »
 * red and confirmed first.
 */

const host = window as unknown as { electron?: unknown };
const KEY = 'SETTINGS.FIREBASE_BACKUP.';

describe('SettingsFirebaseBackupComponent', () => {
    let fixture: ComponentFixture<SettingsFirebaseBackupComponent>;
    /** What each « Se déconnecter ? » dialog was asked to show. */
    let confirmations: ConfirmDialogData[];
    /** The app's dialog, faked: it opens, and nothing more until told. */
    let openConfirmDialog: jest.MockedFunction<
        DialogService['openConfirmDialog']
    >;
    /**
     * `scrollIntoView`, faked (jsdom has none): on which element
     * (`mock.contexts`), with which options (`mock.calls`).
     */
    let scrollIntoView: jest.Mock<
        void,
        Parameters<Element['scrollIntoView']>,
        Element
    >;
    const originalScrollIntoView = Element.prototype.scrollIntoView;

    beforeEach(() => {
        confirmations = [];
        openConfirmDialog = jest.fn((data: ConfirmDialogData) => {
            confirmations.push(data);
            return Promise.resolve();
        });
        scrollIntoView = jest.fn<
            void,
            Parameters<Element['scrollIntoView']>,
            Element
        >();
        Element.prototype.scrollIntoView = scrollIntoView;
    });

    const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
    const find = (test: string): HTMLElement | null =>
        el().querySelector(`[data-test="${test}"]`);
    const text = (): string => el().textContent ?? '';
    /**
     * The card Hugo sees: the framed block with the state (« À jour »,
     * « Pas connecté »…), its buttons, its message and the « Restaurer ? »
     * question.
     */
    const card = (): HTMLElement => {
        const found = el().querySelector<HTMLElement>(
            '.firebase-backup__card[data-setting-id="firebase-backup"]'
        );
        if (found === null) throw new Error('no Firebase card');
        return found;
    };

    /** « Se déconnecter » in its dialog, as the red button would. */
    async function confirmSignOut(): Promise<void> {
        const asked = confirmations[confirmations.length - 1];
        if (asked === undefined) throw new Error('no sign-out dialog');
        asked.onConfirm();
        await settle();
    }

    async function settle(): Promise<void> {
        for (let round = 0; round < 3; round++) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            fixture.detectChanges();
        }
    }

    /** The part of a translation file these tests read. */
    type I18nFile = { SETTINGS: { FIREBASE_BACKUP: Record<string, string> } };

    /**
     * One of the app's translation files (apps/web/src/assets/i18n), found
     * whether jest runs from the workspace root or from apps/web (ES
     * modules here: no __dirname).
     */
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
                    useValue: { openConfirmDialog } satisfies Pick<
                        DialogService,
                        'openConfirmDialog'
                    >,
                },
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
        Element.prototype.scrollIntoView = originalScrollIntoView;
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

    it('a sign-in that fails: its message in the card under « Pas connecté », scrolled into view once, and the fields kept as typed', async () => {
        const { bridge } = makeBridge(status());
        bridge.firebaseBackupConnect.mockImplementation(() =>
            answer(false, 'wrong-credentials', status())
        );
        await mount(bridge);
        typeInto('api-key', 'web-key');
        typeInto('email-field', 'hugo@example.test');
        typeInto('password', 'pas-le-bon');
        expect(scrollIntoView).not.toHaveBeenCalled();
        await click('sign-in');
        expect(find('error')?.textContent).toContain(
            `${KEY}ERROR_WRONG_CREDENTIALS`
        );
        // C375 B: the message reads in the card, under « Pas connecté ».
        expect(card().contains(find('error'))).toBe(true);
        expect(find('state')?.textContent).toContain(`${KEY}STATE_OFF`);
        expect(find('state')?.textContent?.trim()).toBe(`${KEY}STATE_OFF`);
        expect(find('state')?.nextElementSibling).toBe(find('error'));
        // Above the fields: the page scrolls just enough to show it.
        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
        expect(scrollIntoView.mock.contexts[0]).toBe(find('error'));
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
        expect(scrollIntoView.mock.calls[0]).toEqual([{ block: 'nearest' }]);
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
        for (const lang of ['fr', 'en'] as const) {
            const texts = i18nText(lang);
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
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
        bridge.firebaseBackupConnect.mockImplementationOnce(() =>
            Promise.reject(new Error('ipc closed'))
        );
        await click('sign-in');
        expect(find('error')?.textContent).toContain(`${KEY}ERROR_UNKNOWN`);
        // The second failure (the bridge itself throws): scrolled again.
        expect(scrollIntoView).toHaveBeenCalledTimes(2);
        expect(scrollIntoView.mock.calls[1]).toEqual([{ block: 'nearest' }]);
        expect(scrollIntoView.mock.contexts[1]).toBe(find('error'));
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
        expect(find('last-success')?.textContent).not.toContain(
            `${KEY}NEVER_SENT`
        );
        expect(find('password')).toBeNull();
        expect(find('send-now')).not.toBeNull();
        expect(find('restore')).not.toBeNull();
        expect(find('sign-out')).not.toBeNull();
    });

    it("signed in, nothing sent yet: « Rien d'envoyé pour l'instant » in the card", async () => {
        const { bridge } = makeBridge({ ...SIGNED_IN, lastSuccessAt: null });
        await mount(bridge);
        expect(find('email')).not.toBeNull();
        expect(find('last-success')?.textContent).toContain(`${KEY}NEVER_SENT`);
        expect(find('last-success')?.textContent).not.toContain(
            `${KEY}LAST_SUCCESS`
        );
        expect(card().contains(find('last-success'))).toBe(true);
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

    // 3R-FIREBASE-BASE-FERMEE-DIT-VRAI (Hugo, 7 Dec 2026 at 03:14): the app's
    // base that does not open (`off` + `'local'`, the backup set) says so,
    // never « Pas connecté »; the engine's own retries and « Mot de passe à
    // retaper » keep their words.
    const baseLooks: Array<[Partial<FirebaseBackupStatus>, string]> = [
        [
            { state: 'off', configured: true, lastError: 'local' },
            'SETTINGS.FIREBASE_BACKUP.STATE_LOCAL',
        ],
        [
            { state: 'off', configured: false, lastError: null },
            'SETTINGS.FIREBASE_BACKUP.STATE_OFF',
        ],
        [
            { state: 'off', configured: true, lastError: null },
            'SETTINGS.FIREBASE_BACKUP.STATE_OFF',
        ],
        [
            { state: 'off', configured: false, lastError: 'local' },
            'SETTINGS.FIREBASE_BACKUP.STATE_OFF',
        ],
        [
            { state: 'off', configured: true, lastError: 'not-configured' },
            'SETTINGS.FIREBASE_BACKUP.STATE_OFF',
        ],
        [
            { state: 'restoring', configured: true, lastError: 'local' },
            'SETTINGS.FIREBASE_BACKUP.STATE_RESTORING',
        ],
        [
            { state: 'ready', configured: true, lastError: 'local' },
            'SETTINGS.FIREBASE_BACKUP.STATE_READY',
        ],
        [
            { state: 'needs-sign-in', configured: true, lastError: 'local' },
            'SETTINGS.FIREBASE_BACKUP.STATE_NEEDS_SIGN_IN',
        ],
        [
            { state: 'needs-backup-key', configured: true, lastError: 'local' },
            'SETTINGS.FIREBASE_BACKUP.STATE_NEEDS_KEY',
        ],
    ];

    it.each(baseLooks)('the base: %p reads %s', async (over, expected) => {
        const { bridge } = makeBridge(status(over));
        await mount(bridge);
        const component = fixture.componentInstance;
        expect(component.stateKey()).toBe(expected);
        expect(find('state')?.textContent?.trim()).toBe(expected);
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
        expect(find('restore')).toBeNull();
    });

    // C375 B: « À reconnecter » (needs-sign-in) and « Mot de passe à retaper
    // (clé de chiffrement) » (needs-backup-key) keep their « Se déconnecter »
    // in the card's head, red; the fields stay under the card, as before.
    it.each(['needs-sign-in', 'needs-backup-key'] as const)(
        "%s: « Se déconnecter » in the card's head, red, the fields under it, no « Envoyer » nor « Restaurer »",
        async (state) => {
            const { bridge } = makeBridge(
                status({ state, email: 'hugo@example.test' })
            );
            await mount(bridge);
            const signOut = find('sign-out') as HTMLElement;
            const fields = (find('api-key')?.closest(
                '.firebase-backup__fields'
            ) ?? null) as HTMLElement;
            expect(fields).not.toBeNull();
            expect(card().contains(signOut)).toBe(true);
            expect(signOut.classList).toContain('app-destructive-button');
            expect(
                find('state')
                    ?.closest('[data-test="card-head"]')
                    ?.contains(signOut)
            ).toBe(true);
            expect(card().contains(fields)).toBe(false);
            expect(
                card().compareDocumentPosition(fields) &
                    Node.DOCUMENT_POSITION_FOLLOWING
            ).toBeTruthy();
            expect(el().querySelectorAll('[data-test="sign-out"]').length).toBe(
                1
            );
            expect(find('send-now')).toBeNull();
            expect(find('restore')).toBeNull();
        }
    );

    it("C375 B: the three buttons in the card's head, in the mock-up's order, the message in the card, in their colors", async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        await click('send-now');
        const sendButton = find('send-now') as HTMLElement;
        const restoreButton = find('restore') as HTMLElement;
        const disconnectButton = find('sign-out') as HTMLElement;
        const message = find('done') as HTMLElement;
        expect(card().contains(sendButton)).toBe(true);
        expect(card().contains(restoreButton)).toBe(true);
        expect(card().contains(disconnectButton)).toBe(true);
        expect(card().contains(message)).toBe(true);
        // The buttons share their block with « À jour » (the card's head).
        const head = find('state')?.closest('[data-test="card-head"]');
        expect(head?.contains(sendButton)).toBe(true);
        expect(head?.contains(restoreButton)).toBe(true);
        expect(head?.contains(disconnectButton)).toBe(true);
        // The mock-up's order: Envoyer, Restaurer, Se déconnecter.
        expect(
            sendButton.compareDocumentPosition(restoreButton) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(
            restoreButton.compareDocumentPosition(disconnectButton) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        // The message right under « Dernier envoi », in its live region.
        expect(find('last-success')?.nextElementSibling).toBe(find('live'));
        expect(find('live')?.contains(message)).toBe(true);
        // « Envoyer maintenant » and « Restaurer » violet filled (Hugo, 7 Dec
        // 2026 at 03:14: « 1oui »), « Se déconnecter » red.
        expect(sendButton.classList).toContain('mat-mdc-unelevated-button');
        expect(sendButton.classList).toContain('settings-primary-button');
        expect(restoreButton.classList).toContain('mat-mdc-unelevated-button');
        expect(restoreButton.classList).toContain('settings-primary-button');
        expect(restoreButton.classList).not.toContain('app-destructive-button');
        expect(
            disconnectButton.getAttribute('color') ?? disconnectButton.className
        ).toMatch(/warn|danger|red/);
        expect(disconnectButton.classList).toContain('app-destructive-button');
        // An error takes the same place, in the card.
        bridge.firebaseBackupSendNow.mockImplementationOnce(() =>
            answer(false, 'quota', SIGNED_IN)
        );
        await click('send-now');
        const error = find('error') as HTMLElement;
        expect(card().contains(error)).toBe(true);
        expect(find('last-success')?.nextElementSibling).toBe(error);
        expect(find('done')).toBeNull();
        expect(find('live')).not.toBeNull();
        // Signed in, the error is by the button clicked: no scroll.
        expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it('C375 B: « Envoyé » is spoken from a live region that is always there', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        const live = find('live');
        expect(find('live')).not.toBeNull();
        expect(find('live')?.getAttribute('role')).toBe('status');
        expect(find('live')?.getAttribute('aria-live')).toBe('polite');
        expect(find('live')?.getAttribute('aria-atomic')).toBe('true');
        expect(find('done')).toBeNull();
        await click('send-now');
        expect(find('live')).toBe(live);
        expect(find('live')?.contains(find('done'))).toBe(true);
        expect(find('done')?.hasAttribute('aria-live')).toBe(false);
        expect(find('done')?.hasAttribute('role')).toBe(false);
    });

    it('a late failed status read after a sent backup: only the error shows, the live region stays', async () => {
        const { bridge, push } = makeBridge(SIGNED_IN);
        let failRead: (() => void) | null = null;
        bridge.firebaseBackupStatus.mockImplementationOnce(
            () =>
                new Promise<FirebaseBackupStatus>((_resolve, reject) => {
                    failRead = () => reject(new Error('ipc closed'));
                })
        );
        await mount(bridge);
        push(SIGNED_IN);
        await settle();
        await click('send-now');
        const live = find('live');
        expect(find('done')?.textContent).toContain(`${KEY}SENT`);
        (failRead as (() => void) | null)?.();
        await settle();
        expect(find('error')?.textContent).toContain(`${KEY}ERROR_UNKNOWN`);
        expect(find('done')).toBeNull();
        expect(find('live')).not.toBeNull();
        expect(find('live')).toBe(live);
    });

    // 3R-FIREBASE-BOUTONS-VIOLETS (Hugo, 7 Dec 2026 at 03:14: « 1oui »):
    // « Se connecter » and « Restaurer depuis Firebase » the violet filled
    // button of « Envoyer maintenant »; « Se déconnecter » stays red.
    it('« Se connecter » and « Restaurer depuis Firebase » look like « Envoyer maintenant »; « Se déconnecter » red', async () => {
        const kinds = [
            'mat-mdc-unelevated-button',
            'mat-mdc-outlined-button',
            'mat-mdc-raised-button',
            'mat-tonal-button',
            'mat-mdc-button',
        ];
        const paints = ['settings-primary-button', 'app-destructive-button'];
        const kind = (button: HTMLElement): string =>
            kinds.filter((name) => button.classList.contains(name)).join(' ');
        const paint = (button: HTMLElement): string =>
            paints.filter((name) => button.classList.contains(name)).join(' ');
        const { bridge, push } = makeBridge(SIGNED_IN);
        await mount(bridge);
        const sendButton = find('send-now') as HTMLElement;
        const restoreButton = find('restore') as HTMLElement;
        const disconnectButton = find('sign-out') as HTMLElement;
        // What the others copy: the violet filled button.
        expect(kind(sendButton)).toContain('mat-mdc-unelevated-button');
        expect(paint(sendButton)).toBe('settings-primary-button');
        const send = {
            color: sendButton.getAttribute('color'),
            kind: kind(sendButton),
            paint: paint(sendButton),
        };
        expect(restoreButton.getAttribute('color')).toBe(send.color);
        expect(kind(restoreButton)).toBe(send.kind);
        expect(paint(restoreButton)).toBe(send.paint);
        expect(
            disconnectButton.getAttribute('color') ?? disconnectButton.className
        ).toMatch(/warn|danger|red/);
        // Signed out: « Se connecter », under the fields, the same violet.
        push(status());
        await settle();
        const signInButton = find('sign-in') as HTMLElement;
        expect(signInButton.getAttribute('color')).toBe(send.color);
        expect(kind(signInButton)).toBe(send.kind);
        expect(paint(signInButton)).toBe(send.paint);
    });

    it('« Se déconnecter » asks first, in the app dialog, in red: « Annuler » signs nothing out; asked again and confirmed, it signs out once', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        const disconnect = bridge.firebaseBackupDisconnect;
        await mount(bridge);
        await click('sign-out');
        expect(openConfirmDialog).toHaveBeenCalledTimes(1);
        expect(confirmations[0]).toEqual(
            expect.objectContaining({
                title: `${KEY}SIGN_OUT_CONFIRM_TITLE`,
                message: `${KEY}SIGN_OUT_CONFIRM`,
                confirmLabel: `${KEY}SIGN_OUT`,
                tone: 'destructive',
            })
        );
        // « Annuler » closes the dialog without its onConfirm.
        expect(disconnect).not.toHaveBeenCalled();
        expect(find('send-now')).not.toBeNull();
        expect(find('done')).toBeNull();
        // Then asked again and confirmed: one sign-out, and its message.
        await click('sign-out');
        expect(openConfirmDialog).toHaveBeenCalledTimes(2);
        await confirmSignOut();
        expect(disconnect).toHaveBeenCalledTimes(1);
        expect(find('done')?.textContent).toContain(`${KEY}SIGNED_OUT`);
    });

    it('« Se déconnecter »: the English question names the gesture as the card does', () => {
        const texts = i18nText('en');
        expect(texts.SETTINGS.FIREBASE_BACKUP.SIGN_OUT_CONFIRM).toBe(
            "This PC's key will be erased: you'll need your Firebase password to sign in again."
        );
        expect(texts.SETTINGS.FIREBASE_BACKUP.STATE_NEEDS_SIGN_IN).toBe(
            'Sign in again'
        );
    });

    it('« Se déconnecter » clicked twice fast, then confirmed twice: one dialog, one sign-out', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        let opened: (() => void) | null = null;
        // The dialog loads on demand: the second click lands before it opens.
        openConfirmDialog.mockImplementation((data: ConfirmDialogData) => {
            confirmations.push(data);
            return new Promise<void>((resolve) => {
                opened = resolve;
            });
        });
        await mount(bridge);
        const button = find('sign-out') as HTMLButtonElement;
        button.click();
        button.click();
        fixture.detectChanges();
        expect(openConfirmDialog).toHaveBeenCalledTimes(1);
        expect(button.disabled).toBe(true);
        (opened as (() => void) | null)?.();
        await settle();
        expect(button.disabled).toBe(false);
        confirmations[0].onConfirm();
        confirmations[0].onConfirm();
        await settle();
        expect(bridge.firebaseBackupDisconnect).toHaveBeenCalledTimes(1);
        expect(find('done')?.textContent).toContain(`${KEY}SIGNED_OUT`);
    });

    it('« Se déconnecter »: a dialog that cannot open signs nothing out, and the button works again', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        // The real service logs a failed chunk load and opens nothing.
        openConfirmDialog.mockImplementationOnce(() => Promise.resolve());
        await mount(bridge);
        await click('sign-out');
        expect(openConfirmDialog).toHaveBeenCalledTimes(1);
        expect(confirmations).toHaveLength(0);
        expect(bridge.firebaseBackupDisconnect).not.toHaveBeenCalled();
        expect((find('sign-out') as HTMLButtonElement).disabled).toBe(false);
        await click('sign-out');
        expect(openConfirmDialog).toHaveBeenCalledTimes(2);
        expect(confirmations).toHaveLength(1);
    });

    it('« Se déconnecter »: a dialog that throws while opening gives the button back', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        // The real service catches a failed chunk load (above), but its
        // dialog.open() runs outside that try: it can still throw.
        openConfirmDialog.mockImplementationOnce(() =>
            Promise.reject(new Error('dialog open'))
        );
        await mount(bridge);
        // askSignOut() itself: its rejection is kept (a click would lose it).
        await expect(fixture.componentInstance.askSignOut()).rejects.toThrow(
            'dialog open'
        );
        fixture.detectChanges();
        expect(fixture.componentInstance.askingSignOut()).toBe(false);
        expect((find('sign-out') as HTMLButtonElement).disabled).toBe(false);
        expect(confirmations).toHaveLength(0);
        expect(bridge.firebaseBackupDisconnect).not.toHaveBeenCalled();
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
        for (const lang of ['fr', 'en'] as const) {
            const texts = i18nText(lang);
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
        // Its « Restaurer » violet filled, like the button that asks.
        expect(find('restore-yes')?.classList).toContain(
            'settings-primary-button'
        );
        expect(find('restore-yes')?.classList).toContain(
            'mat-mdc-unelevated-button'
        );
        expect(find('restore-no')?.classList).not.toContain(
            'settings-primary-button'
        );
        expect(find('restore-no')?.classList).toContain(
            'mat-mdc-outlined-button'
        );
        expect(bridge.firebaseBackupRestore).not.toHaveBeenCalled();
        expect(find('restore-confirm')?.textContent).toContain(
            `${KEY}RESTORE_CONFIRM`
        );
        // C375 B: the question reads in the card, right under the head that holds its button.
        expect(card().contains(find('restore-confirm'))).toBe(true);
        expect(find('card-head')?.nextElementSibling).toBe(
            find('restore-confirm')
        );
        await click('restore-no');
        expect(document.activeElement).toBe(find('restore'));
        expect(find('restore-confirm')).toBeNull();
        expect(bridge.firebaseBackupRestore).not.toHaveBeenCalled();
        await click('restore');
        await click('restore-yes');
        expect(bridge.firebaseBackupRestore).toHaveBeenCalledTimes(1);
        expect(find('restore-confirm')).toBeNull();
        expect(find('done')?.textContent).toContain(`${KEY}RESTORED`);
    });

    it('« Se déconnecter » closes the « Restaurer ? » question: one question at a time', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        await click('restore');
        expect(find('restore-confirm')).not.toBeNull();
        await click('sign-out');
        expect(find('restore-confirm')).toBeNull();
        await confirmSignOut();
        expect(bridge.firebaseBackupDisconnect).toHaveBeenCalledTimes(1);
        expect(find('restore-confirm')).toBeNull();
        expect(bridge.firebaseBackupRestore).not.toHaveBeenCalled();
    });

    it('while the sign-out dialog loads, « Restaurer depuis Firebase » and « Envoyer maintenant » are greyed, askRestore() and sendNow() are dropped, never replayed once it opens', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        let opened: (() => void) | null = null;
        // The dialog loads on demand: no « Restaurer ? » question under it.
        openConfirmDialog.mockImplementationOnce((data: ConfirmDialogData) => {
            confirmations.push(data);
            return new Promise<void>((resolve) => {
                opened = resolve;
            });
        });
        await mount(bridge);
        (find('sign-out') as HTMLButtonElement).click();
        fixture.detectChanges();
        expect((find('restore') as HTMLButtonElement).disabled).toBe(true);
        expect((find('send-now') as HTMLButtonElement).disabled).toBe(true);
        // Greyed (above); each method drops the call too.
        fixture.componentInstance.askRestore();
        fixture.detectChanges();
        expect(find('restore-confirm')).toBeNull();
        await fixture.componentInstance.sendNow();
        expect(bridge.firebaseBackupSendNow).not.toHaveBeenCalled();
        (opened as (() => void) | null)?.();
        await settle();
        expect((find('restore') as HTMLButtonElement).disabled).toBe(false);
        expect((find('send-now') as HTMLButtonElement).disabled).toBe(false);
        expect(bridge.firebaseBackupRestore).not.toHaveBeenCalled();
        expect(bridge.firebaseBackupSendNow).not.toHaveBeenCalled();
    });

    it.each(['needs-sign-in', 'needs-backup-key'] as const)(
        'the « Restaurer ? » question closes when the card shows %s, its focus goes to the password, and it never comes back by itself',
        async (state) => {
            const { bridge, push } = makeBridge(SIGNED_IN);
            await mount(bridge);
            await click('restore');
            expect(find('restore-confirm')).not.toBeNull();
            push({ ...SIGNED_IN, state });
            await settle();
            expect(find('restore-confirm')).toBeNull();
            expect(document.activeElement).toBe(find('password'));
            push(SIGNED_IN);
            await settle();
            expect(find('restore')).not.toBeNull();
            expect(find('restore-confirm')).toBeNull();
            expect(bridge.firebaseBackupRestore).not.toHaveBeenCalled();
        }
    );

    it('the fields back with no « Restaurer ? » question open: no focus taken', async () => {
        const { bridge, push } = makeBridge(SIGNED_IN);
        await mount(bridge);
        push({ ...SIGNED_IN, state: 'needs-sign-in' });
        await settle();
        expect(find('password')).not.toBeNull();
        expect(document.activeElement).toBe(document.body);
    });

    it('the « Restaurer ? » question closed by a status, the focus elsewhere: the password never takes it', async () => {
        const { bridge, push } = makeBridge(SIGNED_IN);
        await mount(bridge);
        await click('restore');
        expect(document.activeElement).toBe(find('restore-no'));
        const elsewhere = document.createElement('input');
        document.body.appendChild(elsewhere);
        try {
            elsewhere.focus();
            push({ ...SIGNED_IN, state: 'needs-sign-in' });
            await settle();
            expect(find('restore-confirm')).toBeNull();
            expect(find('password')).not.toBeNull();
            expect(document.activeElement).toBe(elsewhere);
        } finally {
            elsewhere.remove();
        }
    });

    it('the « Restaurer ? » question open, a send going on, a status brings the fields: the password takes the focus once the send ends', async () => {
        const { bridge, push } = makeBridge(SIGNED_IN);
        const toSignIn = { ...SIGNED_IN, state: 'needs-sign-in' as const };
        let finish: (() => void) | null = null;
        bridge.firebaseBackupSendNow.mockImplementationOnce(
            () =>
                new Promise<FirebaseBackupAnswer>((resolve) => {
                    finish = () =>
                        resolve(answer(false, 'signed-out', toSignIn));
                })
        );
        await mount(bridge);
        await click('restore');
        await click('send-now');
        push(toSignIn);
        await settle();
        // A 2nd status, the same send: nothing more.
        push(toSignIn);
        await settle();
        expect(find('restore-confirm')).toBeNull();
        expect((find('password') as HTMLInputElement).disabled).toBe(true);
        // Greyed: no focus yet, it waits for the end of the send.
        expect(document.activeElement).toBe(document.body);
        const focus = jest.spyOn(find('password') as HTMLElement, 'focus');
        (finish as (() => void) | null)?.();
        await settle();
        expect(document.activeElement).toBe(find('password'));
        expect(fixture.componentInstance.error()).toBe('signed-out');
        // Its error shown once, after the focus: the error stays in view.
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
        expect(scrollIntoView.mock.contexts[0]).toBe(find('error'));
        expect(focus).toHaveBeenCalledTimes(1);
        const [scrolledAt] = scrollIntoView.mock.invocationCallOrder;
        expect(focus.mock.invocationCallOrder[0]).toBeLessThan(scrolledAt);
    });

    it('the « Restaurer ? » question open, a send going on, a status brings the fields, the focus elsewhere: the password never takes it, even once the send ends', async () => {
        const { bridge, push } = makeBridge(SIGNED_IN);
        const toSignIn = { ...SIGNED_IN, state: 'needs-sign-in' as const };
        let finish: (() => void) | null = null;
        bridge.firebaseBackupSendNow.mockImplementationOnce(
            () =>
                new Promise<FirebaseBackupAnswer>((resolve) => {
                    finish = () =>
                        resolve(answer(false, 'signed-out', toSignIn));
                })
        );
        await mount(bridge);
        await click('restore');
        await click('send-now');
        const elsewhere = document.createElement('input');
        document.body.appendChild(elsewhere);
        try {
            elsewhere.focus();
            push(toSignIn);
            await settle();
            expect(find('restore-confirm')).toBeNull();
            expect(document.activeElement).toBe(elsewhere);
            (finish as (() => void) | null)?.();
            await settle();
            expect(document.activeElement).toBe(elsewhere);
            expect(fixture.componentInstance.error()).toBe('signed-out');
        } finally {
            elsewhere.remove();
        }
    });

    it('« Annuler » while a send goes on, then a status brings the fields: the password takes the focus once the send ends', async () => {
        const { bridge, push } = makeBridge(SIGNED_IN);
        const toSignIn = { ...SIGNED_IN, state: 'needs-sign-in' as const };
        let finish: (() => void) | null = null;
        bridge.firebaseBackupSendNow.mockImplementationOnce(
            () =>
                new Promise<FirebaseBackupAnswer>((resolve) => {
                    finish = () =>
                        resolve(answer(false, 'signed-out', toSignIn));
                })
        );
        await mount(bridge);
        await click('restore');
        await click('send-now');
        await click('restore-no');
        expect(document.activeElement).toBe(document.body);
        push(toSignIn);
        await settle();
        (finish as (() => void) | null)?.();
        await settle();
        expect(find('restore')).toBeNull();
        expect(document.activeElement).toBe(find('password'));
    });

    it('the « Restaurer ? » question never shows with the fields, even for a status set without show()', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        await click('restore');
        expect(find('restore-confirm')).not.toBeNull();
        fixture.componentInstance.status.set({
            ...SIGNED_IN,
            state: 'needs-sign-in',
        });
        fixture.detectChanges();
        expect(find('password')).not.toBeNull();
        expect(find('restore-confirm')).toBeNull();
    });

    it('« Restaurer » of the question is dropped while a send goes on, the question stays; once it ends, one click restores once', async () => {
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
        await click('restore');
        await click('send-now');
        expect((find('restore-yes') as HTMLButtonElement).disabled).toBe(true);
        void fixture.componentInstance.confirmRestore();
        fixture.detectChanges();
        expect(find('restore-confirm')).not.toBeNull();
        expect(bridge.firebaseBackupRestore).not.toHaveBeenCalled();
        (finish as (() => void) | null)?.();
        await settle();
        expect(bridge.firebaseBackupRestore).not.toHaveBeenCalled();
        expect(find('restore-confirm')).not.toBeNull();
        expect((find('restore-yes') as HTMLButtonElement).disabled).toBe(false);
        await click('restore-yes');
        expect(bridge.firebaseBackupRestore).toHaveBeenCalledTimes(1);
    });

    it('« Se déconnecter » while a send goes on: nothing asked, the « Restaurer ? » question stays', async () => {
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
        await click('restore');
        await click('send-now');
        expect((find('sign-out') as HTMLButtonElement).disabled).toBe(true);
        // The button is greyed; the method itself must drop the call too.
        await fixture.componentInstance.askSignOut();
        fixture.detectChanges();
        expect(openConfirmDialog).not.toHaveBeenCalled();
        expect(fixture.componentInstance.askingSignOut()).toBe(false);
        expect(find('restore-confirm')).not.toBeNull();
        (finish as (() => void) | null)?.();
        await settle();
        expect(find('restore-confirm')).not.toBeNull();
        expect(bridge.firebaseBackupRestore).not.toHaveBeenCalled();
    });

    it('« Restaurer depuis Firebase » while a send goes on: greyed, and the method drops the call too', async () => {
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
        await click('send-now');
        expect((find('restore') as HTMLButtonElement).disabled).toBe(true);
        fixture.componentInstance.askRestore();
        fixture.detectChanges();
        expect(find('restore-confirm')).toBeNull();
        (finish as (() => void) | null)?.();
        await settle();
        expect(find('restore-confirm')).toBeNull();
        expect(bridge.firebaseBackupRestore).not.toHaveBeenCalled();
    });

    it('the « Restaurer ? » question has a name, takes the focus on « Annuler », and Échap closes it', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        await click('restore');
        expect(find('restore-confirm')?.getAttribute('aria-labelledby')).toBe(
            'firebase-restore-confirm-text'
        );
        expect(find('restore-confirm')?.getAttribute('role')).toBe(
            'alertdialog'
        );
        expect(
            el().querySelector('#firebase-restore-confirm-text')?.textContent
        ).toContain(`${KEY}RESTORE_CONFIRM`);
        expect(document.activeElement).toBe(find('restore-no'));
        // Échap from « Annuler », where the focus is: it belongs to the
        // question, the Settings' Back (settings-navigation.facade.ts) must not run.
        const escape = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        find('restore-no')?.dispatchEvent(escape);
        expect(escape.defaultPrevented).toBe(true);
        await settle();
        expect(find('restore-confirm')).toBeNull();
        expect(document.activeElement).toBe(find('restore'));
        expect(bridge.firebaseBackupRestore).not.toHaveBeenCalled();
        // A 2nd Échap, from « Restaurer depuis Firebase »: no question any
        // more, and the card leaves the key free (its only Échap is on the
        // question), so the Settings' Back, which on a plain button skips
        // only a taken Échap (settings-navigation.facade.ts), runs, as
        // everywhere.
        const again = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        find('restore')?.dispatchEvent(again);
        expect(again.defaultPrevented).toBe(false);
    });

    it('« Annuler » or Échap while a send goes on: the focus goes back to « Restaurer depuis Firebase » once it ends, once only, never taken from elsewhere', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        let finish: (() => void) | null = null;
        bridge.firebaseBackupSendNow.mockImplementation(
            () =>
                new Promise<FirebaseBackupAnswer>((resolve) => {
                    finish = () =>
                        resolve({ ok: true, error: null, status: SIGNED_IN });
                })
        );
        await mount(bridge);
        await click('restore');
        await click('send-now');
        expect(document.activeElement).toBe(find('restore-no'));
        await click('restore-no');
        expect(find('restore-confirm')).toBeNull();
        expect(document.activeElement).toBe(document.body);
        expect((find('restore') as HTMLButtonElement).disabled).toBe(true);
        (finish as (() => void) | null)?.();
        await settle();
        expect(document.activeElement).toBe(find('restore'));
        // The flag is spent: a later send, the focus on the page, takes nothing.
        (find('restore') as HTMLButtonElement).blur();
        await click('send-now');
        (finish as (() => void) | null)?.();
        await settle();
        expect(document.activeElement).toBe(document.body);
        // Again, but the focus moved elsewhere meanwhile: it stays there.
        await click('restore');
        await click('send-now');
        expect(bridge.firebaseBackupSendNow).toHaveBeenCalledTimes(3);
        await click('restore-no');
        expect((find('restore') as HTMLButtonElement).disabled).toBe(true);
        expect(document.activeElement).toBe(document.body);
        const elsewhere = document.createElement('input');
        document.body.appendChild(elsewhere);
        try {
            elsewhere.focus();
            (finish as (() => void) | null)?.();
            await settle();
            expect(document.activeElement).toBe(elsewhere);
        } finally {
            elsewhere.remove();
        }
        // Échap instead of « Annuler », a send going on: the same.
        await click('restore');
        await click('send-now');
        expect(bridge.firebaseBackupSendNow).toHaveBeenCalledTimes(4);
        const escape = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        find('restore-no')?.dispatchEvent(escape);
        await settle();
        expect(escape.defaultPrevented).toBe(true);
        expect(find('restore-confirm')).toBeNull();
        expect(document.activeElement).toBe(document.body);
        (finish as (() => void) | null)?.();
        await settle();
        expect(document.activeElement).toBe(find('restore'));
    });

    it('« Annuler » while a send goes on, and the send ends « à reconnecter »: the fields back, the password focused, its error shown once', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        let finish: (() => void) | null = null;
        bridge.firebaseBackupSendNow.mockImplementationOnce(
            () =>
                new Promise<FirebaseBackupAnswer>((resolve) => {
                    finish = () =>
                        resolve({
                            ok: false,
                            error: 'signed-out',
                            status: { ...SIGNED_IN, state: 'needs-sign-in' },
                        });
                })
        );
        await mount(bridge);
        await click('restore');
        await click('send-now');
        expect(document.activeElement).toBe(find('restore-no'));
        await click('restore-no');
        expect(document.activeElement).toBe(document.body);
        (finish as (() => void) | null)?.();
        await settle();
        expect(find('restore')).toBeNull();
        expect(find('password')).not.toBeNull();
        // « Restaurer » is gone: the focus it waited for goes to the
        // password, as when a status brings the fields during the send.
        expect(document.activeElement).toBe(find('password'));
        // The fields open: the error is shown, once.
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
        expect(scrollIntoView.mock.contexts[0]).toBe(find('error'));
        expect(fixture.componentInstance.error()).toBe('signed-out');
    });

    it('« Annuler » while a send goes on, then the card is gone: the send ends without an error, nothing focused', async () => {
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
        await click('restore');
        // sendNow() itself: its promise is kept (a click would lose it).
        const sending = fixture.componentInstance.sendNow();
        expect(bridge.firebaseBackupSendNow).toHaveBeenCalledTimes(1);
        await click('restore-no');
        expect((find('restore') as HTMLButtonElement).disabled).toBe(true);
        const focus = jest.spyOn(HTMLElement.prototype, 'focus');
        try {
            fixture.destroy();
            (finish as (() => void) | null)?.();
            await expect(sending).resolves.toBeUndefined();
            expect(fixture.componentInstance.error()).toBeNull();
            expect(fixture.componentInstance.done()).toBe(`${KEY}SENT`);
            expect(document.activeElement).toBe(document.body);
            expect(focus).not.toHaveBeenCalled();
        } finally {
            focus.mockRestore();
        }
    });

    it('« Se déconnecter »: the fields come back, filled with the e-mail', async () => {
        const { bridge } = makeBridge(SIGNED_IN);
        await mount(bridge);
        await click('sign-out');
        expect(bridge.firebaseBackupDisconnect).not.toHaveBeenCalled();
        await confirmSignOut();
        expect(bridge.firebaseBackupDisconnect).toHaveBeenCalledTimes(1);
        expect(find('send-now')).toBeNull();
        expect(find('restore')).toBeNull();
        expect((find('email-field') as HTMLInputElement).value).toBe(
            'hugo@example.test'
        );
        expect(find('done')?.textContent).toContain(`${KEY}SIGNED_OUT`);
    });

    it.each([
        ['refused', () => answer(false, 'busy', SIGNED_IN), 'ERROR_BUSY'],
        [
            'ipc closed',
            () => Promise.reject(new Error('ipc closed')),
            'ERROR_UNKNOWN',
        ],
    ] as const)(
        '« Se déconnecter » confirmed but %s: the error in the card, still signed in, the button back; asked again, it signs out and the error leaves',
        async (_name, failing, errorKey) => {
            const { bridge } = makeBridge(SIGNED_IN);
            bridge.firebaseBackupDisconnect.mockImplementationOnce(failing);
            await mount(bridge);
            await click('sign-out');
            await confirmSignOut();
            expect(bridge.firebaseBackupDisconnect).toHaveBeenCalledTimes(1);
            expect(find('error')?.textContent).toContain(`${KEY}${errorKey}`);
            expect(card().contains(find('error'))).toBe(true);
            expect(find('done')).toBeNull();
            expect(find('send-now')).not.toBeNull();
            expect(find('restore')).not.toBeNull();
            expect((find('restore') as HTMLButtonElement).disabled).toBe(false);
            expect(find('email-field')).toBeNull();
            expect((find('sign-out') as HTMLButtonElement).disabled).toBe(
                false
            );
            // Again: the dialog opens again, the sign-out goes through, the old error leaves.
            await click('sign-out');
            expect(openConfirmDialog).toHaveBeenCalledTimes(2);
            await confirmSignOut();
            expect(bridge.firebaseBackupDisconnect).toHaveBeenCalledTimes(2);
            expect(find('error')).toBeNull();
            expect(find('done')?.textContent).toContain(`${KEY}SIGNED_OUT`);
            expect(find('send-now')).toBeNull();
            expect(find('restore')).toBeNull();
            expect((find('email-field') as HTMLInputElement).value).toBe(
                'hugo@example.test'
            );
        }
    );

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
        // While it sends, the card's three buttons wait.
        fixture.detectChanges();
        for (const id of ['send-now', 'restore', 'sign-out'])
            expect({
                id,
                disabled: (find(id) as HTMLButtonElement).disabled,
            }).toEqual({ id, disabled: true });
        (finish as (() => void) | null)?.();
        await settle();
        expect(bridge.firebaseBackupSendNow).toHaveBeenCalledTimes(1);
        // The send done, the three buttons come back.
        for (const id of ['send-now', 'restore', 'sign-out'])
            expect({
                id,
                disabled: (find(id) as HTMLButtonElement).disabled,
            }).toEqual({ id, disabled: false });
        expect((find('sign-out') as HTMLButtonElement).disabled).toBe(false);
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

    it('a sign-in that fails once the card is gone: nothing thrown, nothing scrolled', async () => {
        const { bridge } = makeBridge(status());
        let fail: (() => void) | null = null;
        bridge.firebaseBackupConnect.mockImplementationOnce(
            () =>
                new Promise<FirebaseBackupAnswer>((resolve) => {
                    fail = () =>
                        resolve({
                            ok: false,
                            error: 'wrong-credentials',
                            status: status(),
                        });
                })
        );
        await mount(bridge);
        const signingIn = fixture.componentInstance.connect(false);
        expect(bridge.firebaseBackupConnect).toHaveBeenCalledTimes(1);
        fixture.destroy();
        (fail as (() => void) | null)?.();
        await expect(signingIn).resolves.toBeUndefined();
        // The refused answer's own code: nothing threw on its way (the
        // `catch` would have made it 'unknown').
        expect(fixture.componentInstance.error()).toBe('wrong-credentials');
        // Past every timer and render: still nothing scrolled.
        await new Promise((resolve) => setTimeout(resolve, 0));
        TestBed.inject(ApplicationRef).tick();
        expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it('a sign-in whose call breaks once the card is gone: nothing thrown, nothing scrolled', async () => {
        const { bridge } = makeBridge(status());
        let breakIt: (() => void) | null = null;
        bridge.firebaseBackupConnect.mockImplementationOnce(
            () =>
                new Promise<FirebaseBackupAnswer>((_resolve, reject) => {
                    breakIt = () => reject(new Error('ipc closed'));
                })
        );
        await mount(bridge);
        const signingIn = fixture.componentInstance.connect(false);
        expect(bridge.firebaseBackupConnect).toHaveBeenCalledTimes(1);
        fixture.destroy();
        (breakIt as (() => void) | null)?.();
        await expect(signingIn).resolves.toBeUndefined();
        expect(fixture.componentInstance.error()).toBe('unknown');
        await new Promise((resolve) => setTimeout(resolve, 0));
        TestBed.inject(ApplicationRef).tick();
        expect(scrollIntoView).not.toHaveBeenCalled();
    });
});
