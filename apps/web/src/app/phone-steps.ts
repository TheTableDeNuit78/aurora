import { phoneApp } from '@iptvnator/shared/interfaces';

/** A step often comes with others, and its state right after. */
const STEP_DELAY_MS = 300;
/** What the app keeps of them (`Reopen.java`, LIMIT); the oldest go first. */
const ROOM = 256 * 1024;

interface PhoneStep {
    readonly url: string;
    readonly state: unknown;
}

/**
 * Where the page was, the steps behind it included (APK-MOBILE.md, 3.14). The
 * app is told them as they come; closed by Android, or in front of the user,
 * it hands them to the page it opens next (`window.AuroraReopenSteps`), which
 * takes them again as its own. Android can give them back by itself, but as
 * so many other pages: each Back read the whole page again, and cut what
 * played in the small player.
 *
 * Called before the router and the film (`phone-reopen.ts`) read the entry.
 */
export function keepPhoneSteps(page: Window): void {
    const { navigation, history, location } = page;
    const reopened = 'AuroraReopenSteps' in page;
    const known = new Map<string, PhoneStep>();
    let later: ReturnType<typeof setTimeout> | undefined;

    const tellSteps = () => {
        clearTimeout(later);
        const here = navigation.currentEntry?.index ?? -1;
        // Those from before the page was read again are not known any more.
        const steps = navigation
            .entries()
            .slice(0, here + 1)
            .map(({ key }) => known.get(key))
            .filter(Boolean);
        let told = JSON.stringify(steps);
        while (told.length > ROOM && steps.length > 1) {
            steps.shift();
            told = JSON.stringify(steps);
        }
        phoneApp()?.tell('steps', told);
    };
    /**
     * Steps that no finger made are none for Android's Back, until one touches
     * the page: the page answers for those it was handed.
     */
    const tellBehind = () =>
        phoneApp()?.tell('stepsBehind', navigation.canGoBack);
    const note = () => {
        if (navigation.currentEntry)
            known.set(navigation.currentEntry.key, {
                url: location.pathname + location.search + location.hash,
                state: history.state,
            });
        if (reopened) tellBehind();
        clearTimeout(later);
        later = setTimeout(tellSteps, STEP_DELAY_MS);
    };

    navigation.addEventListener('currententrychange', note);
    // Closed while it is hidden: no timer goes off by then.
    page.addEventListener('aurora:leave', tellSteps);
    page.addEventListener('aurora:app', (event) => {
        if ((event as CustomEvent).detail.order !== 'stepBack') return;
        if (navigation.canGoBack) history.back();
        else tellBehind();
    });

    // Read again before it was ready (`phone-copy.ts`), it has them already.
    if (navigation.entries().length === 1) takeStepsAgain(page);
    note();
}

function takeStepsAgain(page: Window): void {
    stepsIn(page).forEach(({ url, state }, at) => {
        if (at === 0) page.history.replaceState(state, '', url);
        else page.history.pushState(state, '', url);
    });
}

/** The string is a page's own, from before; an older version may have written it. */
function stepsIn(page: Window): PhoneStep[] {
    try {
        const steps = JSON.parse(
            (page as { AuroraReopenSteps?: string }).AuroraReopenSteps ?? '[]'
        ) as PhoneStep[];
        return steps.every(({ url }) => /^\/(?!\/)/.test(url)) ? steps : [];
    } catch {
        return [];
    }
}
