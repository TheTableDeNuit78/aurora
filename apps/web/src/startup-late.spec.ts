import { readFileSync } from 'fs';
import { resolve } from 'path';

/*
 * 3R-SCRIPT-PRINCIPAL-PERDU-ATTENTE-SANS-FIN-F5 (C594 A ; Hugo, 19 Dec 2026 at
 * 23:45: « Pour ton choix 594A. »). On a phone, the page can arrive and its
 * main script not (the Wi-Fi drops, the PC goes to sleep): no code of the app
 * runs, so none can say so, and the splash spun for ever. The page itself says
 * it after 15 s, and offers « Réessayer », with no script at all. On the PC the
 * files are on its own disk: nothing shows there.
 */
describe('the splash of a phone the main script never reached (C594)', () => {
    // Anchor on the Nx workspace root, as aurora-name.spec.ts does.
    const read = (path: string) =>
        readFileSync(resolve(process.cwd(), 'apps/web/src', path), 'utf-8');
    const flat = (text: string | null | undefined) =>
        (text ?? '').replace(/\s+/g, ' ').trim();

    const page = new DOMParser().parseFromString(
        read('index.html'),
        'text/html'
    );
    const form = page.querySelector('#initial-splash > form');
    const css = flat(
        page.querySelector('style')?.textContent?.replace(/\/\*.*?\*\//gs, '')
    );

    /** What stands between the braces that follow `head`. */
    function block(head: string, inside = css): string {
        const start = inside.indexOf(`${head} {`);
        if (start < 0) return '';
        const open = inside.indexOf('{', start);
        let depth = 0;
        for (let i = open; i < inside.length; i++) {
            if (inside[i] === '{') depth++;
            if (inside[i] === '}' && --depth === 0)
                return inside.slice(open + 1, i).trim();
        }
        return '';
    }

    const TOUCH = '@media (hover: none) and (pointer: coarse)';
    const touch = block(TOUCH);
    const late = block('#initial-splash form', touch);

    it('says what to check, in the app’s own words, and offers « Réessayer »', () => {
        const words = flat(form?.querySelector('p')?.textContent);
        expect(words).toBe(
            'C’est plus long que d’habitude. Vérifie que ton PC est allumé, avec Aurora ouverte, et ta connexion.'
        );
        expect(read('assets/i18n/fr.json')).toContain(
            'est allumé, avec Aurora ouverte, et ta connexion.'
        );
        expect(form?.querySelectorAll('button')).toHaveLength(1);
        expect(flat(form?.querySelector('button')?.textContent)).toBe(
            'Réessayer'
        );
    });

    it('needs no script: the page loads none for it, and runs none', () => {
        expect(
            Array.from(page.scripts, (script) => script.getAttribute('src'))
        ).toEqual(['assets/app-config.js']);
        expect(form?.outerHTML).not.toMatch(/\son\w+=/);
    });

    // A form with no action goes back to the page's own address: its path and
    // the code of the QR (`#c=…`) stay. An empty link would follow
    // `<base href="/">` and lose both.
    it('reloads the very page that is open', () => {
        expect(form).not.toBeNull();
        expect(form?.getAttributeNames()).toEqual([]);
        expect(form?.querySelector('button')?.getAttributeNames()).toEqual([]);
        expect(form?.querySelector('a, input')).toBeNull();
        expect(
            page
                .querySelector('meta[http-equiv="Content-Security-Policy"]')
                ?.getAttribute('content')
        ).toContain("form-action 'self'");
    });

    it('never shows on the PC', () => {
        expect(touch).not.toBe('');
        const elsewhere = css.replace(touch, '');
        expect(block('#initial-splash form', elsewhere)).toBe('display: none;');
        expect(elsewhere.match(/#initial-splash form/g)).toHaveLength(1);
    });

    it('shows after 15 s on a phone, and never moves the wait before', () => {
        expect(late).toContain('display: block;');
        expect(late).toContain('visibility: hidden;');
        expect(late).toContain(
            'animation: initial-splash-late 1ms 15s forwards;'
        );
        expect(block('to', block('@keyframes initial-splash-late'))).toBe(
            'visibility: visible;'
        );
        // Out of the flow: « Aurora » and its ring keep their place.
        expect(late).toContain('position: absolute;');
    });

    // Written in full: the app's stylesheet may be lost with its script.
    it('wears the app’s own button, big enough for a finger', () => {
        const button = block('#initial-splash button', touch);
        const gradient = /--app-toolbar-on-bg: (linear-gradient\(.*?\));/.exec(
            flat(read('_theme-palettes.scss'))
        )?.[1];
        expect(gradient).toContain('#6a5cff');
        expect(button).toContain(`background: ${gradient};`);
        expect(button).toContain('color: #fff;');
        expect(button).toContain('min-height: 44px;');
    });
});
