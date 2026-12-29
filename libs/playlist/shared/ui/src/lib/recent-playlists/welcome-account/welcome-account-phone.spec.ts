import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// T-TEL-PREMIER-LANCEMENT (Hugo, 8 Dec 2026 at 01:41: « prendre celui du pc
// et voir si on peut l'adapter sur mobile »): with no account, a phone held
// upright shows the PC's welcome at the phone's sizes. Only inside the shell's
// phone query (`TOUCH_PHONE_MEDIA`), in a sheet of its own loaded after the
// PC's; the backup line, which leads to a section the phone hides, goes there.
// Compiled from the real stylesheets, as `category-showcase-phone.spec.ts`.
const ROOT = process.cwd();
const DIR = resolve(ROOT, 'libs/playlist/shared/ui/src/lib/recent-playlists');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

/** The shell's `TOUCH_PHONE_MEDIA`, as Sass writes it. */
const PHONE_MEDIA =
    /@media\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*699px\)\s*\{/g;

/** The phone blocks' insides, and the rest of the sheet, by balanced braces. */
function split(css: string): { phone: string; outside: string } {
    let phone = '';
    let outside = '';
    let from = 0;
    for (const match of css.matchAll(PHONE_MEDIA)) {
        const start = match.index ?? 0;
        if (start < from) continue;
        outside += css.slice(from, start);
        let depth = 1;
        let end = start + match[0].length;
        for (; end < css.length && depth > 0; end++) {
            if (css[end] === '{') depth++;
            if (css[end] === '}') depth--;
        }
        phone += css.slice(start + match[0].length, end - 1) + '\n';
        from = end;
    }
    return { phone, outside: outside + css.slice(from) };
}

/** Each selector of the innermost rules of `css`, one by comma. */
function selectors(css: string): string[] {
    return [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap(([, list]) =>
        list.split(',').map((s) => s.trim())
    );
}

/** Every declaration of the rules of `css` that name exactly `selector`. */
function declarations(css: string, selector: string): string {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, list]) =>
            list
                .split(',')
                .map((s) => s.trim())
                .includes(selector)
        )
        .map(([, , body]) => body.replace(/\s+/g, ' ').trim())
        .join(' ');
}

/** The left and right padding a rule says, by its longhands or shorthand. */
function sides(rule: string): { left?: string; right?: string } {
    const long = (side: string) =>
        rule.match(new RegExp(`padding-${side}:\\s*([^;]+);`))?.[1].trim();
    const short =
        rule
            .match(/(?:^|;)\s*padding:\s*([^;]+);/)?.[1]
            .trim()
            .split(/\s+/) ?? [];
    const [top, right = top, , left = right] = short;
    return { left: long('left') ?? left, right: long('right') ?? right };
}

const read = (sheet: string) =>
    compile(resolve(DIR, sheet), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');
const sheet = split(read('welcome-account/welcome-account-phone.scss'));
const phone = (selector: string) => declarations(sheet.phone, selector);

describe('WelcomeAccountComponent — the first launch on a phone held upright', () => {
    it('loads its sheet after the PC’s, which holds no phone block', () => {
        const component = readFileSync(
            resolve(DIR, 'welcome-account/welcome-account.component.ts'),
            'utf8'
        );
        expect(component).toMatch(
            /styleUrls:\s*\[\s*'\.\/welcome-account\.component\.scss',\s*(?:\/\/[^\n]*\n\s*)*'\.\/welcome-account-phone\.scss',?\s*\]/
        );
        expect(
            read('welcome-account/welcome-account.component.scss').search(
                PHONE_MEDIA
            )
        ).toBe(-1);
    });

    it('writes no rule outside the phone’s query: the PC does not change', () => {
        const regles = {
            horsTelephone: selectors(sheet.outside),
            auTelephone: selectors(sheet.phone),
        };
        expect(regles.horsTelephone).toEqual([]);
        expect(sheet.outside.trim()).toBe('');
        expect(regles.auTelephone.length).toBeGreaterThan(0);
    });

    // Each rule replaces the PC's at equal weight (the same selector, the
    // sheet loaded after), but for the three the PC never styles.
    it('names the very selectors of the PC’s rules it replaces', () => {
        const pc = selectors(
            read('welcome-account/welcome-account.component.scss')
        );
        // The unseen box under the finger is its button's, which the PC names.
        const named = selectors(sheet.phone).map((s) =>
            s.replace(/::after$/, '')
        );
        expect(named.filter((s) => !pc.includes(s))).toEqual([
            '.welcome-file-pc',
            '.welcome-error > span',
            '.welcome-check__text',
        ]);
    });

    // The M3U file link opens a file of the phone: its words say so, and the
    // PC never shows them.
    it('says « a file on this phone », never « on this PC »', () => {
        expect(phone('.welcome-file-pc')).toBe('display: none;');
        expect(phone('.welcome-file-phone')).toBe('display: inline;');
        expect(
            declarations(
                read('welcome-account/welcome-account.component.scss'),
                '.welcome-file-phone'
            )
        ).toBe('display: none;');
    });

    it('gives the page the phone’s 16 px on each side, no word wider than the screen', () => {
        const host = phone(':host');
        expect(sides(host)).toEqual({ left: '16px', right: '16px' });
        expect(host).toContain('overflow-wrap: anywhere;');
    });

    it('sets « Bienvenue » at the size of the phone’s page title', () => {
        const title = phone('.welcome-account__title');
        expect(title).toContain('font-size: 30px;');
        expect(title).toContain('line-height: 1.1;');
        expect(phone('.welcome-account__head')).toContain(
            'flex-direction: column;'
        );
    });

    it('lays Xtream | M3U on a row of their own, two equal halves a finger high', () => {
        const kinds = phone('.welcome-account__kinds');
        expect(kinds).toContain('display: grid;');
        expect(kinds).toContain(
            'grid-template-columns: repeat(2, minmax(0, 1fr));'
        );
        expect(kinds).toContain('align-self: stretch;');
        const kind = phone('.welcome-kind');
        expect(kind).toContain('min-height: 44px;');
        expect(kind).toContain('min-width: 0;');
        expect(kind).toContain('white-space: normal;');
        // The Stalker link under them, on the left.
        expect(phone('.welcome-account__kinds-column')).toContain(
            'align-items: flex-start;'
        );
        expect(phone('.welcome-account__stalker')).toContain(
            'min-height: 44px;'
        );
    });

    it('stacks the pair of fields, each 46 px high with its text in 16 px', () => {
        expect(phone('.welcome-card__pair')).toContain(
            'grid-template-columns: minmax(0, 1fr);'
        );
        const box = phone('.welcome-field__box');
        expect(box).toContain('height: 46px;');
        expect(box).toContain('border-radius: 14px;');
        expect(phone('.welcome-field__input')).toContain('font-size: 16px;');
        expect(phone('.welcome-card')).toContain('border-radius: 14px;');
        const eye = phone('.welcome-field__eye');
        expect(eye).toContain('width: 44px;');
        expect(eye).toContain('height: 44px;');
    });

    it('lays « Se connecter » on the whole width, at least 48 px high', () => {
        const connect = phone('.welcome-connect');
        expect(connect).toContain('width: 100%;');
        expect(connect).toContain('min-height: 48px;');
        expect(connect).toContain('box-sizing: border-box;');
    });

    it('wraps a long error inside the screen', () => {
        expect(phone('.welcome-error > span')).toContain('min-width: 0;');
    });

    it('puts the checks under the card, without the PC’s empty room', () => {
        expect(phone('.welcome-account__grid')).toContain(
            'grid-template-columns: minmax(0, 1fr);'
        );
        expect(phone('.welcome-check__text')).toContain('min-width: 0;');
        expect(phone('.welcome-account__spacer')).toBe('display: none;');
        expect(phone('.welcome-french')).toContain('min-height: 44px;');
    });
});

describe('EmptyStateComponent — the backup line on a phone held upright', () => {
    const restore = split(read('empty-state/empty-state.welcome-restore.scss'));

    it('hides « Tu as une sauvegarde ? » in a phone’s browser only: its app keeps it, a finger high', () => {
        const inApp = '.welcome-restore--phone-app';
        expect(
            declarations(restore.phone, `.welcome-restore:not(${inApp})`)
        ).toBe('display: none;');
        expect(declarations(restore.phone, inApp)).toContain('display: flex;');
        expect(
            declarations(restore.phone, `${inApp} .welcome-restore__link`)
        ).toBe('min-height: 48px;');
        expect(restore.outside).not.toMatch(/display:\s*none/);
        // The PC keeps it.
        expect(declarations(restore.outside, '.welcome-restore')).toContain(
            'max-width: 540px;'
        );
    });

    // The Accueil's empty page clips what overflows it: the welcome, taller
    // than the phone's screen, scrolls in its own box down to the lock.
    it('lets the welcome scroll in its own box on the phone only', () => {
        const box = declarations(
            restore.phone,
            ':host(.empty-state-host--welcome)'
        );
        expect(box).toContain('overflow-y: auto;');
        expect(box).toContain('min-height: 0;');
        expect(selectors(restore.phone)).toEqual([
            ':host(.empty-state-host--welcome)',
            '.welcome-restore:not(.welcome-restore--phone-app)',
            '.welcome-restore--phone-app',
            '.welcome-restore--phone-app .welcome-restore__link',
        ]);
        expect(
            declarations(restore.outside, ':host(.empty-state-host--welcome)')
        ).not.toContain('overflow');
    });
});
