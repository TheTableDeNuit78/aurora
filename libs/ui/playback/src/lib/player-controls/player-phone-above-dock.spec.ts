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
 * The value a phone ends up with: the last one declared for the weightiest of
 * `selectors`, which go from the lightest to the weightiest.
 */
function declared(
    sheets: Rule[][],
    selectors: string[][],
    property: string,
    phone: Phone,
    value: string
): string | undefined {
    for (const same of [...selectors].reverse()) {
        const last = sheets
            .flat()
            .filter(
                (rule) =>
                    rule.around.every((block) => applies(block, phone)) &&
                    rule.selectors.some((selector) => same.includes(selector))
            )
            .flatMap((rule) => [
                ...`; ${rule.body}`.matchAll(
                    new RegExp(`; ?${property}: ${value}`, 'g')
                ),
            ])
            .pop()?.[1];
        if (last !== undefined) {
            return last;
        }
    }
    return undefined;
}

/** The same, in px. */
function px(
    sheets: Rule[][],
    selectors: string[][],
    property: string,
    phone: Phone
): number {
    const value = declared(sheets, selectors, property, phone, '(\\d+)px');
    if (value === undefined) {
        throw new Error(`no ${property} for ${selectors.flat().join(', ')}`);
    }
    return Number(value);
}

const DOCK = [
    sheet('player-controls.component.scss'),
    sheet('player-controls-phone.scss'),
];
const TIMELINE = [
    sheet('player-timeline.component.scss'),
    sheet('player-timeline-phone.scss'),
];

const PAUSE = sheet('player-pause-screen.component.scss');

/** The pause screen's text in the height left free: its lines, their px. */
function pauseText(height: number, compact: boolean) {
    const last = (part: string, property: string) =>
        PAUSE.filter(
            (rule) =>
                rule.selectors.includes(`.player-pause-screen__${part}`) &&
                rule.around.every((block) =>
                    block.startsWith('@container player-pause')
                        ? height < Number(/< (\d+)px/.exec(block)?.[1])
                        : compact &&
                          block ===
                              '@container player-controls (max-width: 719px)'
                )
        )
            .flatMap((rule) => [
                ...`; ${rule.body}`.matchAll(
                    new RegExp(`; ?${property}: ([^;]+)`, 'g')
                ),
            ])
            .pop()?.[1] ?? '';
    const line = (part: string) =>
        parseFloat(last(part, 'font-size')) *
        Number(last(part, 'line-height') || last('text', 'line-height'));
    // `margin: <top> 0 <bottom>`.
    const margins = (part: string) => {
        const [top, , bottom] = last(part, 'margin').split(' ').map(parseFloat);
        return top + bottom;
    };
    const lines = ['title', 'episode', 'summary'].map((name) =>
        Number(last('text', `--${name}-lines`))
    );
    return {
        lines,
        hidden: last('text', 'display') === 'none',
        clamps: ['title', 'line', 'overview'].map((part) =>
            last(part, '-webkit-line-clamp')
        ),
        takes:
            // In the text's own line, unless it has its own.
            line(last('kicker', 'display') === 'block' ? 'kicker' : 'text') +
            margins('title') +
            lines[0] * line('title') +
            lines[1] * line('line') +
            margins('line') +
            lines[2] * line('overview'),
    };
}

/** Where the time shown above a finger ends, from the player's bottom. */
function timeAboveTheBar(phone: Phone): number {
    const dock = (part: string, property: string) =>
        px(DOCK, [[part], [`${PHONE} ${part}`]], property, phone);
    const line = (part: string, property: string) =>
        px(TIMELINE, [[part], [`${PHONE} ${part}`]], property, phone);
    const upright = phone.queries.length === 1 && phone.compact;
    const button = px(
        DOCK,
        [[`${PHONE} .player-controls__bar button[mat-icon-button]`]],
        'height',
        phone
    );
    // Turned, the buttons on the right share the row with the transport: free
    // to wrap, they take a second line there (at 667px, beside an episode's).
    const actions = '.player-controls__actions';
    const wraps =
        declared(
            DOCK,
            [[actions], [`${PHONE} ${actions}`]],
            'flex-wrap',
            phone,
            '([a-z]+)'
        ) === 'wrap';
    // Upright, the transport is in the middle of the screen: the row is as
    // tall as its buttons, and the times have a row under the bar.
    const row = upright
        ? button
        : Math.max(
              dock('.player-controls__play', 'height'),
              wraps ? 2 * button + dock(actions, 'gap') : 0
          );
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

    // 3R-TEL-PAUSE-RESUME-SUR-LA-DUREE-F1 (Hugo, 22 Dec 2026): paused on a
    // phone lying down, the summary ran over the time bar.
    it.each(PHONES.filter((phone) => phone.queries.includes(TURNED)))(
        'the pause screen’s text, $name: stops above the time, and stays close',
        (phone) => {
            const place = px(
                [PAUSE],
                [[':host'], [PHONE]],
                'padding-bottom',
                phone
            );
            const floor = timeAboveTheBar(phone);
            expect(place).toBeGreaterThanOrEqual(floor);
            expect(place).toBeLessThanOrEqual(floor + 8);
        }
    );

    it('the pause screen’s text: whole lines, in any height left free', () => {
        const over: string[] = [];
        for (const compact of [false, true]) {
            for (let height = 0; height <= 700; height++) {
                const { takes, hidden, lines } = pauseText(height, compact);
                // Without the room of the title and the episode, no text.
                if (hidden ? height >= 80 : !(takes <= height)) {
                    over.push(`${height}px: ${lines} take ${takes}px`);
                }
            }
        }
        expect(over).toEqual([]);
        expect(pauseText(700, false)).toMatchObject({
            lines: [5, 2, 5],
            clamps: [
                'var(--title-lines)',
                'var(--episode-lines)',
                'var(--summary-lines)',
            ],
        });
        // A phone of 915 × 412 lying down.
        expect(pauseText(412 - 64 - 166, false).lines).toEqual([2, 1, 4]);
    });

    // The mobile app, 3.31: 48 px under the finger, the drawing untouched.
    it('answers over 48 px: « Épisode suivant », « Recommencer » and their ✕', () => {
        const zone = (file: string, selector: string) =>
            sheet(file)
                .filter((rule) => rule.selectors.includes(`${selector}::after`))
                .map((rule) => rule.body)
                .join(' ');
        const [[next], [offer]] = FLOATING;
        expect(
            zone(next, ':host(.player-up-next--phone) .player-up-next__button')
        ).toContain('height: max(100%, 48px);');
        // 18 px drawn, 16 inside its frame: 16 + 28 + 4.
        expect(
            zone(next, ':host(.player-up-next--phone) .player-up-next__close')
        ).toContain('inset: -28px -12px -4px -12px;');
        for (const part of ['restart', 'close']) {
            expect(zone(offer, `.player-resume-offer__${part}`)).toContain(
                'height: max(100%, 48px);'
            );
        }
        // They share the 12 px between them.
        expect(zone(offer, '.player-resume-offer__restart')).toContain(
            'width: max(100%, calc(100% + 12px));'
        );
        expect(zone(offer, '.player-resume-offer__close')).toContain(
            'left: -6px;'
        );
    });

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
