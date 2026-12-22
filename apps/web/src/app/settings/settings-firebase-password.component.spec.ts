import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import type {
    FirebaseBackupAnswer,
    FirebaseBackupPasswordChange,
} from '@iptvnator/shared/interfaces';
import {
    SettingsFirebasePasswordComponent,
    asChangeAnswer,
} from './settings-firebase-password.component';
import { SIGNED_IN, status } from './test-stubs/firebase-backup-bridge.stub';

/**
 * « Changer le mot de passe » of the Firebase backup
 * (3R-FIREBASE-CHANGER-MDP), the box alone: it refuses what the main would
 * refuse (and two new passwords that differ) without sending anything, and
 * sends only the current and the new password, never the one typed again.
 * `asChangeAnswer` gives the main's refusals that change nothing their own
 * words (« rien n'a changé »).
 */

const OLD = 'ancien-secret';
/** Six characters: the shortest the main (and Firebase) takes. */
const NEW = 'neuf42';

describe('SettingsFirebasePasswordComponent', () => {
    let fixture: ComponentFixture<SettingsFirebasePasswordComponent>;
    let submitted: FirebaseBackupPasswordChange[];
    let refused: string[];

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                SettingsFirebasePasswordComponent,
                TranslateModule.forRoot(),
                NoopAnimationsModule,
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(SettingsFirebasePasswordComponent);
        submitted = [];
        refused = [];
        fixture.componentInstance.submitted.subscribe((change) =>
            submitted.push(change)
        );
        fixture.componentInstance.refused.subscribe((code) =>
            refused.push(code)
        );
        fixture.detectChanges();
    });

    const find = (test: string): HTMLElement | null =>
        (fixture.nativeElement as HTMLElement).querySelector(
            `[data-test="${test}"]`
        );

    /** The three fields typed in, then « Changer ». */
    function change(current: string, next: string, again: string): void {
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
        (find('password-change-yes') as HTMLButtonElement).click();
        fixture.detectChanges();
    }

    it.each([
        {
            name: 'the current one empty',
            current: '',
            next: NEW,
            again: NEW,
            code: 'missing-fields',
        },
        {
            name: 'the new one empty',
            current: OLD,
            next: '',
            again: '',
            code: 'missing-fields',
        },
        {
            name: 'the one typed again empty',
            current: OLD,
            next: NEW,
            again: '',
            code: 'missing-fields',
        },
        {
            name: 'the new one under 6 characters',
            current: OLD,
            next: 'abc12',
            again: 'abc12',
            code: 'weak-password',
        },
        {
            name: 'the two new ones different',
            current: OLD,
            next: NEW,
            again: `${NEW}!`,
            code: 'password-mismatch',
        },
        {
            name: 'the new one the current one',
            current: OLD,
            next: OLD,
            again: OLD,
            code: 'same-password',
        },
    ])(
        '$name: refused ($code), never submitted',
        ({ current, next, again, code }) => {
            change(current, next, again);
            expect(refused).toEqual([code]);
            expect(submitted).toEqual([]);
        }
    );

    it('submits the current and the new password, never the one typed again', () => {
        change(OLD, NEW, NEW);
        expect(refused).toEqual([]);
        expect(submitted).toStrictEqual([
            { oldPassword: OLD, newPassword: NEW },
        ]);
    });

    it('asChangeAnswer: the four refusals that change nothing get their own words; any other code, ok and the status stay', () => {
        const state = status({ ...SIGNED_IN, state: 'needs-backup-key' });
        for (const code of [
            'wrong-credentials',
            'unreadable',
            'offline',
            'timeout',
        ]) {
            const refusal: FirebaseBackupAnswer = {
                ok: false,
                error: code,
                status: state,
            };
            const changed = asChangeAnswer(refusal);
            expect(changed).toStrictEqual({
                ok: false,
                error: `password-${code}`,
                status: state,
            });
            expect(changed.status).toBe(state);
        }
        for (const code of ['password-half', 'busy', 'weak-password']) {
            const other: FirebaseBackupAnswer = {
                ok: false,
                error: code,
                status: state,
            };
            expect(asChangeAnswer(other)).toStrictEqual(other);
        }
        const done: FirebaseBackupAnswer = {
            ok: true,
            error: null,
            status: SIGNED_IN,
        };
        expect(asChangeAnswer(done)).toStrictEqual(done);
        expect(asChangeAnswer(done).status).toBe(SIGNED_IN);
    });
});
