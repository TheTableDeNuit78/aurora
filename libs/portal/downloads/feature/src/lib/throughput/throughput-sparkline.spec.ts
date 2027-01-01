import { TestBed } from '@angular/core/testing';
import {
    buildSparklinePaths,
    SPARKLINE_HEIGHT,
    SPARKLINE_WIDTH,
} from './throughput-sparkline';
import { ThroughputSparklineComponent } from './throughput-sparkline.component';

describe('buildSparklinePaths', () => {
    it('draws nothing below two points', () => {
        expect(buildSparklinePaths([], 180)).toBeNull();
        expect(buildSparklinePaths([5], 180)).toBeNull();
    });

    it('puts the newest point on the right edge, one slot a second, scaled on the highest', () => {
        const paths = buildSparklinePaths([0, 50, 100], 5);

        // 5 slots over 520: 130 apart; three points fill the last three.
        // 68 px of height above the bottom (72 less a 4 px top margin).
        expect(paths?.line).toBe('M260,72 L390,38 L520,4');
        expect(paths?.area).toBe('M260,72 L390,38 L520,4 L520,72 L260,72 Z');
    });

    it('fills the width once full, and keeps only the last points', () => {
        const paths = buildSparklinePaths([9, 1, 2, 3], 3);

        // 1, 2 and 3 of 3: 72 - 68/3, 72 - 2 × 68/3, 4 (one decimal).
        expect(paths?.line).toBe('M0,49.3 L260,26.7 L520,4');
    });

    it('lays a flat zero on the bottom and a negative value as zero', () => {
        expect(buildSparklinePaths([0, 0], 2)?.line).toBe('M0,72 L520,72');
        expect(buildSparklinePaths([-4, 8], 2)?.line).toBe('M0,72 L520,4');
    });

    it('keeps its drawing box', () => {
        expect([SPARKLINE_WIDTH, SPARKLINE_HEIGHT]).toEqual([520, 72]);
    });
});

describe('ThroughputSparklineComponent', () => {
    function render(points: number[]) {
        const fixture = TestBed.createComponent(ThroughputSparklineComponent);
        fixture.componentRef.setInput('points', points);
        fixture.componentRef.setInput(
            'label',
            'Débit des trois dernières minutes'
        );
        fixture.componentRef.setInput('capacity', 180);
        fixture.detectChanges();
        return fixture;
    }

    it('is an image named for screen readers', () => {
        const svg: SVGElement = render([1, 2]).nativeElement.querySelector(
            '[data-test-id="throughput-sparkline"]'
        );

        expect(svg.getAttribute('role')).toBe('img');
        expect(svg.getAttribute('aria-label')).toBe(
            'Débit des trois dernières minutes'
        );
        expect(svg.getAttribute('viewBox')).toBe('0 0 520 72');
    });

    it('draws the line and the area once two points exist', () => {
        const fixture = render([1]);
        const element: HTMLElement = fixture.nativeElement;
        expect(
            element.querySelector('[data-test-id="throughput-sparkline-line"]')
        ).toBeNull();

        fixture.componentRef.setInput('points', [1, 2]);
        fixture.detectChanges();

        expect(
            element
                .querySelector('[data-test-id="throughput-sparkline-line"]')
                ?.getAttribute('d')
        ).toBe(buildSparklinePaths([1, 2], 180)?.line);
        expect(
            element.querySelector('[data-test-id="throughput-sparkline-area"]')
        ).not.toBeNull();
    });

    it('gives each curve its own gradients (ids are document-wide)', () => {
        const first: HTMLElement = render([1, 2]).nativeElement;
        const second: HTMLElement = render([1, 2]).nativeElement;
        const ids = [first, second].map((element) =>
            Array.from(element.querySelectorAll('linearGradient')).map(
                (gradient) => gradient.id
            )
        );

        expect(new Set(ids.flat()).size).toBe(4);
        const line = first.querySelector(
            '[data-test-id="throughput-sparkline-line"]'
        );
        expect(line?.getAttribute('stroke')).toBe(`url(#${ids[0][1]})`);
        const area = first.querySelector(
            '[data-test-id="throughput-sparkline-area"]'
        );
        expect(area?.getAttribute('fill')).toBe(`url(#${ids[0][0]})`);
    });

    it('lays the line’s colours on its points: flat, its own box has no height and nothing was painted', () => {
        const element: HTMLElement = render([0, 0]).nativeElement;
        const line = element.querySelector(
            '[data-test-id="throughput-sparkline-line"]'
        );
        const colours = element.querySelectorAll('linearGradient')[1];

        // 180 slots over 520: two points fill the last one.
        expect(line?.getAttribute('d')).toBe('M517.1,72 L520,72');
        expect(
            ['gradientUnits', 'x1', 'x2', 'y1', 'y2'].map((name) =>
                colours.getAttribute(name)
            )
        ).toEqual(['userSpaceOnUse', '517.1', '520', '0', '0']);
    });
});
