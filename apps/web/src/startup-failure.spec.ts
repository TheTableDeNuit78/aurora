import { auroraIconSvg } from '@iptvnator/ui/icons';
import {
    showStartupFailure,
    startupFailureCause,
    startupFailureDetail,
    startupFailureTexts,
    STARTUP_FAILURE_ICON_PATHS,
    STARTUP_FAILURE_ID,
} from './startup-failure';

/*
 * 4-28 (Idée 64 ; Hugo, 9 Dec 2026 at 20:50: « Un écran « Aurora n'a pas pu
 * démarrer » avec la cause et « Réessayer », au lieu d'une fenêtre vide. »).
 */
describe('the startup failure screen (4-28)', () => {
    const find = (testId: string): HTMLElement | null =>
        document.querySelector(`[data-test-id="${testId}"]`);

    beforeEach(() => {
        document.head.innerHTML = '';
        document.body.innerHTML =
            '<div id="initial-splash" role="status"><span>Aurora</span></div>';
    });

    it('takes the splash’s place with the title, the cause, what to do and « Réessayer », in French', () => {
        const screen = showStartupFailure(
            document,
            new Error(
                'NG05104: The selector "app-root" did not match any elements'
            ),
            'fr',
            jest.fn()
        );

        expect(document.getElementById('initial-splash')).toBeNull();
        expect(screen.lang).toBe('fr');
        expect(screen.querySelector('h1')?.textContent).toBe(
            'Aurora n’a pas pu démarrer'
        );
        expect(screen.textContent).toContain(
            'Une erreur l’a arrêtée pendant son démarrage :'
        );
        expect(find(`${STARTUP_FAILURE_ID}-cause`)?.textContent).toBe(
            'NG05104: The selector "app-root" did not match any elements'
        );
        expect(screen.textContent).toContain(
            'Réessaie. Si ça recommence, ferme Aurora puis rouvre-la.'
        );
        expect(find(`${STARTUP_FAILURE_ID}-retry`)?.textContent).toBe(
            'Réessayer'
        );
        expect(screen.querySelector('summary')?.textContent).toBe(
            'Détail technique'
        );
    });

    it('shows the old app’s warning triangle, drawn in the page: no image to load (C531)', () => {
        const screen = showStartupFailure(
            document,
            new Error('boom'),
            'fr',
            jest.fn()
        );

        // IPTVnator's broken TV is gone: nothing to fetch, nothing that moves.
        expect(screen.querySelector('img')).toBeNull();
        const icon = screen.querySelector('svg');
        expect(icon?.parentElement).toBe(screen);
        expect(screen.firstElementChild).toBe(icon);
        expect(icon?.getAttribute('aria-hidden')).toBe('true');
        expect(icon?.getAttribute('viewBox')).toBe('0 0 24 24');
        expect(icon?.getAttribute('stroke')).toBe('currentColor');
        expect(
            Array.from(icon?.querySelectorAll('path') ?? [], (path) =>
                path.getAttribute('d')
            )
        ).toEqual([...STARTUP_FAILURE_ICON_PATHS]);
        // The old app's order: the icon, the title, the words, the button.
        expect(
            Array.from(screen.children, (child) => child.tagName.toLowerCase())
        ).toEqual(['svg', 'h1', 'p', 'p', 'p', 'button', 'details']);
    });

    it('draws the same triangle as `<mat-icon svgIcon="warning">`', () => {
        const registry = auroraIconSvg('warning') ?? '';
        const drawn = registry
            .split('<path d="')
            .slice(1)
            .map((rest) => rest.split('"')[0]);

        expect(drawn.length).toBeGreaterThan(0);
        expect([...STARTUP_FAILURE_ICON_PATHS]).toEqual(drawn);
    });

    it('speaks English when the kept language is English, French otherwise', () => {
        expect(startupFailureTexts('en').title).toBe('Aurora could not start');
        expect(startupFailureTexts('en-GB').retry).toBe('Try again');
        expect(startupFailureTexts('fr').title).toBe(
            'Aurora n’a pas pu démarrer'
        );
        expect(startupFailureTexts(null).lang).toBe('fr');
        expect(startupFailureTexts('de').lang).toBe('fr');
    });

    it('starts again on « Réessayer », which has the focus', () => {
        const retry = jest.fn();
        showStartupFailure(document, new Error('boom'), 'fr', retry);
        const button = find(`${STARTUP_FAILURE_ID}-retry`) as HTMLButtonElement;

        expect(document.activeElement).toBe(button);
        expect(button.type).toBe('button');
        expect(button.getAttribute('aria-describedby')).toBe(
            `${STARTUP_FAILURE_ID}-message ${STARTUP_FAILURE_ID}-cause`
        );
        button.click();
        expect(retry).toHaveBeenCalledTimes(1);
    });

    it('keeps the whole error, its stack and its causes, in the folded detail', () => {
        const root = new Error('the database is locked');
        const error = new Error('the settings could not load');
        (error as { cause?: unknown }).cause = root;
        showStartupFailure(document, error, 'fr', jest.fn());
        const detail = find(`${STARTUP_FAILURE_ID}-detail`)?.textContent ?? '';

        expect(detail).toContain('the settings could not load');
        expect(detail).toContain('Caused by: ');
        expect(detail).toContain('the database is locked');
        expect(detail).toContain('startup-failure.spec');
        expect(
            find(`${STARTUP_FAILURE_ID}-detail`)?.closest('details')?.open
        ).toBe(false);
    });

    it('puts the error’s words in as text, never as markup', () => {
        showStartupFailure(
            document,
            new Error('<img src=x onerror="window.hacked = 1">'),
            'fr',
            jest.fn()
        );

        expect(
            document.querySelector(`#${STARTUP_FAILURE_ID} .cause img`)
        ).toBeNull();
        expect(find(`${STARTUP_FAILURE_ID}-cause`)?.textContent).toBe(
            '<img src=x onerror="window.hacked = 1">'
        );
    });

    it('keeps the first screen on a second failure', () => {
        const first = showStartupFailure(
            document,
            new Error('first'),
            'fr',
            jest.fn()
        );
        const second = showStartupFailure(
            document,
            new Error('second'),
            'fr',
            jest.fn()
        );

        expect(second).toBe(first);
        expect(
            document.querySelectorAll(`#${STARTUP_FAILURE_ID}`)
        ).toHaveLength(1);
        expect(document.head.querySelectorAll('style')).toHaveLength(1);
        expect(find(`${STARTUP_FAILURE_ID}-cause`)?.textContent).toBe('first');
    });

    it('says the cause in one short line, whatever was thrown', () => {
        expect(startupFailureCause(new Error('one\ntwo'))).toBe('one');
        expect(startupFailureCause('a plain string')).toBe('a plain string');
        expect(startupFailureCause(42)).toBe('42');
        expect(startupFailureCause(new TypeError(''))).toBe('TypeError');
        expect(startupFailureCause(Object.create(null))).toBe(
            '[object Object]'
        );
        const long = startupFailureCause(new Error('x'.repeat(400)));
        expect(long).toHaveLength(300);
        expect(long.endsWith('…')).toBe(true);
    });

    it('writes a detail for what is not an Error', () => {
        expect(startupFailureDetail('a plain string')).toBe('a plain string');
        const looped = new Error('looped');
        (looped as { cause?: unknown }).cause = looped;
        expect(startupFailureDetail(looped).match(/Caused by/g)).toBeNull();
    });
});
