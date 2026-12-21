import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { AccountFullSheet } from './account-full';
import {
    ACCOUNT_FULL_BACKDROP,
    ACCOUNT_FULL_PANEL,
    accountFullDialogConfig,
    AccountFullSheetComponent,
} from './account-full-sheet.component';

// The words of `notes/maquettes-validees/compte-plein.html`, in « tu » (Hugo, 20 Nov 2026 14:08).
const FR = {
    CANCEL: 'Annuler',
    XTREAM: {
        ACCOUNT_FULL: {
            LABEL: 'Compte plein',
            YOUR_DOWNLOAD: 'Ton téléchargement',
            HOLDS_A_PLACE: 'occupe une place :',
            IN_USE_ON: 'Ce compte est déjà utilisé sur',
            ANOTHER_DEVICE: 'un autre appareil',
            YOUR_PHONE: 'ton téléphone',
            YOUR_PC: 'ton PC',
            IN_USE_END: '.',
            START_ANYWAY: 'Lancer quand même',
        },
    },
};

function render(sheet: AccountFullSheet) {
    const close = jest.fn();
    TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot(), AccountFullSheetComponent],
        providers: [
            { provide: MAT_DIALOG_DATA, useValue: sheet },
            { provide: MatDialogRef, useValue: { close } },
        ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('fr', FR);
    translate.use('fr');
    const fixture = TestBed.createComponent(AccountFullSheetComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const text = (selector: string) =>
        (root.querySelector(selector)?.textContent ?? '')
            .replace(/\s+/gu, ' ')
            .trim();
    return { root, close, text };
}

describe('AccountFullSheetComponent (compte-plein.html, Hugo 17 Nov 2026 13:22)', () => {
    it('names this app’s download with its small image, then the two buttons, nothing else', () => {
        const { root, text } = render({
            kind: 'download',
            title: "L'Hiver à Ouessant",
            image: 'http://img.example/hiver.jpg',
        });
        expect(text('.account-full-sheet__label')).toBe('Compte plein');
        expect(text('.account-full-sheet__phrase')).toBe(
            'Ton téléchargement occupe une place :'
        );
        expect(text('.account-full-sheet__phrase b')).toBe(
            'Ton téléchargement'
        );
        expect(text('[data-test-id="account-full-title"]')).toBe(
            "L'Hiver à Ouessant"
        );
        const image = root.querySelector('img.account-full-sheet__image');
        expect(image?.getAttribute('src')).toBe('http://img.example/hiver.jpg');
        expect(image?.getAttribute('alt')).toBe('');
        expect(
            [...root.querySelectorAll('button')].map((b) =>
                (b.textContent ?? '').trim()
            )
        ).toEqual(['Lancer quand même', 'Annuler']);
        // « rien d'autre » : the label, one sentence, one line, two buttons.
        expect(root.querySelectorAll('p')).toHaveLength(1);
        expect(
            root.querySelectorAll('.account-full-sheet__place')
        ).toHaveLength(1);
    });

    it('keeps the image’s place without a poster', () => {
        const { root } = render({
            kind: 'download',
            title: 'Sans image',
            image: null,
        });
        expect(root.querySelector('img')).toBeNull();
        expect(
            root.querySelector('.account-full-sheet__image--none')
        ).not.toBeNull();
    });

    it('says another device, without a title nor an image', () => {
        const { root, text } = render({ kind: 'other-device' });
        expect(text('.account-full-sheet__phrase')).toBe(
            'Ce compte est déjà utilisé sur un autre appareil.'
        );
        expect(text('.account-full-sheet__phrase b')).toBe('un autre appareil');
        expect(root.querySelector('.account-full-sheet__places')).toBeNull();
        expect(root.querySelector('img')).toBeNull();
    });

    // 4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1 (C560 point 1 B).
    it('says « ton téléphone » when Hugo’s phone holds the place, in the same one line', () => {
        const { root, text } = render({ kind: 'phone' });
        expect(text('.account-full-sheet__phrase')).toBe(
            'Ce compte est déjà utilisé sur ton téléphone.'
        );
        expect(text('.account-full-sheet__phrase b')).toBe('ton téléphone');
        expect(root.querySelectorAll('p')).toHaveLength(1);
        expect(root.querySelector('.account-full-sheet__places')).toBeNull();
        expect(root.querySelector('img')).toBeNull();
    });

    it('says « ton PC » on the phone when its PC holds the place, in the same one line', () => {
        const { root, text } = render({ kind: 'pc' });
        expect(text('.account-full-sheet__phrase')).toBe(
            'Ce compte est déjà utilisé sur ton PC.'
        );
        expect(text('.account-full-sheet__phrase b')).toBe('ton PC');
        expect(root.querySelectorAll('p')).toHaveLength(1);
        expect(root.querySelector('img')).toBeNull();
    });

    it('closes with true to start anyway, false to cancel', () => {
        const { root, close } = render({ kind: 'other-device' });
        (
            root.querySelector(
                '[data-test-id="account-full-start"]'
            ) as HTMLButtonElement
        ).click();
        expect(close).toHaveBeenLastCalledWith(true);
        (
            root.querySelector(
                '[data-test-id="account-full-cancel"]'
            ) as HTMLButtonElement
        ).click();
        expect(close).toHaveBeenLastCalledWith(false);
    });

    // Hugo, 27 Nov 2026 at 02:24: « le carré est trop grand […] trop d'espace à
    // droite » — as wide as what it holds, 640 px at most.
    it('opens as an alert dialog as wide as its content, 640 px at most, over the dimmed page', () => {
        const sheet: AccountFullSheet = { kind: 'other-device' };
        expect(accountFullDialogConfig(sheet)).toMatchObject({
            data: sheet,
            panelClass: ACCOUNT_FULL_PANEL,
            backdropClass: ACCOUNT_FULL_BACKDROP,
            width: 'fit-content',
            maxWidth: 'min(640px, calc(100vw - 32px))',
            role: 'alertdialog',
            ariaLabelledBy: 'account-full-label',
            ariaDescribedBy: 'account-full-phrase',
        });
    });

    // 3R-TEL-COMPTE-PLEIN-ANNULER-DEPASSE-F5 (19 Dec 2026): at 390 px,
    // « Annuler » ran out of the sheet and of the screen. Compiled from the
    // real stylesheet; the real widths are measured by the phone's e2e.
    it('puts the two buttons one under the other on a phone held upright, side by side elsewhere', () => {
        const root = process.cwd();
        const { compile } = createRequire(
            resolve(root, 'node_modules/@angular/build/package.json')
        )('sass') as { compile(path: string): { css: string } };
        const css = compile(
            resolve(
                root,
                'libs/portal/xtream/feature/src/lib/account-full/account-full-sheet.component.scss'
            )
        ).css.replace(/\s+/g, ' ');
        const [everywhere, phone] = css.split('@media (max-width: 480px) {');
        expect(phone).toContain(
            '.account-full-sheet__buttons { flex-direction: column; align-items: stretch; }'
        );
        expect(phone).toContain(
            '.account-full-sheet__pill { justify-content: center; }'
        );
        expect(everywhere).toContain('.account-full-sheet__buttons {');
        expect(everywhere).not.toContain('flex-direction: column; align-items');
    });
});
