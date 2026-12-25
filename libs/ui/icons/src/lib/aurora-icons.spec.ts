import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { MatIcon, MatIconRegistry } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';
import {
    assertNoRefusedIcons,
    drawnIcon,
    iconDrawing,
    installAuroraIconsInTests,
    takeRefusedIconNames,
    textWithIconNames,
} from '../testing';
import { AuroraIconDirective } from './aurora-icon.directive';
import {
    AURORA_ICON_NAMES,
    auroraIconSvg,
    provideAuroraIcons,
} from './aurora-icons';
import { LUCIDE_ICON_BODIES } from './lucide-icon-bodies';
import {
    FILLED_MATERIAL_ICONS,
    MATERIAL_TO_LUCIDE,
} from './material-icon-names';

@Component({
    imports: [MatIcon],
    template: `<mat-icon svgIcon="close" /><mat-icon svgIcon="star" />`,
})
class TwoIconsHost {}

@Component({
    imports: [MatIcon],
    template: `<mat-icon svgIcon="not_an_icon" /><mat-icon svgIcon="close" />`,
})
class UnknownIconHost {}

/** A button's words between two drawn icons, as the downloads' rows. */
@Component({
    imports: [MatIcon],
    template: `<button>
            <mat-icon svgIcon="play_arrow" />
            Play
            <mat-icon svgIcon="expand_more" /></button
        ><mat-icon class="lone" svgIcon="history" />`,
})
class WordsAndIconsHost {}

/** grid-list's way (R1): a plain `.mat-icon` span, no MatIcon. */
@Component({
    template: `<span
            class="mat-icon notranslate mat-icon-no-color"
            libAuroraIcon="star"
        ></span
        ><mat-icon svgIcon="star" />`,
    imports: [AuroraIconDirective, MatIcon],
})
class InlineStarHost {}

/** As many cards as asked, each its chevron and its star. */
@Component({
    template: `@for (card of cards(); track card) {
        <span class="chevron" libAuroraIcon="chevron_right"></span
        ><span class="star" [libAuroraIcon]="star()"></span>
    }`,
    imports: [AuroraIconDirective],
})
class CardsHost {
    readonly cards = signal([1, 2, 3]);
    readonly star = signal('star_border');
}

/** A body as the DOM serialises it back (`<path …></path>`). */
function serialised(body: string): string {
    const div = document.createElement('div');
    div.innerHTML = `<svg>${body}</svg>`;
    return (div.firstElementChild as Element).innerHTML;
}

function parse(svg: string): SVGSVGElement {
    return new DOMParser().parseFromString(svg, 'image/svg+xml')
        .documentElement as unknown as SVGSVGElement;
}

describe('aurora icons (C82 C, lucide 0.469.0)', () => {
    it('knows each Material name the templates use, each drawn by a lucide icon that exists', () => {
        // 194 names (notes/fenetre-5-c82/NOTES.md § 5), 158 lucide drawings;
        // lot 2 adds the 5 names given to icon inputs or returned by a
        // computed icon (remove_red_eye, category, cloud_upload,
        // delete_forever, hourglass_top) and 2 drawings (shapes, hourglass);
        // lot 3a the 4 names TypeScript writes (SOURCE_TYPE_ICONS' subject,
        // cloud, cast; the shortcuts' laptop_mac) and their 4 drawings;
        // then videotape, the series' own drawing; then folder_sync, the
        // former Aurora's « Sans doublons » (lucide FolderSync); then C99 A's
        // autorenew, the Downloads speed test's spinner, drawn as refresh;
        // then C125 took out the recording dot and the stop square
        // (fiber_manual_record, stop), whose drawings other names keep;
        // then devices, the phone's « Connexion au PC » (a PC and a phone,
        // lucide MonitorSmartphone); then C531 took out IPTVnator's two
        // account dialogs and the 3 names only they drew (router, timer,
        // signal_wifi_connected_no_internet_4), with the router and timer
        // drawings (wifi_off keeps wifi-off); then lock and its drawing, which
        // only the bar's server round drew, gone with the server mode; then
        // keyboard and laptop_mac, with their drawings, which only the
        // keyboard list and its « ⋯ » entry drew
        // (3R-ENLEVER-RACCOURCIS-ET-TOUCHES-F4); then filter_alt_off and
        // layers, which only IPTVnator's Sources filters drew, with the
        // first one's drawing (queue keeps layers'); then hourglass_top and
        // its drawing, which only the channels not checked yet wore
        // (3R-ENLEVER-NE-REPONDENT-PAS-F4); then link_off, push_pin and
        // radio_button_unchecked, with their drawings, which only
        // IPTVnator's TMDB match dialog and sources list drew; then
        // drive_file_move and its drawing (folder-input), « Déplacer vers… »
        // of a downloaded film (idea 145); then his own lists' bookmark, full
        // and empty, one drawing for both (idea 122).
        expect(AURORA_ICON_NAMES).toHaveLength(195);
        expect(new Set(Object.values(MATERIAL_TO_LUCIDE)).size).toBe(159);
        expect(MATERIAL_TO_LUCIDE['autorenew']).toBe(
            MATERIAL_TO_LUCIDE['refresh']
        );
        expect(MATERIAL_TO_LUCIDE['folder_sync']).toBe('folder-sync');
        expect(MATERIAL_TO_LUCIDE['refresh']).toBe('refresh-cw');
        for (const lucide of Object.values(MATERIAL_TO_LUCIDE)) {
            expect(LUCIDE_ICON_BODIES[lucide]).toMatch(
                /^<(path|circle|rect|line|polyline|polygon|ellipse) /
            );
        }
        // No drawing kept for nothing.
        expect(Object.keys(LUCIDE_ICON_BODIES).sort()).toEqual(
            [...new Set(Object.values(MATERIAL_TO_LUCIDE))].sort()
        );
        expect(MATERIAL_TO_LUCIDE['close']).toBe('x');
        expect(MATERIAL_TO_LUCIDE['subtitles']).toBe('captions');
    });

    it('tells a series from a film, as the former Aurora did', () => {
        // icons.tsx:81-82 of the former Aurora: movies → clapperboard,
        // series → videotape. IPTVnator draws a series with video_library
        // (the hero's « Voir les épisodes », the rails, the loading screen,
        // the downloads, the empty seasons).
        expect(MATERIAL_TO_LUCIDE['movie']).toBe('clapperboard');
        expect(MATERIAL_TO_LUCIDE['video_library']).toBe('videotape');
        // The cassette: its frame, the band at the top, two reels and the
        // tape between them.
        const series = parse(auroraIconSvg('video_library') as string);
        expect(Array.from(series.children, (child) => child.tagName)).toEqual([
            'rect',
            'path',
            'circle',
            'path',
            'circle',
        ]);
        expect(series.querySelectorAll('circle')).toHaveLength(2);
        expect(auroraIconSvg('video_library')).toContain(
            LUCIDE_ICON_BODIES.videotape
        );
        expect(auroraIconSvg('movie')).toContain(
            LUCIDE_ICON_BODIES.clapperboard
        );
    });

    it('draws every icon as lucide does: stroked, 2 units on a 24 grid, round, filled only where Material means the fill', () => {
        for (const name of AURORA_ICON_NAMES) {
            const svg = parse(auroraIconSvg(name) as string);
            expect(svg.tagName).toBe('svg');
            expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
            expect(svg.getAttribute('stroke')).toBe('currentColor');
            expect(svg.getAttribute('stroke-width')).toBe('2');
            expect(svg.getAttribute('stroke-linecap')).toBe('round');
            expect(svg.getAttribute('stroke-linejoin')).toBe('round');
            expect(svg.getAttribute('fill')).toBe(
                FILLED_MATERIAL_ICONS.has(name) ? 'currentColor' : 'none'
            );
            expect(svg.querySelector('parsererror')).toBeNull();
            expect(svg.children.length).toBeGreaterThan(0);
        }
        expect([...FILLED_MATERIAL_ICONS].sort()).toEqual([
            'bookmark',
            'favorite',
            'star',
        ]);
        for (const empty of ['bookmark_border', 'star_border']) {
            expect(
                parse(auroraIconSvg(empty) as string).getAttribute('fill')
            ).toBe('none');
        }
    });

    it('draws nothing to record with (C125)', () => {
        // Hugo, 24 Nov 2026 at 18:32: recordings leave the app, so do the
        // recording dot and the stop square only their pages drew.
        for (const name of ['fiber_manual_record', 'stop']) {
            expect([name, auroraIconSvg(name)]).toEqual([name, null]);
            expect([name, AURORA_ICON_NAMES.includes(name)]).toEqual([
                name,
                false,
            ]);
        }
        // The square's drawing stays for the name that still uses it.
        expect(MATERIAL_TO_LUCIDE['check_box_outline_blank']).toBe('square');
    });

    it('knows no other name', () => {
        expect(auroraIconSvg('not_an_icon')).toBeNull();
        expect(auroraIconSvg('constructor')).toBeNull();
        expect(auroraIconSvg('toString')).toBeNull();
    });

    describe('in the registry', () => {
        beforeEach(() => {
            TestBed.configureTestingModule({
                providers: [provideAuroraIcons()],
            });
        });

        it('draws <mat-icon svgIcon> with the lucide svg, sized by the icon box', () => {
            const fixture = TestBed.createComponent(TwoIconsHost);
            fixture.detectChanges();
            const [close, star] = Array.from(
                fixture.nativeElement.querySelectorAll('mat-icon')
            ) as HTMLElement[];

            expect(close.getAttribute('data-mat-icon-type')).toBe('svg');
            expect(close.getAttribute('data-mat-icon-name')).toBe('close');
            expect(close.textContent).toBe('');
            const svg = close.querySelector('svg') as SVGSVGElement;
            expect(svg.getAttribute('width')).toBe('100%');
            expect(svg.getAttribute('height')).toBe('100%');
            // A block fills its box from the top: inline, it sat on the text
            // baseline, 1 to 2 px low, and grew button icons by 2 px.
            expect(svg.getAttribute('display')).toBe('block');
            expect(svg.getAttribute('stroke-width')).toBe('2');
            expect(svg.getAttribute('fill')).toBe('none');
            expect(svg.innerHTML).toBe(serialised(LUCIDE_ICON_BODIES.x));
            expect(
                (star.querySelector('svg') as SVGSVGElement).getAttribute(
                    'fill'
                )
            ).toBe('currentColor');
        });

        it('holds every one of the names, each with its own lucide drawing', async () => {
            const registry = TestBed.inject(MatIconRegistry);
            for (const name of AURORA_ICON_NAMES) {
                const svg = await firstValueFrom(
                    registry.getNamedSvgIcon(name)
                );
                expect(svg.innerHTML).toBe(
                    serialised(LUCIDE_ICON_BODIES[MATERIAL_TO_LUCIDE[name]])
                );
            }
        });

        it('refuses a name it does not know', async () => {
            await expect(
                firstValueFrom(
                    TestBed.inject(MatIconRegistry).getNamedSvgIcon(
                        'not_an_icon'
                    )
                )
            ).rejects.toThrow(/not_an_icon/);
            // Asked on purpose: taken here, so the test guard lets it pass.
            expect(takeRefusedIconNames()).toEqual(['not_an_icon']);
        });

        it('reads each drawn icon by its name in its place, for the specs (textWithIconNames)', () => {
            const fixture = TestBed.createComponent(WordsAndIconsHost);
            fixture.detectChanges();
            const root = fixture.nativeElement as HTMLElement;
            const button = root.querySelector('button') as HTMLElement;
            const lone = root.querySelector('mat-icon.lone') as HTMLElement;

            // The icons hold no text: the words alone, as the DOM has them.
            expect(button.textContent?.replace(/\s+/g, ' ').trim()).toBe(
                'Play'
            );
            expect(textWithIconNames(button)).toBe(
                'play_arrow Play expand_more'
            );
            // An icon read on its own, and nothing.
            expect(textWithIconNames(lone)).toBe('history');
            expect(textWithIconNames(null)).toBe('');
            expect(textWithIconNames(undefined)).toBe('');
            // It reads a copy: the page keeps its drawings.
            expect(button.querySelectorAll('mat-icon > svg')).toHaveLength(2);
        });
    });

    describe('libAuroraIcon, for the spans drawn without a MatIcon (C99 A)', () => {
        installAuroraIconsInTests();

        it('draws in a plain span what <mat-icon svgIcon> draws, with the svg attributes MatIconRegistry sets', async () => {
            const fixture = TestBed.createComponent(InlineStarHost);
            fixture.detectChanges();
            await fixture.whenStable();
            const root = fixture.nativeElement as HTMLElement;
            const span = root.querySelector('span.mat-icon') as HTMLElement;
            const matIcon = root.querySelector('mat-icon') as HTMLElement;

            expect(span.textContent).toBe('');
            expect(span.children).toHaveLength(1);
            expect(drawnIcon(span)).toEqual(iconDrawing('star'));
            expect(drawnIcon(span)).toEqual(drawnIcon(matIcon));
            const svg = span.firstElementChild as SVGSVGElement;
            const cloned = matIcon.querySelector('svg') as SVGSVGElement;
            for (const name of [
                'fit',
                'width',
                'height',
                'preserveAspectRatio',
                'focusable',
                'viewBox',
                'display',
                'fill',
                'stroke',
                'stroke-width',
                'stroke-linecap',
                'stroke-linejoin',
            ]) {
                expect([name, svg.getAttribute(name)]).toEqual([
                    name,
                    cloned.getAttribute(name),
                ]);
            }
        });

        // The cause of 16 to 30 ms at every opening of Films or Series
        // (25 Dec 2026): the same text read again for each card's icons.
        it('reads a drawing once, however many cards draw it, and draws the new one when its name changes', () => {
            const written = jest.spyOn(Element.prototype, 'innerHTML', 'set');
            try {
                const fixture = TestBed.createComponent(CardsHost);
                const host = fixture.componentInstance;
                const root = fixture.nativeElement as HTMLElement;
                const drawn = (selector: string) =>
                    Array.from(root.querySelectorAll(selector), drawnIcon);
                fixture.detectChanges();
                expect(drawn('.chevron')).toEqual(
                    Array(3).fill(iconDrawing('chevron_right'))
                );
                expect(drawn('.star')).toEqual(
                    Array(3).fill(iconDrawing('star_border'))
                );

                written.mockClear();
                host.cards.set(Array.from({ length: 40 }, (_, at) => at));
                fixture.detectChanges();
                expect(root.querySelectorAll('.chevron > svg')).toHaveLength(
                    40
                );
                expect(written).not.toHaveBeenCalled();

                // A star clicked: the full one alone, never both.
                host.star.set('star');
                fixture.detectChanges();
                expect(root.querySelectorAll('.star > *')).toHaveLength(40);
                expect(drawnIcon(root.querySelector('.star'))).toEqual(
                    iconDrawing('star')
                );

                host.star.set('constructor');
                fixture.detectChanges();
                expect(root.querySelectorAll('.star > *')).toHaveLength(0);
            } finally {
                written.mockRestore();
            }
        });

        it('tells a full star from an empty one, and an element that draws nothing', () => {
            expect(iconDrawing('star')).toEqual({
                fill: 'currentColor',
                body: serialised(LUCIDE_ICON_BODIES.star),
            });
            expect(iconDrawing('star_border')).toEqual({
                fill: 'none',
                body: serialised(LUCIDE_ICON_BODIES.star),
            });
            expect(iconDrawing('not_an_icon')).toBeNull();
            const ligature = document.createElement('span');
            ligature.textContent = 'star';
            expect(drawnIcon(ligature)).toBeNull();
            expect(drawnIcon(null)).toBeNull();
        });
    });

    describe('installAuroraIconsInTests', () => {
        installAuroraIconsInTests();

        it('gives every TestBed the registry, as app.config gives it to the app', async () => {
            const svg = await firstValueFrom(
                TestBed.inject(MatIconRegistry).getNamedSvgIcon('play_arrow')
            );
            expect(svg.innerHTML).toBe(serialised(LUCIDE_ICON_BODIES.play));
        });

        it('fails the spec whose component asks for an icon the registry does not hold', () => {
            const fixture = TestBed.createComponent(UnknownIconHost);
            fixture.detectChanges();

            expect(() => assertNoRefusedIcons()).toThrow(
                'asked for icons the registry does not hold: not_an_icon.'
            );
            // Read once: the guard after this test finds nothing left.
            expect(takeRefusedIconNames()).toEqual([]);
        });

        it('lets the spec pass when every icon it draws is known', () => {
            const fixture = TestBed.createComponent(TwoIconsHost);
            fixture.detectChanges();

            expect(() => assertNoRefusedIcons()).not.toThrow();
        });

        it('keeps the registry for a spec that resets the TestBed itself, and still catches an unknown name', () => {
            TestBed.resetTestingModule();
            const fixture = TestBed.createComponent(TwoIconsHost);
            fixture.detectChanges();

            const root = fixture.nativeElement as HTMLElement;
            expect(root.querySelectorAll('mat-icon svg')).toHaveLength(2);
            expect(takeRefusedIconNames()).toEqual([]);

            TestBed.createComponent(UnknownIconHost).detectChanges();
            expect(takeRefusedIconNames()).toEqual(['not_an_icon']);
        });

        it('leaves the reset of Angular’s own teardown as it is', async () => {
            // The instance reset (getCleanupHook) gives nothing back: the
            // next test starts from the beforeEach alone.
            getTestBed().resetTestingModule();
            const registry = TestBed.inject(MatIconRegistry);

            await expect(
                firstValueFrom(registry.getNamedSvgIcon('close'))
            ).rejects.toThrow('Unable to find icon with the name ":close"');
        });

        it('runs that check after each test', () => {
            // jest's hooks, held: a test may not declare real ones.
            const before = jest
                .spyOn(globalThis, 'beforeEach')
                .mockImplementation(() => undefined);
            const after = jest
                .spyOn(globalThis, 'afterEach')
                .mockImplementation(() => undefined);
            try {
                installAuroraIconsInTests();
                expect(before).toHaveBeenCalledTimes(1);
                expect(after).toHaveBeenCalledWith(assertNoRefusedIcons);
            } finally {
                before.mockRestore();
                after.mockRestore();
            }
        });
    });

    describe('apps/web/src/test-setup.ts', () => {
        it('gives every spec of the jest ESM projects the registry and its guard', async () => {
            const svg = await firstValueFrom(
                TestBed.inject(MatIconRegistry).getNamedSvgIcon('play_arrow')
            );
            expect(svg.innerHTML).toBe(serialised(LUCIDE_ICON_BODIES.play));

            TestBed.createComponent(UnknownIconHost).detectChanges();
            expect(takeRefusedIconNames()).toEqual(['not_an_icon']);
        });
    });
});
