import { ApplicationRef, Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SettingsStore } from '@iptvnator/services';
import { TranslateModule } from '@ngx-translate/core';
import { rehearseEpgGuide } from './epg-guide-rehearsal';
import { EpgGuideSheetService } from './epg-guide-sheet.service';
import { keydown } from './epg-guide.component.spec-fixtures';

// 5-GUIDE-1RE-OUVERTURE-CODE-PAS-PREPARE-F4: the first guide of a session took
// three times the time of the next ones. It is drawn once at rest instead:
// nobody may see it, reach it or wait for it, it takes no key and no setting,
// and nothing of it is left.

describe('the guide drawn once before the first click', () => {
    const rows = () =>
        Array.from(document.querySelectorAll<HTMLElement>('app-epg-guide-row'));
    /** The page, without what the tooltips' own service keeps on it. */
    const page = () =>
        Array.from(document.body.children).filter(
            (part) => !part.matches('.cdk-describedby-message-container')
        );
    /** An idle moment: what the last step asked for has been drawn. */
    const idle = async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        TestBed.tick();
    };

    beforeEach(() => {
        localStorage.clear();
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: signal(0) },
                },
            ],
        });
        // Ten rows of 51 px on screen; jsdom measures nothing.
        jest.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(
            function (this: Element) {
                return this.matches('cdk-virtual-scroll-viewport') ? 510 : 0;
            }
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
        document.querySelector('app-epg-guide')?.remove();
    });

    it('draws one row, then a screen of them, out of sight and of reach, and leaves nothing', async () => {
        const before = page();
        const app = TestBed.inject(ApplicationRef);
        const views = app.viewCount;
        const attached = jest.spyOn(app, 'attachView');
        // Kept here and checked after: whatever throws in a step is dropped.
        const steps: {
            rows: number;
            programmes: number;
            box: HTMLElement | null | undefined;
            onThePage: boolean;
            pictures: string[];
            escapeTaken: boolean;
            shownBesideTheImage: unknown;
        }[] = [];

        await rehearseEpgGuide(TestBed.inject(Injector), async () => {
            await idle();
            const [row] = rows();
            const box = row?.closest<HTMLElement>('[aria-hidden="true"]');
            const escape = keydown('Escape');
            document.dispatchEvent(escape);
            steps.push({
                rows: rows().length,
                programmes:
                    row?.querySelectorAll('[data-epg-guide-grid]').length ?? 0,
                box,
                onThePage: box?.parentElement === document.body,
                pictures: Array.from(
                    document.querySelectorAll('app-epg-guide-row img'),
                    (picture) => picture.getAttribute('src') ?? ''
                ),
                escapeTaken: escape.defaultPrevented,
                shownBesideTheImage:
                    TestBed.inject(EpgGuideSheetService).displayedRows(),
            });
        });

        const [first, one, screen] = steps;
        expect(steps).toHaveLength(3);
        expect(first.rows).toBe(0);
        expect(one.rows).toBe(1);
        expect(screen.rows).toBeGreaterThanOrEqual(10);
        for (const step of [one, screen]) {
            expect(step.programmes).toBeGreaterThan(1);
            expect(step.onThePage).toBe(true);
            expect(step.box?.inert).toBe(true);
            expect(step.box?.style.visibility).toBe('hidden');
            expect(step.box?.style.position).toBe('fixed');
            // Never the page's own guide, for whoever looks for it.
            expect(step.box?.localName).not.toBe('app-epg-guide');
            // No picture is asked of anyone.
            expect(step.pictures.length).toBeGreaterThan(0);
            expect(step.pictures.filter((src) => !/^data:/.test(src))).toEqual(
                []
            );
            // Escape and the strip beside the image stay the page's.
            expect(step.escapeTaken).toBe(false);
            expect(step.shownBesideTheImage).toBeNull();
        }
        expect(rows()).toEqual([]);
        expect(page()).toEqual(before);
        expect(app.viewCount).toBe(views);
        // Thrown away, not only put aside: its memory and its clock go too.
        expect(attached.mock.calls.map(([view]) => view.destroyed)).toEqual([
            true,
        ]);
        // The guide's settings are written by whoever changes them.
        expect(localStorage).toHaveLength(0);
    });

    it('stops as soon as the page has a guide of its own', async () => {
        let moments = 0;
        const drawn: number[] = [];
        await rehearseEpgGuide(TestBed.inject(Injector), async () => {
            await idle();
            moments += 1;
            drawn.push(rows().length);
            if (moments === 2) {
                document.body.append(document.createElement('app-epg-guide'));
            }
        });

        expect(drawn).toEqual([0, 1]);
        expect(rows()).toEqual([]);
    });

    it('drops whatever goes wrong, its box taken away', async () => {
        const before = page();
        let moments = 0;
        const failing = rehearseEpgGuide(TestBed.inject(Injector), async () => {
            await idle();
            moments += 1;
            if (moments === 2) throw new Error('no idle moment left');
        });

        await expect(failing).resolves.toBeUndefined();
        expect(moments).toBe(2);
        expect(page()).toEqual(before);
    });
});
