import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import type {
    AccountTakeoverPreview,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { AccountTakeoverDialogComponent } from './account-takeover-dialog.component';

const FR = JSON.parse(
    readFileSync(
        join(
            __dirname,
            '../../../../../../../apps/web/src/assets/i18n/fr.json'
        ),
        'utf8'
    )
);

const account = (_id: string, title: string) =>
    ({ _id, title }) as PlaylistMeta;
const TO = account('new', 'Neuf');
const OLD = account('old', 'Ancien');
const OLDER = account('older', 'Plus ancien');

const title = (xtreamId: number, name: string) => ({
    type: 'movie' as const,
    xtreamId,
    title: name,
    posterUrl: null,
});
const candidate = (xtreamId: number, name: string, category: string) => ({
    ...title(xtreamId, name),
    category,
});
const NOTHING: AccountTakeoverPreview = {
    found: [],
    doubtful: [],
    missing: [],
};
const PREVIEW: AccountTakeoverPreview = {
    found: [title(11, 'Heat (1995)')],
    doubtful: [
        {
            ...title(16, 'Alien (1979)'),
            candidates: [
                candidate(506, 'Alien (1979)', 'Films'),
                candidate(507, 'Alien (1979)', 'Action'),
            ],
        },
        {
            ...title(14, 'Vertigo'),
            candidates: [candidate(504, 'Vertigo', 'Films')],
        },
    ],
    missing: [title(15, 'Nulle Part (2001)')],
};

/** Text as read: spaces folded. */
const read = (element: Element | null | undefined) =>
    (element?.textContent ?? '').replace(/\s+/gu, ' ').trim();

describe('AccountTakeoverDialogComponent (idea 159)', () => {
    const preview = jest.fn();
    const apply = jest.fn();
    const dialog = { close: jest.fn(), disableClose: false };
    const snackBar = { open: jest.fn() };
    const before = window.electron;
    let fixture: ComponentFixture<AccountTakeoverDialogComponent>;
    let box: HTMLElement;

    beforeEach(() => {
        jest.resetAllMocks();
        dialog.disableClose = false;
        preview.mockResolvedValue(PREVIEW);
        apply.mockResolvedValue({ success: true });
        Object.assign(window, {
            electron: {
                dbPreviewAccountTakeover: preview,
                dbApplyAccountTakeover: apply,
            },
        });
    });

    afterEach(() => Object.assign(window, { electron: before }));

    const settle = async () => {
        await fixture.whenStable();
        fixture.detectChanges();
    };
    async function open(
        from: readonly PlaylistMeta[] = [OLD],
        more: object = {}
    ) {
        TestBed.configureTestingModule({
            imports: [
                AccountTakeoverDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: { to: TO, from, ...more },
                },
                { provide: MatDialogRef, useValue: dialog },
            ],
        }).overrideProvider(MatSnackBar, { useValue: snackBar });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
        fixture = TestBed.createComponent(AccountTakeoverDialogComponent);
        box = fixture.nativeElement;
        fixture.detectChanges();
    }
    const get = (id: string, root: ParentNode = box) =>
        root.querySelector<HTMLButtonElement>(`[data-test-id="${id}"]`);
    const all = (id: string, root: ParentNode = box) =>
        Array.from(
            root.querySelectorAll<HTMLButtonElement>(`[data-test-id="${id}"]`)
        );
    const take = () => get('takeover-take') as HTMLButtonElement;

    it('says it searches, then shows what is to check, what is not there and what was found, with no figure', async () => {
        await open();
        expect(preview).toHaveBeenCalledWith('old', 'new');
        expect(read(box)).toContain('Recherche de tes titres…');
        expect(take().disabled).toBe(true);

        await settle();
        expect(read(box)).not.toContain('Recherche de tes titres…');
        expect(all('takeover-account')).toEqual([]);
        expect(read(get('takeover-from'))).toBe('Depuis « Ancien »');
        const groups = Array.from(box.querySelectorAll('h3'), read);
        expect(groups).toEqual([
            'À vérifier',
            'Absents de « Neuf »',
            'Retrouvés',
        ]);
        expect(read(get('takeover-missing'))).toContain('Nulle Part (2001)');
        expect(read(get('takeover-found'))).toContain('Heat (1995)');
        // The likeliest one, already chosen, told by its category.
        expect(all('takeover-choice').map(read)).toEqual([
            'Alien (1979)Films',
            'VertigoFilms',
        ]);
        expect(take().disabled).toBe(false);
    });

    it('takes the ones he chose and those found, tells every screen, then closes', async () => {
        const heard: string[] = [];
        const events = [
            'iptvnator-favorites-changed',
            'iptvnator-history-changed',
        ];
        const hear = (event: Event) => heard.push(event.type);
        events.forEach((name) => window.addEventListener(name, hear));
        const stop = observeActivityChanges(() => heard.push('activity'));
        await open();
        await settle();

        // The other « Alien »; « Vertigo » stays behind.
        for (const [row, choice] of [
            [0, 1],
            [1, 1],
        ]) {
            all('takeover-choice')[row].click();
            await settle();
            const choices = [
                ...all('takeover-candidate', document),
                ...all('takeover-leave', document),
            ];
            expect(
                choices.map((item) => item.getAttribute('aria-checked'))
            ).toEqual(choices.map((_, index) => String(index === 0)));
            choices[choice].click();
            await settle();
        }
        expect(all('takeover-choice').map(read)).toEqual([
            'Alien (1979)Action',
            'Ne pas reprendre',
        ]);

        let written: (answer: { success: boolean }) => void = () => undefined;
        apply.mockReturnValue(new Promise((done) => (written = done)));
        take().click();
        fixture.detectChanges();
        expect(apply).toHaveBeenCalledWith('old', 'new', [
            { type: 'movie', from: 16, to: 507 },
        ]);
        expect(dialog.disableClose).toBe(true);
        expect(take().disabled).toBe(true);
        expect(heard).toEqual([]);

        written({ success: true });
        await settle();
        expect(heard).toEqual([...events, 'activity']);
        const said: string = snackBar.open.mock.calls[0][0];
        expect(said.replace(/\s+/gu, ' ')).toBe(
            'Tout ce qui a été retrouvé sur « Ancien » continue ici'
        );
        expect(dialog.close).toHaveBeenCalledWith(true);
        events.forEach((name) => window.removeEventListener(name, hear));
        stop();
    });

    it('in the phone app, asks the phone itself, never a PC (4.69)', async () => {
        Object.assign(window, { electron: undefined });
        const phone = {
            previewTakeover: jest.fn().mockResolvedValue(PREVIEW),
            applyTakeover: jest.fn().mockResolvedValue(undefined),
        };
        await open([OLD], { phone });
        await settle();
        expect(phone.previewTakeover.mock.calls).toEqual([['old', 'new']]);
        take().click();
        await settle();
        expect(phone.applyTakeover.mock.calls).toEqual([
            [
                'old',
                'new',
                [
                    { type: 'movie', from: 16, to: 506 },
                    { type: 'movie', from: 14, to: 504 },
                ],
            ],
        ]);
        expect(dialog.close).toHaveBeenCalledWith(true);
    });

    it('reads the account he picks, and drops the answer about the one he left', async () => {
        const answers = new Map<
            string,
            (lists: AccountTakeoverPreview) => void
        >();
        preview.mockImplementation(
            (from: string) => new Promise((done) => answers.set(from, done))
        );
        await open([OLD, OLDER]);
        expect(all('takeover-account').map(read)).toEqual([
            'Ancien',
            'Plus ancien',
        ]);
        all('takeover-account')[1].click();
        answers.get('older')?.(NOTHING);
        await settle();
        answers.get('old')?.(PREVIEW);
        await settle();
        expect(
            all('takeover-account').map((item) =>
                item.getAttribute('aria-pressed')
            )
        ).toEqual(['false', 'true']);
        expect(read(get('takeover-nothing'))).toBe(
            'Rien à reprendre sur « Plus ancien ».'
        );
        expect(take().disabled).toBe(true);
        expect(read(get('takeover-cancel'))).toBe('Fermer');
    });

    it('says when it could not search or write, and tries again', async () => {
        preview.mockRejectedValueOnce(new Error('busy'));
        await open();
        await settle();
        expect(read(box.querySelector('[role="alert"]'))).toContain(
            "La recherche n'a pas abouti."
        );
        get('takeover-retry')?.click();
        await settle();
        expect(box.querySelector('[role="alert"]')).toBeNull();

        apply.mockRejectedValueOnce(new Error('disk full'));
        take().click();
        await settle();
        expect(read(box.querySelector('[role="alert"]'))).toBe(
            "Rien n'a été repris. Réessaie."
        );
        expect(dialog.close).not.toHaveBeenCalled();
        expect(dialog.disableClose).toBe(false);
        take().click();
        await settle();
        expect(dialog.close).toHaveBeenCalledWith(true);
    });
});
