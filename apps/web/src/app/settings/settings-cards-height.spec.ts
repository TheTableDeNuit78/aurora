import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Hugo, 6 Dec 2026 at 23:05: the settings cards were too tall, too much void
// above and below (TMDB, « Commandes unifiées », « Reconnaître les films »).
// A card is the mock-up's `.i3-carte` (notes/maquettes-validees/reglages.html,
// line 69: `padding:18px 20px;border-radius:16px`). Unlike the mock-up's grid
// (line 180, stretched by default, where neighbours hold similar content),
// each card keeps its own height, as Hugo asked on 6 Dec 2026 at 23:05:
// stretched to its row, a switch beside a key field or a list stood about 125
// to 230px tall (his captures, read by eye; the css sum gives 232px), its lines
// centred in the void. A row of switches alone stays stretched, as in the
// mock-up (line 216): its cards hold the same kind of content (a title, a
// sentence, a switch).

// The web tests run as ES modules (no __dirname): from the workspace root, as
// from apps/web.
const SETTINGS_CANDIDATES = [
    resolve(process.cwd(), 'apps/web/src/app/settings'),
    resolve(process.cwd(), 'src/app/settings'),
];
const SETTINGS_DIRECTORY =
    SETTINGS_CANDIDATES.find((candidate) =>
        existsSync(join(candidate, 'settings-rows.scss'))
    ) ?? SETTINGS_CANDIDATES[0];

function readStyle(file: string): string {
    return readFileSync(join(SETTINGS_DIRECTORY, file), 'utf8').replace(
        /\r\n/g,
        '\n'
    );
}

/** The own declarations (`name: value`) of a top-level rule. */
function ruleDeclarations(
    scss: string,
    selector: string
): Record<string, string> {
    const start = scss.indexOf(`\n${selector} {\n`);
    const end = scss.indexOf('\n}\n', start);
    const found: Record<string, string> = {};
    if (start < 0 || end < 0) {
        return found;
    }
    for (const line of scss.slice(start, end).split('\n')) {
        const match = /^ {4}([a-z-]+):\s*(.+);$/.exec(line);
        if (match) {
            found[match[1]] = match[2];
        }
    }
    return found;
}

interface StyleDeclaration {
    line: number;
    selectors: string[];
    property: string;
    value: string;
}

/** A selector list split on its top-level commas only: `:is(h3, h4)`
 *  (settings-rows.scss) or `[data-x="a,b"]` stays one selector, and a
 *  bracket or a parenthesis between quotes (`[title="a)b"]`) is text, as
 *  is an escaped character (`\"`, `\,`). */
function splitSelectors(list: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let quote = '';
    let current = '';
    let escaped = false;
    for (const char of list) {
        const literal: boolean = escaped;
        escaped = !literal && char === '\\';
        if (literal || escaped) {
            // an escaped character (`\"`, `\,`) is text
        } else if (quote) {
            quote = char === quote ? '' : quote;
        } else if (char === '"' || char === "'") {
            quote = char;
        } else if (char === '(' || char === '[') {
            depth += 1;
        } else if (char === ')' || char === ']') {
            depth -= 1;
        }
        if (char === ',' && depth === 0 && !quote && !literal) {
            parts.push(current.trim());
            current = '';
        } else {
            current += char;
        }
    }
    parts.push(current.trim());
    return parts.filter((part) => part.length > 0);
}

/** Every declaration of a settings style with the full selectors it applies
 *  to: selector lists joined, `&` and nesting resolved, at-rules (`@media`,
 *  `@container`, `@keyframes`) transparent. `firstLine` is the line of the
 *  file the text starts on. A statement written over several lines is read
 *  whole, at its first line: a declaration up to its `;` (the last one of
 *  a rule may go without it); a `/* … *\/` comment is skipped, even over
 *  several lines. A rule written on one line, a brace inside a line, or a
 *  statement still open at a `}` throws rather than pass unseen. */
function declarationsIn(source: string, firstLine = 1): StyleDeclaration[] {
    const found: StyleDeclaration[] = [];
    const stack: string[][] = [];
    let pending = '';
    let pendingLine = 0;
    let inComment = false;
    // A property in any case (`Min-Height`), a custom one too (`--gap-2`).
    const declaration = /^(-{0,2}[a-zA-Z][a-zA-Z0-9_-]*)\s*:\s*(.*?);?$/;
    const keep = (parents: string[], match: RegExpExecArray | null) => {
        if (match && parents.length > 0) {
            found.push({
                line: firstLine + pendingLine,
                selectors: parents,
                property: match[1].startsWith('--')
                    ? match[1]
                    : match[1].toLowerCase(),
                value: match[2],
            });
        }
    };
    source.split(/\r?\n/).forEach((raw, index) => {
        let text = raw;
        if (inComment) {
            const end = text.indexOf('*/');
            if (end < 0) {
                return;
            }
            text = text.slice(end + 2);
            inComment = false;
        }
        // The `//` first: `// src/**/*.scss` opens no comment. Kept when
        // glued to a word (`url(https://…)`), with the `;` or brace before.
        text = text
            .replace(/\/\*.*?\*\//g, '')
            .replace(/(^|[\s;{}])\/\/.*$/, '$1');
        const opening = text.indexOf('/*');
        if (opening >= 0) {
            text = text.slice(0, opening);
            inComment = true;
        }
        const line = text.trim();
        // A rule on one line (`.x { a: b; }`) or a brace inside a line
        // is not read here: it throws rather than pass unseen (a scss
        // `#{…}` aside).
        const shape = line.replace(/#\{[^}]*\}/g, '');
        if (
            shape.replace(/[^{}]/g, '').length > 1 ||
            (shape.includes('{') && !shape.endsWith('{')) ||
            (shape.includes('}') && !shape.startsWith('}'))
        ) {
            throw new Error(
                `a brace inside a line is not read (a rule on one line?): line ${firstLine + index}: ${line}`
            );
        }
        const parents = stack.length > 0 ? stack[stack.length - 1] : [];
        if (pending === '') {
            pendingLine = index;
        }
        if (line.endsWith(',')) {
            pending += `${line} `;
        } else if (line.endsWith('{')) {
            const own = `${pending}${line.slice(0, -1)}`.trim();
            pending = '';
            if (own.startsWith('@')) {
                stack.push(parents);
                return;
            }
            const resolved: string[] = [];
            for (const part of splitSelectors(own)) {
                for (const outer of parents.length > 0 ? parents : ['']) {
                    resolved.push(
                        part.includes('&')
                            ? part.split('&').join(outer)
                            : `${outer} ${part}`.trim()
                    );
                }
            }
            stack.push(resolved);
        } else if (line.startsWith('}')) {
            // The last declaration of a rule may go without its `;`;
            // anything else still open here throws.
            const open = pending.trim();
            const last =
                open.split('(').length === open.split(')').length &&
                !open.endsWith(',')
                    ? declaration.exec(open)
                    : null;
            if (pending !== '' && (last === null || parents.length === 0)) {
                throw new Error(
                    `a statement is not closed: line ${firstLine + pendingLine}: ${pending.trim()}`
                );
            }
            keep(parents, last);
            pending = '';
            stack.pop();
        } else if (line) {
            // A statement goes on until it closes: a selector at its `{`,
            // a declaration at its `;`. So a value on the next lines
            // (`transition:` then `background 0.15s ease,`,
            // settings.component.scss:187-189, or `grid-template-areas:`
            // then `'a b'` then `'c d';`), a first line ending with a comma
            // (`min-height: max(40px,`) and a selector cut inside its
            // parentheses (settings.component.scss:16-18), even on a
            // `li:hover` line, are read whole, at their first line.
            const rest = `${pending}${line}`;
            if (!line.endsWith(';')) {
                pending = `${rest} `;
                return;
            }
            pending = '';
            keep(parents, declaration.exec(rest));
        }
    });
    return found;
}

/** Every declaration of a settings style file (`readStyle`: its line ends
 *  made `\n`), at its line in the file. */
function declarationsOf(file: string): StyleDeclaration[] {
    try {
        return declarationsIn(readStyle(file));
    } catch (error) {
        throw new Error(`${file}: ${(error as Error).message}`, {
            cause: error,
        });
    }
}

/** The last compound of a selector: cut at its top-level combinators only,
 *  so `:has(> .x)`, `:nth-child(2n+1)` or `[class~="x"]` stay whole. */
function subjectOf(selector: string): string {
    let depth = 0;
    let start = 0;
    for (let index = 0; index < selector.length; index += 1) {
        const char = selector[index];
        if (char === '(' || char === '[') {
            depth += 1;
        } else if (char === ')' || char === ']') {
            depth -= 1;
        } else if (depth === 0 && /[\s>+~]/.test(char)) {
            start = index + 1;
        }
    }
    return selector.slice(start);
}

/** The subject without its `:has()`/`:not()`, nested ones too: they do not
 *  change what the rule styles. `:is()`/`:where()` keep their content. */
function bareSubjectOf(selector: string): string {
    let subject = subjectOf(selector);
    let previous = '';
    while (subject !== previous) {
        previous = subject;
        subject = subject.replace(/:(has|not)\([^()]*\)/g, '');
    }
    return subject;
}

/** What a rule styles: its bare subject, where each `:is()`/`:where()`
 *  — several, nested, or inside a `:not()` — gives one subject per
 *  selector inside, put back in its place (`:is(.a .b, .c)` gives `|.b|`
 *  and `|.c|`; `.x:is(li, .y)` gives `.x|li|` and `.x|.y|`). The `|`
 *  keeps the names apart: `.x` then `li` must not read `.xli`. */
function subjectsOf(selector: string): string[] {
    const subject = bareSubjectOf(selector);
    const inner = /:(is|where)\(((?:[^()]|\([^()]*\))*)\)/.exec(subject);
    if (!inner) {
        return [subject];
    }
    const before = subject.slice(0, inner.index);
    const after = subject.slice(inner.index + inner[0].length);
    return splitSelectors(inner[2]).reduce<string[]>(
        (subjects, part) =>
            subjects.concat(
                subjectsOf(`${before}|${subjectOf(part)}|${after}`)
            ),
        []
    );
}

/** A pseudo-element, with `::` or with the one colon CSS 2 allowed. */
const PSEUDO_ELEMENT = /::|:(before|after|first-line|first-letter)(?![\w-])/;

/** The card itself — `.setting-item` or `.settings-card`, bare or with a
 *  `--modifier`, also as the subject of a selector inside `:is()` or
 *  `:where()` — is the subject of the selector, not a part inside it:
 *  neither `.setting-item :is(h3, h4)` (its subject is `:is(h3, h4)`), nor
 *  `:is(.setting-item .x)` (its subject is `.x`), nor a pseudo-element
 *  such as `.setting-item::after` or `.setting-item:after`. */
function stylesACard(selectors: string[]): boolean {
    return selectors.some((selector) =>
        subjectsOf(selector).some(
            (subject) =>
                !PSEUDO_ELEMENT.test(subject) &&
                /\.(setting-item|settings-card)(--[a-z0-9-]+)?(?![\w-])/.test(
                    subject
                )
        )
    );
}

const isCardGrid = (selectors: string[]): boolean =>
    selectors.some((selector) =>
        /(^|[\s>])\.settings-card(--[a-z0-9-]+)?:has\(> \.setting-item\)$/.test(
            selector
        )
    );

/** Only a row of switches may stay stretched, as in the mock-up (line 216). */
const isSwitchRow = (selectors: string[]): boolean =>
    selectors.every((selector) =>
        /(^|[\s>])\.settings-card--switches:has\(> \.setting-item\)$/.test(
            selector
        )
    );

/** A rule on a `.settings-card` itself (any modifier, attribute or state),
 *  also as the subject of a selector inside `:is()` or `:where()` — never
 *  `:is(.settings-card .x)` (its subject is `.x`) nor a pseudo-element such
 *  as `.settings-card::before` or `.settings-card:before`: its
 *  `align-items` places the cards of its grid, and a `display` other than
 *  `grid` undoes that grid. */
const isCardSubject = (selectors: string[]): boolean =>
    selectors.some((selector) =>
        subjectsOf(selector).some(
            (subject) =>
                !PSEUDO_ELEMENT.test(subject) &&
                /\.settings-card(--[a-z0-9-]+)?(?![\w-])/.test(subject)
        )
    );

/** What gives a card a height of its own: a size, a cap under its content
 *  (max-*), an intrinsic size (with `content-visibility: auto`), a ratio, or
 *  a place that stretches it across rows. */
const CARD_SIZE =
    /^(height|min-height|max-height|block-size|min-block-size|max-block-size|contain-intrinsic-(size|height|block-size)|aspect-ratio|align-self|place-self|grid-row(-start|-end)?|grid-area)$/;

function settingsStyles(): string[] {
    return readdirSync(SETTINGS_DIRECTORY).filter((name) =>
        name.endsWith('.scss')
    );
}

interface FileDeclaration {
    file: string;
    declaration: StyleDeclaration;
}

/** The declarations of one component's inline `styles:`, at their lines in
 *  its file. A style this spec cannot read (a quoted rule other than the
 *  host one-liner, a second template, joined by `,` or `+`, a template cut
 *  by an escaped backtick, or a second `styles:` in the file) throws
 *  instead of passing unseen; so does a rule it cannot read, the file named. */
function inlineDeclarations(file: string, text: string): StyleDeclaration[] {
    const block = /\bstyles:\s*\[?\s*`([^`]*)`/.exec(text);
    const unread =
        (text.match(/\bstyles:/g) || []).length > 1 ||
        (block
            ? block[1].endsWith('\\') ||
              /^\s*[,+]\s*[`'"]/.test(text.slice(block.index + block[0].length))
            : /\bstyles:/.test(text) &&
              !/\bstyles:\s*\[\s*':host \{ display: contents; \}'\s*\]/.test(
                  text
              ));
    if (unread) {
        throw new Error(`${file}: an inline style this spec cannot read`);
    }
    if (!block) {
        return [];
    }
    const start = block.index + block[0].indexOf('`') + 1;
    try {
        return declarationsIn(
            block[1],
            text.slice(0, start).split('\n').length
        );
    } catch (error) {
        throw new Error(`${file}: ${(error as Error).message}`, {
            cause: error,
        });
    }
}

/** The style files a component names outside this folder's `./<name>.scss`
 *  (`../x.scss`, a `.css`): this spec does not read them. */
function styleFilesOutside(text: string): string[] {
    const urls = /\bstyleUrls?:\s*(\[[^\]]*\]|'[^']*')/.exec(text);
    return (urls ? urls[1].match(/'[^']*'/g) || [] : []).filter(
        (url) => !/^'\.\/[\w.-]+\.scss'$/.test(url)
    );
}

/** Every declaration of the settings styles: the `.scss` files and the
 *  inline `styles:` of the components (settings-firebase-backup.component.ts
 *  styles a card there), each at its line in its file. A one-line rule in a
 *  quoted string (`':host { display: contents; }'`) is not read. Only the
 *  files of the folder itself are read (`test-stubs/` holds no style); a
 *  style the spec cannot read throws: an inline one (inlineDeclarations),
 *  or a style file outside the folder or not `.scss` (styleFilesOutside). */
function settingsDeclarations(): FileDeclaration[] {
    const all: FileDeclaration[] = [];
    for (const file of settingsStyles()) {
        for (const declaration of declarationsOf(file)) {
            all.push({ file, declaration });
        }
    }
    for (const file of readdirSync(SETTINGS_DIRECTORY)) {
        if (!file.endsWith('.ts') || file.endsWith('.spec.ts')) {
            continue;
        }
        const text = readStyle(file);
        const outside = styleFilesOutside(text);
        if (outside.length > 0) {
            throw new Error(
                `${file}: a style file this spec does not read: ${outside.join(', ')}`
            );
        }
        for (const declaration of inlineDeclarations(file, text)) {
            all.push({ file, declaration });
        }
    }
    return all;
}

describe('Settings cards keep the mock-up height (Hugo, 6 Dec 2026)', () => {
    const rows = readStyle('settings-rows.scss');

    it('tells a card from a part inside it, and finds the real card rules', () => {
        expect(stylesACard(['.setting-item'])).toBe(true);
        expect(stylesACard(['.setting-item--list'])).toBe(true);
        expect(
            stylesACard(['.setting-item:has(> .setting-item__toggle)'])
        ).toBe(true);
        expect(stylesACard(['.settings-card > :is(.setting-item, .x)'])).toBe(
            true
        );
        expect(stylesACard(['.setting-item:nth-child(2n+1)'])).toBe(true);
        expect(stylesACard(['.setting-item:has(> .a:not(.b))'])).toBe(true);
        expect(stylesACard(['.setting-item > mat-icon'])).toBe(false);
        expect(stylesACard(['.setting-item :is(h3, h4)'])).toBe(false);
        expect(stylesACard(['.setting-item__meta :is(h3, h4)'])).toBe(false);
        expect(stylesACard(['.setting-item::after'])).toBe(false);
        expect(stylesACard(['.settings-card > :is(.setting-item .x)'])).toBe(
            false
        );
        expect(stylesACard(['.setting-item:after'])).toBe(false);
        // Each subject of an `:is()`/`:where()` in its place: `li` glued to
        // the card is no `.setting-itemli`.
        expect(stylesACard(['.setting-item:is(li, div)'])).toBe(true);
        expect(stylesACard([':is(li).setting-item'])).toBe(true);
        expect(stylesACard(['.x:is(.a):is(.setting-item .y)'])).toBe(false);
        expect(stylesACard([':is(.setting-item .y, :is(.a))'])).toBe(false);
        expect(
            stylesACard([
                '.settings-card > :is(.setting-item:nth-child(2n) .x)',
            ])
        ).toBe(false);
        expect(stylesACard(['.x:not(:is(.a, .setting-item))'])).toBe(false);
        expect(stylesACard(['.settings-card > :where(.setting-item .x)'])).toBe(
            false
        );
        expect(stylesACard(['.setting-item:is(:hover, :focus-within)'])).toBe(
            true
        );
        expect(stylesACard(['.setting-item:before'])).toBe(false);
        expect(stylesACard(['.setting-item:first-line'])).toBe(false);
        expect(stylesACard(['.setting-item:first-letter'])).toBe(false);
        expect(stylesACard([':is(.x, .setting-item)::after'])).toBe(false);
        expect(
            stylesACard([
                '.settings-card:has(> .setting-item) > :not(.setting-item)',
            ])
        ).toBe(false);
        expect(splitSelectors('.a, :is(h3, h4), .b')).toEqual([
            '.a',
            ':is(h3, h4)',
            '.b',
        ]);
        expect(splitSelectors('[data-x="a,b"], .y')).toEqual([
            '[data-x="a,b"]',
            '.y',
        ]);
        expect(splitSelectors('[title="a)b"], .y')).toEqual([
            '[title="a)b"]',
            '.y',
        ]);
        expect(splitSelectors("[title='a)b'], .y")).toEqual([
            "[title='a)b']",
            '.y',
        ]);
        expect(splitSelectors('[title="it\'s )"], .y')).toEqual([
            '[title="it\'s )"]',
            '.y',
        ]);
        expect(splitSelectors(`[title='a"b)'], .y`)).toEqual([
            `[title='a"b)']`,
            '.y',
        ]);
        expect(splitSelectors('.a#{"x,y"}, .b')).toEqual(['.a#{"x,y"}', '.b']);
        expect(splitSelectors('[title="a\\")b"], .c\\,d, .y')).toEqual([
            '[title="a\\")b"]',
            '.c\\,d',
            '.y',
        ]);
        expect(
            ['aspect-ratio', 'grid-area'].filter(
                (property) => !CARD_SIZE.test(property)
            )
        ).toEqual([]);
        expect(
            ['max-height', 'max-block-size'].filter(
                (property) => !CARD_SIZE.test(property)
            )
        ).toEqual([]);
        expect(
            [
                'contain-intrinsic-size',
                'contain-intrinsic-height',
                'contain-intrinsic-block-size',
            ].filter((property) => !CARD_SIZE.test(property))
        ).toEqual([]);
        expect(CARD_SIZE.test('contain-intrinsic-width')).toBe(false);
        expect(isCardSubject(['.settings-card[data-setting-id]'])).toBe(true);
        expect(isCardSubject(['.settings-card--danger > .setting-item'])).toBe(
            false
        );
        expect(
            isCardSubject([
                '.settings-card:has(> .setting-item) > :not(.setting-item)',
            ])
        ).toBe(false);
        expect(isCardSubject([':is(.settings-card .x)'])).toBe(false);
        expect(isCardSubject(['.settings-card:before'])).toBe(false);
        expect(isCardSubject(['.settings-card:where(section)'])).toBe(true);
        expect(isCardSubject([':is(.settings-card, .x)'])).toBe(true);
        expect(isCardSubject(['.settings-card:first-child'])).toBe(true);
        expect(isCardSubject(['.settings-card:first-letter'])).toBe(false);
        // Not vacuous: the parser does reach the real card and grid rules.
        const rules = declarationsOf('settings-rows.scss');
        expect(
            rules.some(
                (d) => d.property === 'padding' && stylesACard(d.selectors)
            )
        ).toBe(true);
        expect(
            rules.some(
                (d) =>
                    d.property === 'align-items' &&
                    d.value === 'start' &&
                    isCardGrid(d.selectors)
            )
        ).toBe(true);
        // ...and the inline styles of the components, in both forms, at their real lines.
        const inline = settingsDeclarations().filter(({ file }) =>
            file.endsWith('.ts')
        );
        expect(
            inline.some(
                ({ file, declaration }) =>
                    file === 'settings-firebase-backup.component.ts' &&
                    declaration.property === 'grid-column' &&
                    stylesACard(declaration.selectors)
            )
        ).toBe(true);
        // The line of a text in a file, counted apart from the parser.
        const lineOf = (file: string, text: string): number =>
            readStyle(file)
                .split('\n')
                .findIndex((line) => line.trim() === text) + 1;
        expect(
            inline.find(
                ({ file, declaration }) =>
                    file === 'settings-firebase-backup.component.ts' &&
                    declaration.property === 'grid-column' &&
                    stylesACard(declaration.selectors)
            )?.declaration.line
        ).toBe(
            lineOf(
                'settings-firebase-backup.component.ts',
                'grid-column: 1 / -1;'
            )
        );
        // The dialog's first `margin: 0;`, at its line, wherever it moves.
        expect(
            inline.find(
                ({ file, declaration }) =>
                    file === 'settings-unsaved-changes-dialog.component.ts' &&
                    declaration.property === 'margin'
            )?.declaration.line
        ).toBe(
            lineOf('settings-unsaved-changes-dialog.component.ts', 'margin: 0;')
        );
        expect(() =>
            inlineDeclarations(
                'x.ts',
                "styles: ['.setting-item { min-height: 90px; }'],"
            )
        ).toThrow('x.ts');
        expect(() =>
            inlineDeclarations(
                'x.ts',
                'styles: [`.a { color: red; }`, `.setting-item { min-height: 90px; }`],'
            )
        ).toThrow('x.ts');
        expect(
            inlineDeclarations(
                'x.ts',
                "styles: [':host { display: contents; }'],"
            )
        ).toEqual([]);
        expect(() =>
            inlineDeclarations(
                'x.ts',
                "styles: [`\n.a {\n    color: red;\n}\n`],\nstyles: ['.setting-item { min-height: 90px; }'],"
            )
        ).toThrow('x.ts');
        expect(() =>
            inlineDeclarations(
                'x.ts',
                'styles: `\n.a {\n    color: red;\n}\n` + `\n.setting-item {\n    min-height: 90px;\n}\n`,'
            )
        ).toThrow('x.ts');
        expect(() =>
            inlineDeclarations(
                'x.ts',
                'styles: `.setting-item { min-height: 90px; }`,'
            )
        ).toThrow(/^x\.ts: a brace inside a line is not read .*: line 1/);
        expect(
            styleFilesOutside(
                "styleUrls: ['./a.scss', '../b.scss', './c.css'],"
            )
        ).toEqual(["'../b.scss'", "'./c.css'"]);
        expect(styleFilesOutside("styleUrl: './a.scss',")).toEqual([]);
    });

    it('reads a selector cut inside its parentheses, and a value on its next lines or after a comma', () => {
        const cut = declarationsIn(
            [
                '.setting-item:not(',
                '    .x',
                ') {',
                '    min-height: 40px;',
                '}',
            ].join('\n')
        );
        expect(cut).toEqual([
            {
                line: 4,
                selectors: ['.setting-item:not( .x )'],
                property: 'min-height',
                value: '40px',
            },
        ]);
        expect(stylesACard(cut[0].selectors)).toBe(true);
        const next = declarationsIn(
            [
                '.setting-item {',
                '    min-height:',
                '        calc(100% - 2px);',
                '}',
            ].join('\n')
        );
        expect(next.map(({ property }) => property)).toEqual(['min-height']);
        expect(next).toEqual([
            {
                line: 2,
                selectors: ['.setting-item'],
                property: 'min-height',
                value: 'calc(100% - 2px)',
            },
        ]);
        const comma = declarationsIn(
            [
                '.setting-item {',
                '    min-height: max(40px,',
                '        2rem);',
                '}',
            ].join('\n')
        );
        expect(comma).toEqual([
            {
                line: 2,
                selectors: ['.setting-item'],
                property: 'min-height',
                value: 'max(40px, 2rem)',
            },
        ]);
        const quoted = declarationsIn(
            [
                '.setting-item {',
                "    content: '(';",
                '    min-height: 1px;',
                '}',
            ].join('\n')
        );
        expect(quoted.map(({ property }) => property)).toEqual([
            'content',
            'min-height',
        ]);
        const tag = declarationsIn(
            [
                '.settings-card:is(',
                '    li:hover',
                ') {',
                '    min-height: 1px;',
                '}',
            ].join('\n')
        );
        expect(tag.map(({ selectors }) => selectors)).toEqual([
            ['.settings-card:is( li:hover )'],
        ]);
        const opened = declarationsIn(
            ['li:not(', '    .x', ') {', '    min-height: 1px;', '}'].join('\n')
        );
        expect(opened.map(({ selectors }) => selectors)).toEqual([
            ['li:not( .x )'],
        ]);
        // An empty custom property closed by its `;` swallows nothing.
        const empty = declarationsIn(
            ['.setting-item {', '    --x: ;', '    height: 1px;', '}'].join(
                '\n'
            )
        );
        expect(empty).toEqual([
            {
                line: 2,
                selectors: ['.setting-item'],
                property: '--x',
                value: '',
            },
            {
                line: 3,
                selectors: ['.setting-item'],
                property: 'height',
                value: '1px',
            },
        ]);
        // A value over several lines without a comma is read whole, and the
        // last declaration of a rule may go without its `;`.
        const areas = declarationsIn(
            [
                '.setting-item {',
                '    grid-template-areas:',
                "        'a b'",
                "        'c d';",
                '    height: 1px',
                '}',
            ].join('\n')
        );
        expect(areas).toEqual([
            {
                line: 2,
                selectors: ['.setting-item'],
                property: 'grid-template-areas',
                value: "'a b' 'c d'",
            },
            {
                line: 5,
                selectors: ['.setting-item'],
                property: 'height',
                value: '1px',
            },
        ]);
        // A property in any case, a custom one with a digit.
        expect(
            declarationsIn(
                [
                    '.setting-item {',
                    '    --gap-2: 4px;',
                    '    Min-Height: 1px;',
                    '}',
                ].join('\n')
            ).map(({ property }) => property)
        ).toEqual(['--gap-2', 'min-height']);
    });

    it('skips a comment over several lines, and a `//` glued to a line', () => {
        const spanned = declarationsIn(
            [
                '.setting-item {',
                '    /* the old (row',
                '    */',
                '    height: 1px;',
                '}',
            ].join('\n')
        );
        expect(spanned).toEqual([
            {
                line: 4,
                selectors: ['.setting-item'],
                property: 'height',
                value: '1px',
            },
        ]);
        const commented = declarationsIn(
            [
                '.setting-item {',
                '    /*',
                '    min-height: 2px;',
                '    */',
                '}',
            ].join('\n')
        );
        expect(commented).toEqual([]);
        expect(
            declarationsIn(
                ['.setting-item {// a note', '    height: 1px;// x', '}'].join(
                    '\n'
                )
            )
        ).toEqual([
            {
                line: 2,
                selectors: ['.setting-item'],
                property: 'height',
                value: '1px',
            },
        ]);
    });

    it('keeps a url whole and drops a block comment of one line', () => {
        expect(
            declarationsIn(
                [
                    '.setting-item {',
                    '    background: url(https://x.test/a.png); /* a (note */',
                    '    min-height: 1px;',
                    '}',
                ].join('\n')
            )
        ).toEqual([
            {
                line: 2,
                selectors: ['.setting-item'],
                property: 'background',
                value: 'url(https://x.test/a.png)',
            },
            {
                line: 3,
                selectors: ['.setting-item'],
                property: 'min-height',
                value: '1px',
            },
        ]);
    });

    it('reads a text with Windows line ends', () => {
        const crlf = declarationsIn(
            ['// a note, (', '.setting-item {', '    height: 1px;', '}'].join(
                '\r\n'
            )
        );
        expect(crlf).toEqual([
            {
                line: 3,
                selectors: ['.setting-item'],
                property: 'height',
                value: '1px',
            },
        ]);
    });

    it('throws on a rule written on one line instead of passing it unseen', () => {
        expect(() =>
            declarationsIn('.setting-item { min-height: 40px; }')
        ).toThrow('line 1: .setting-item { min-height: 40px; }');
        expect(() =>
            declarationsIn(
                ['.setting-item {', '    min-height: 40px; }'].join('\n')
            )
        ).toThrow('line 2: min-height: 40px; }');
        // At its line in the file, for an inline style.
        expect(() =>
            declarationsIn(
                ['.setting-item {', '    min-height: 40px; }'].join('\n'),
                40
            )
        ).toThrow('line 41: min-height: 40px; }');
        // Each condition of the guard alone: a brace opening inside a line,
        // and a closing brace then a new rule on one line.
        expect(() =>
            declarationsIn(
                ['.setting-item { min-height: 40px;', '}'].join('\n')
            )
        ).toThrow('line 1: .setting-item { min-height: 40px;');
        expect(() =>
            declarationsIn(
                [
                    '.a {',
                    '} .setting-item {',
                    '    min-height: 40px;',
                    '}',
                ].join('\n')
            )
        ).toThrow('line 2: } .setting-item {');
        // A statement still open at its rule's end is not dropped unseen.
        expect(() =>
            declarationsIn(
                [
                    '.a {',
                    '    min-height: max(1px,',
                    '}',
                    '.setting-item {',
                    '    height: 1px;',
                    '}',
                ].join('\n')
            )
        ).toThrow(/not closed: line 2/);
        // A scss interpolation (`#{…}`) is no brace of the rule: it is read.
        expect(
            declarationsIn(
                ['.setting-item-#{$name} {', '    padding: 0;', '}'].join('\n')
            )
        ).toEqual([
            {
                line: 2,
                selectors: ['.setting-item-#{$name}'],
                property: 'padding',
                value: '0',
            },
        ]);
    });

    it('keeps a `$` of the parent selector when it resolves `&`', () => {
        const nested = declarationsIn(
            [
                ".setting-item[href$='x'] {",
                '    &:hover {',
                '        height: 1px;',
                '    }',
                '}',
            ].join('\n')
        );
        expect(nested.map(({ selectors }) => selectors)).toEqual([
            [".setting-item[href$='x']:hover"],
        ]);
        // `$=` is no replacement pattern of `String.replace`; `$'` is (it
        // would insert the `:hover` that follows `&`).
        const pattern = declarationsIn(
            [
                '.setting-item[data-x="$\'"] {',
                '    &:hover {',
                '        height: 1px;',
                '    }',
                '}',
            ].join('\n')
        );
        expect(pattern.map(({ selectors }) => selectors)).toEqual([
            ['.setting-item[data-x="$\'"]:hover'],
        ]);
    });

    it('pads the common setting card 18px by 20px (a list card has none), with no height of its own', () => {
        // A guard: the padding already matched the mock-up; the fix is the grid's align-items below.
        const card = ruleDeclarations(rows, '.setting-item');

        expect(card['padding']).toBe('18px 20px');
        expect(card['border-radius']).toBe('16px');
        expect(card['min-height']).toBeUndefined();
        expect(card['height']).toBeUndefined();
        expect(card['block-size']).toBeUndefined();
        const rowDeclarations = declarationsOf('settings-rows.scss');
        const listPadding = rowDeclarations
            .filter(
                ({ selectors, property }) =>
                    property === 'padding' &&
                    selectors.length === 1 &&
                    selectors[0] === '.setting-item--list'
            )
            .map(({ value }) => value);
        expect(listPadding).toEqual(['0']);
        // Both classes sit on the list card with the same weight: the later
        // rule wins, so every padding of `.setting-item` (in an at-rule or
        // a selector list too) comes before the list card's.
        const paddingLines = (selector: string): number[] =>
            rowDeclarations
                .filter(
                    ({ selectors, property }) =>
                        property === 'padding' && selectors.includes(selector)
                )
                .map(({ line }) => line);
        const commonLines = paddingLines('.setting-item');
        const listLines = paddingLines('.setting-item--list');
        expect(commonLines.length).toBeGreaterThan(0);
        expect(listLines).toHaveLength(1);
        expect(listLines[0]).toBeGreaterThan(Math.max(...commonLines));
        expect(
            rowDeclarations
                .filter(
                    ({ selectors, property }) =>
                        property.startsWith('padding-') &&
                        selectors.some(
                            (selector) =>
                                selector === '.setting-item' ||
                                selector === '.setting-item--list'
                        )
                )
                .map(({ line, property }) => `${line} ${property}`)
        ).toEqual([]);
    });

    it('lets each card of a grid keep its own height instead of its row', () => {
        const grid = ruleDeclarations(
            rows,
            '.settings-card:has(> .setting-item)'
        );

        expect(grid['display']).toBe('grid');
        expect(grid['align-items']).toBe('start');
        expect(grid['gap']).toBe('14px');
    });

    it('keeps a row of switches stretched, as in the mock-up (line 216)', () => {
        const switches = ruleDeclarations(
            rows,
            '.settings-card--switches:has(> .setting-item)'
        );

        expect(switches['align-items']).toBe('stretch');
    });

    it('gives no settings card a height, a minimum height, its own alignment or its own rows in any settings style', () => {
        const offenders: string[] = [];
        for (const { file, declaration } of settingsDeclarations()) {
            const { line, selectors, property, value } = declaration;
            if (CARD_SIZE.test(property) && stylesACard(selectors)) {
                offenders.push(`${file}:${line} ${property}: ${value}`);
            }
        }

        expect(offenders).toEqual([]);
    });

    it('never lets a later rule realign or relayout the cards of a grid (only a row of switches stays stretched)', () => {
        const overrides: string[] = [];
        for (const { file, declaration } of settingsDeclarations()) {
            const { line, selectors, property, value } = declaration;
            const realigns =
                isCardSubject(selectors) &&
                ((property === 'align-items' &&
                    value !== 'start' &&
                    !(value === 'stretch' && isSwitchRow(selectors))) ||
                    property === 'place-items');
            const relayouts =
                isCardSubject(selectors) &&
                property === 'display' &&
                value !== 'grid';
            if (realigns || relayouts) {
                overrides.push(`${file}:${line} ${property}: ${value}`);
            }
        }

        expect(overrides).toEqual([]);
    });

    it('keeps the grid at start and only the row of switches stretched, in this order', () => {
        const alignments: string[] = [];
        for (const { file, declaration } of settingsDeclarations()) {
            const { selectors, property, value } = declaration;
            if (property === 'align-items' && isCardSubject(selectors)) {
                alignments.push(`${file} ${selectors.join(', ')}: ${value}`);
            }
        }

        expect(alignments).toEqual([
            'settings-rows.scss .settings-card:has(> .setting-item): start',
            'settings-rows.scss .settings-card--switches:has(> .setting-item): stretch',
        ]);
    });

    it('puts only switches in a row of switches, or its stretch brings the void back', () => {
        const strays: string[] = [];
        const seen: string[] = [];
        for (const name of readdirSync(SETTINGS_DIRECTORY).filter((n) =>
            n.endsWith('.component.html')
        )) {
            const html = readFileSync(join(SETTINGS_DIRECTORY, name), 'utf8');
            for (const after of html
                .split('settings-card--switches')
                .slice(1)) {
                seen.push(name);
                // A card or a row, wherever its class sits in the attribute.
                const card = after.split(
                    /\bclass="(?:[^"]*\s)?settings-card(?=["\s])/
                )[0];
                // Each row carries its own switch: the whole class name,
                // never a longer one such as `setting-item__toggle-hint`.
                const rows = card
                    .split(/\bclass="(?:[^"]*\s)?setting-item(?=["\s])/)
                    .slice(1);
                const withoutSwitch = rows.filter(
                    (row) => !/\bsetting-item__toggle(?![\w-])/.test(row)
                ).length;
                if (withoutSwitch > 0) {
                    strays.push(
                        `${name}: ${withoutSwitch} of ${rows.length} rows without a switch`
                    );
                }
            }
        }

        // The rows of switches are found: an empty search would pass.
        expect([...seen].sort()).toEqual([
            'settings-dashboard-section.component.html',
            'settings-playback-section.component.html',
        ]);
        expect(strays).toEqual([]);
    });
});
