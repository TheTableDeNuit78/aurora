import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { RecordingsEmptyComponent } from './recordings-empty.component';

const TRANSLATIONS = {
    DOWNLOADS: {
        RECORDINGS_EMPTY: {
            TITLE: 'No recordings yet',
            LEAD: 'Aurora can record a show while you do something else. Two ways lead there.',
            GUIDE_TITLE: 'From the TV guide',
            GUIDE_BODY:
                'Click an upcoming show, then “Schedule recording” — Aurora takes care of it at the set time.',
            STEP_TITLE: 'While you watch',
            STEP_BODY:
                'In the integrated player, the red button records from now on.',
            LATER: 'What you schedule will show here',
            LATER_DETAIL:
                'with its start time, its channel, and a way to cancel until it begins',
            FOLDER: 'Folder: {{folder}}',
            FOLDER_DEFAULT: 'Folder: the system Downloads folder',
        },
    },
};

describe('RecordingsEmptyComponent', () => {
    let fixture: ComponentFixture<RecordingsEmptyComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [RecordingsEmptyComponent, TranslateModule.forRoot()],
        }).compileComponents();
        TestBed.inject(TranslateService).setTranslation('en', TRANSLATIONS);
        TestBed.inject(TranslateService).use('en');
        fixture = TestBed.createComponent(RecordingsEmptyComponent);
        await fixture.whenStable();
    });

    function text(testId: string): string {
        return (
            fixture.nativeElement.querySelector(`[data-test-id="${testId}"]`)
                ?.textContent ?? ''
        )
            .replace(/\s+/g, ' ')
            .trim();
    }

    // The old Aurora's `EcranVide`: the halo and its disc, the title, the
    // phrase, the row of gesture cards, then the footer.
    it('draws the old empty screen: the halo, the title and the phrase', () => {
        const section = fixture.nativeElement.querySelector(
            '[data-test-id="recordings-empty"]'
        ) as HTMLElement;
        const title = section.querySelector('h2') as HTMLElement;

        expect(section.getAttribute('aria-labelledby')).toBe(title.id);
        expect(title.textContent?.trim()).toBe('No recordings yet');
        expect(
            section
                .querySelector('.recordings-empty__halo')
                ?.getAttribute('aria-hidden')
        ).toBe('true');
        expect(
            section.querySelector(
                '.recordings-empty__halo .recordings-empty__disc'
            )
        ).not.toBeNull();
        expect(
            section
                .querySelector('.recordings-empty__lead')
                ?.textContent?.trim()
        ).toBe(
            'Aurora can record a show while you do something else. Two ways lead there.'
        );
    });

    it('offers the two gestures this app has as old gesture cards, the guide first', () => {
        const cards = fixture.nativeElement.querySelectorAll(
            '.recordings-empty__cards [data-test-id="recordings-empty-card"]'
        ) as NodeListOf<HTMLElement>;
        // Pip, title, detail: each part on its own (Angular drops the blanks
        // between the tags).
        const parts = (card: HTMLElement) =>
            Array.from(card.children).map((part) => [
                part.className,
                part.textContent?.trim(),
            ]);

        expect(cards).toHaveLength(2);
        expect(parts(cards[0])).toEqual([
            ['recordings-empty__pip recordings-empty__pip--guide', ''],
            ['recordings-empty__card-title', 'From the TV guide'],
            [
                'recordings-empty__detail',
                'Click an upcoming show, then “Schedule recording” — Aurora takes care of it at the set time.',
            ],
        ]);
        expect(parts(cards[1])).toEqual([
            ['recordings-empty__pip', ''],
            ['recordings-empty__card-title', 'While you watch'],
            [
                'recordings-empty__detail',
                'In the integrated player, the red button records from now on.',
            ],
        ]);
        // The guide's pip in the old `--accent`, the player's in red.
        expect(
            readFileSync(
                join(__dirname, 'recordings-empty.component.scss'),
                'utf8'
            )
        ).toMatch(
            /&--guide\s*\{\s*background: var\(--app-downloads-accent, var\(--app-focus-ring\)\);/
        );
    });

    it('says in its footer what will show here, in two lines, by the clock', () => {
        const foot = fixture.nativeElement.querySelector(
            '.recordings-empty__foot'
        ) as HTMLElement;

        // The registry's icon name (C99 A: no icon font, so no ligature text).
        expect(
            foot
                .querySelector('.recordings-empty__clock mat-icon')
                ?.getAttribute('data-mat-icon-name')
        ).toBe('schedule');
        expect(
            Array.from(
                foot.querySelectorAll('.recordings-empty__foot-text > *')
            ).map((line) => line.textContent?.trim())
        ).toEqual([
            'What you schedule will show here',
            'with its start time, its channel, and a way to cancel until it begins',
        ]);
        expect(text('recordings-empty-later')).toBe(
            'What you schedule will show here'
        );
    });

    it('names the system Downloads folder when none is chosen', () => {
        expect(text('recordings-empty-folder')).toBe(
            'Folder: the system Downloads folder'
        );
        expect(
            fixture.nativeElement
                .querySelector('[data-test-id="recordings-empty-folder"]')
                .getAttribute('title')
        ).toBeNull();
    });

    it('names the chosen folder, whole in its tooltip', async () => {
        fixture.componentRef.setInput('folder', 'D:\\TV\\Enregistrements');
        await fixture.whenStable();

        expect(text('recordings-empty-folder')).toBe(
            'Folder: D:\\TV\\Enregistrements'
        );
        expect(
            fixture.nativeElement
                .querySelector('[data-test-id="recordings-empty-folder"]')
                .getAttribute('title')
        ).toBe('D:\\TV\\Enregistrements');
    });

    it('floats its halo like the old `auroraFlotte`, still when motion is reduced', () => {
        const styles = readFileSync(
            join(__dirname, 'recordings-empty.component.scss'),
            'utf8'
        );

        expect(styles).toMatch(
            /animation:\s*recordings-empty-float 5s ease-in-out infinite/
        );
        expect(styles).toMatch(/translateY\(-6px\)/);
        expect(styles).toMatch(
            /prefers-reduced-motion: reduce\)\s*\{[^}]*\.recordings-empty__halo\s*\{\s*animation: none/
        );
    });
});
