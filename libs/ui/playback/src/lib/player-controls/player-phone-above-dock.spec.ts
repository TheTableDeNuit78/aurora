import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 3R-TEL-SUIVANT-COUVRE-BARRE (19 Dec 2026): on a phone held upright,
// « Épisode suivant » sat 92px from the bottom while the phone's dock goes up
// to 121: it covered the end of the bar. The places are checked against the
// dock itself, added up from the real sheets: a taller dock fails here.
const ROOT = process.cwd();
const DIR = resolve(ROOT, 'libs/ui/playback/src/lib/player-controls');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};
const UPRIGHT = '(hover: none) and (pointer: coarse) and (max-width: 699px)';
const TURNED = '(hover: none) and (pointer: coarse) and (max-height: 499px)';
const PHONE = ':host-context(.player-shell--phone)';
/** The text of a time, its line at most 1.5 times its size. */
const LINE = 1.5;

type Phone = { name: string; queries: string[]; compact: boolean };
const PHONES: Phone[] = [
    { name: 'upright', queries: [UPRIGHT], compact: true },
    { name: 'turned', queries: [TURNED], compact: false },
    { name: 'turned, small', queries: [UPRIGHT, TURNED], compact: true },
];

interface Rule {
    /** The blocks around it, outermost first. */
    around: string[];
    selectors: string[];
    body: string;
}

const squeeze = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Every rule of a compiled sheet, with the blocks around it, in order. */
function rulesOf(css: string): Rule[] {
    const rules: Rule[] = [];
    const around: string[] = [];
    let from = 0;
    for (let i = 0; i < css.length; i++) {
        if (css[i] === '{') {
            around.push(squeeze(css.slice(from, i)));
            from = i + 1;
        } else if (css[i] === '}') {
            const head = around.pop() ?? '';
            const body = squeeze(css.slice(from, i));
            if (body) {
                rules.push({
                    around: [...around],
                    selectors: head.split(',').map(squeeze),
                    body,
                });
            }
            from = i + 1;
        }
    }
    return rules;
}

const sheet = (name: string) =>
    rulesOf(
        compile(resolve(DIR, name), {
            loadPaths: [resolve(ROOT, 'node_modules')],
            quietDeps: true,
        }).css.replace(/\/\*[\s\S]*?\*\//g, '')
    );

/** Whether a phone gets a block: its media lists, its container query. */
function applies(block: string, phone: Phone): boolean {
    if (block.startsWith('@media')) {
        const queries = block.slice('@media'.length).split(',').map(squeeze);
        return queries.some((query) => phone.queries.includes(query));
    }
    return (
        block === '@container player-controls (max-width: 719px)' &&
        phone.compact
    );
}

/**
 * The px value a phone ends up with: the last one declared for the weightiest
 * of `selectors`, which go from the lightest to the weightiest.
 */
function px(
    sheets: Rule[][],
    selectors: string[][],
    property: string,
    phone: Phone
): number {
    for (const same of [...selectors].reverse()) {
        const value = sheets
            .flat()
            .filter(
                (rule) =>
                    rule.around.every((block) => applies(block, phone)) &&
                    rule.selectors.some((selector) => same.includes(selector))
            )
            .flatMap((rule) => [
                ...`; ${rule.body}`.matchAll(
                    new RegExp(`; ?${property}: (\\d+)px`, 'g')
                ),
            ])
            .pop()?.[1];
        if (value !== undefined) {
            return Number(value);
        }
    }
    throw new Error(`no ${property} for ${selectors.flat().join(', ')}`);
}

const DOCK = [
    sheet('player-controls.component.scss'),
    sheet('player-controls-phone.scss'),
];
const TIMELINE = [
    sheet('player-timeline.component.scss'),
    sheet('player-timeline-phone.scss'),
];

/** Where the time shown above a finger ends, from the player's bottom. */
function timeAboveTheBar(phone: Phone): number {
    const dock = (part: string, property: string) =>
        px(DOCK, [[part], [`${PHONE} ${part}`]], property, phone);
    const line = (part: string, property: string) =>
        px(TIMELINE, [[part], [`${PHONE} ${part}`]], property, phone);
    const upright = phone.queries.length === 1 && phone.compact;
    // Upright, the transport is in the middle of the screen: the row is as
    // tall as its buttons, and the times have a row under the bar.
    const row = upright
        ? px(
              DOCK,
              [[`${PHONE} .player-controls__bar button[mat-icon-button]`]],
              'height',
              phone
          )
        : dock('.player-controls__play', 'height');
    const times = upright
        ? line('.player-controls__time', 'font-size') * LINE
        : 0;
    const label = '.player-controls__timeline-label';
    return (
        dock('.player-controls__bar', 'bottom') +
        row +
        dock('.player-controls__bar', 'gap') +
        times +
        line('.player-controls__timeline-bar', 'height') +
        // `bottom: calc(100% + 2px)`, its padding twice, its line.
        2 +
        2 * line(label, 'padding') +
        Math.ceil(11.5 * LINE)
    );
}

describe('what floats above the dock of the fiches’ player on a phone', () => {
    const FLOATING = [
        ['player-up-next-card.component.scss', 'player-up-next'],
        ['player-resume-offer.component.scss', 'player-resume-offer'],
    ] as const;

    it('reads the label this adds up', () => {
        const label = TIMELINE[0].find((rule) =>
            rule.selectors.includes('.player-controls__timeline-label')
        )?.body;
        expect(label).toContain('bottom: calc(100% + 2px)');
        expect(label).toContain('font-size: 11.5px');
    });

    it.each(
        FLOATING.flatMap(([file, name]) =>
            PHONES.map((phone) => [name, phone.name, file, phone] as const)
        )
    )(
        '%s, %s: clears the bar and the time above it, and stays close',
        (name, _, file, phone) => {
            const place = px(
                [sheet(file)],
                [
                    [':host'],
                    // One class each: the last of the two wins.
                    [`:host(.${name}--compact)`, PHONE],
                ],
                'bottom',
                phone
            );
            const floor = timeAboveTheBar(phone);
            expect(place).toBeGreaterThanOrEqual(floor);
            expect(place).toBeLessThanOrEqual(floor + 8);
        }
    );

    it('leaves the PC’s places and the other players’ of the phone', () => {
        for (const [file, name] of FLOATING) {
            const rules = sheet(file);
            const bare = rules.filter((rule) => rule.around.length === 0);
            const bottom = (selector: string) =>
                bare.find((rule) => rule.selectors.includes(selector))?.body;
            expect(bottom(':host')).toContain('bottom: 136px');
            expect(bottom(`:host(.${name}--compact)`)).toContain(
                'bottom: 92px'
            );
            for (const rule of rules) {
                if (rule.selectors.some((s) => s.includes('host-context'))) {
                    expect(rule.selectors).toEqual([PHONE]);
                    expect([`@media ${UPRIGHT}`, `@media ${TURNED}`]).toContain(
                        rule.around[0]
                    );
                }
            }
        }
    });
});
