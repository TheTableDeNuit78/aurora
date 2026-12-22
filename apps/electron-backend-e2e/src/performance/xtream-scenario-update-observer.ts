import type { Page } from '@playwright/test';

const UPDATE_STATE_KEY = '__iptvnatorXtreamScenarioUpdateWindow';
const UPDATE_TIMEOUT_MS = 120_000;

/**
 * « Actualiser » on a fully imported account since R5 (C216 a): the catalog
 * is updated in place. The main process asks the worker itself, so the
 * renderer gets neither an operation ID nor a database event of it; what it
 * shows is the source's row busy (its spinner), then « <title> is up to
 * date. ». This window opens on the first and closes on the second,
 * wherever the background actions have taken the window meanwhile.
 */
export const XTREAM_UPDATE_OPERATION = 'xtream-update';

export interface XtreamUpdateWindowSnapshot {
    readonly active: boolean;
    readonly operation: typeof XTREAM_UPDATE_OPERATION;
    readonly startedEpochMs: number;
    readonly terminalEpochMs: number | null;
    readonly terminalStatus: 'completed' | null;
}

export interface XtreamUpdateWindow {
    assertActive(): Promise<XtreamUpdateWindowSnapshot>;
    dispose(): Promise<void>;
    waitForActive(): Promise<XtreamUpdateWindowSnapshot>;
    waitForTerminal(): Promise<XtreamUpdateWindowSnapshot>;
}

export async function installXtreamUpdateWindow(
    page: Page,
    sourceTitle: string
): Promise<XtreamUpdateWindow> {
    await page.evaluate(
        ({ command, sourceTitle: title, stateKey }) => {
            interface State {
                active: boolean;
                invalidReason: string | null;
                observer: MutationObserver | null;
                startedEpochMs: number | null;
                terminalEpochMs: number | null;
            }
            const target = globalThis as unknown as Record<string, unknown>;
            if (command !== 'install-update' || target[stateKey]) {
                throw new Error('xtream-update-window-state-invalid');
            }
            const epoch = (): number =>
                performance.timeOrigin + performance.now();
            const visible = (element: Element | null): boolean =>
                element instanceof HTMLElement &&
                element.getClientRects().length > 0;
            // « <title> is up to date. », or « <title> is up to date: 3 new
            // movies… » when the update brought titles (C322 A).
            const updated = `${title} is up to date`;
            const state: State = {
                active: false,
                invalidReason: null,
                observer: null,
                startedEpochMs: null,
                terminalEpochMs: null,
            };
            const check = (): void => {
                if (state.terminalEpochMs !== null) return;
                const message = Array.from(
                    document.querySelectorAll('mat-snack-bar-container')
                ).some(
                    (element) =>
                        visible(element) &&
                        (element.textContent ?? '').includes(updated)
                );
                if (state.startedEpochMs === null) {
                    if (message) {
                        state.invalidReason ??=
                            'xtream-update-ended-before-busy';
                        return;
                    }
                    // IPTVnator's row, or Aurora's account poster (C184),
                    // whose busy() disables its bin.
                    const named = (root: Element, selector: string) =>
                        root.querySelector(selector)?.textContent?.trim() ===
                        title;
                    const row = Array.from(
                        document.querySelectorAll('app-source-row')
                    ).find((element) => named(element, '.source-row__name'));
                    const poster = document.querySelector(
                        '[data-test-id="account-poster"]'
                    );
                    const busy = row
                        ? row.querySelector('.source-row__busy, mat-spinner')
                        : poster && named(poster, '.poster__name')
                          ? poster.querySelector(
                                '[data-test-id="account-busy"], [data-test-id="account-delete"][disabled]'
                            )
                          : null;
                    if (busy) {
                        state.startedEpochMs = epoch();
                        state.active = true;
                    }
                    return;
                }
                if (message) {
                    state.terminalEpochMs = epoch();
                    state.active = false;
                    state.observer?.disconnect();
                }
            };
            state.observer = new MutationObserver(check);
            state.observer.observe(document.body, {
                attributes: true,
                characterData: true,
                childList: true,
                subtree: true,
            });
            target[stateKey] = state;
        },
        {
            command: 'install-update',
            sourceTitle,
            stateKey: UPDATE_STATE_KEY,
        }
    );
    return {
        assertActive: () => assertUpdateActive(page),
        dispose: () => disposeUpdateState(page),
        async waitForActive() {
            await waitForUpdateState(page, 'update-active');
            return assertUpdateActive(page);
        },
        async waitForTerminal() {
            await waitForUpdateState(page, 'update-terminal');
            return readUpdateSnapshot(page);
        },
    };
}

async function waitForUpdateState(
    page: Page,
    waitFor: 'update-active' | 'update-terminal'
): Promise<void> {
    await page.waitForFunction(
        ({ stateKey, waitFor: condition }) => {
            const state = (globalThis as unknown as Record<string, unknown>)[
                stateKey
            ] as
                | {
                      active?: boolean;
                      invalidReason?: string | null;
                      terminalEpochMs?: number | null;
                  }
                | undefined;
            if (typeof state?.invalidReason === 'string') return true;
            return condition === 'update-active'
                ? state?.active === true
                : typeof state?.terminalEpochMs === 'number';
        },
        { stateKey: UPDATE_STATE_KEY, waitFor },
        { timeout: UPDATE_TIMEOUT_MS }
    );
}

async function assertUpdateActive(
    page: Page
): Promise<XtreamUpdateWindowSnapshot> {
    const snapshot = await readUpdateSnapshot(page);
    if (!snapshot.active || snapshot.terminalEpochMs !== null) {
        throw new Error('xtream-background-action-outside-update-window');
    }
    return snapshot;
}

async function readUpdateSnapshot(
    page: Page
): Promise<XtreamUpdateWindowSnapshot> {
    const value = await page.evaluate(
        ({ stateKey }) => {
            const state = (globalThis as unknown as Record<string, unknown>)[
                stateKey
            ] as Record<string, unknown> | undefined;
            if (!state) throw new Error('xtream-update-window-missing');
            if (typeof state['invalidReason'] === 'string') {
                throw new Error(state['invalidReason']);
            }
            const terminalEpochMs = state['terminalEpochMs'];
            return {
                active: state['active'],
                operation: 'xtream-update',
                startedEpochMs: state['startedEpochMs'],
                terminalEpochMs,
                terminalStatus:
                    typeof terminalEpochMs === 'number' ? 'completed' : null,
            };
        },
        { command: 'snapshot-update', stateKey: UPDATE_STATE_KEY }
    );
    if (!isUpdateSnapshot(value)) {
        throw new Error('xtream-update-window-invalid');
    }
    return value;
}

async function disposeUpdateState(page: Page): Promise<void> {
    await page.evaluate(
        ({ stateKey }) => {
            const target = globalThis as unknown as Record<string, unknown>;
            const state = target[stateKey] as
                { observer?: MutationObserver | null } | undefined;
            state?.observer?.disconnect();
            delete target[stateKey];
        },
        { command: 'dispose-update', stateKey: UPDATE_STATE_KEY }
    );
}

export function isUpdateSnapshot(
    value: unknown
): value is XtreamUpdateWindowSnapshot {
    if (typeof value !== 'object' || value === null) return false;
    const record = value as Record<string, unknown>;
    const startedEpochMs = record['startedEpochMs'];
    const terminalEpochMs = record['terminalEpochMs'];
    if (
        record['operation'] !== XTREAM_UPDATE_OPERATION ||
        typeof record['active'] !== 'boolean' ||
        !finitePositive(startedEpochMs)
    ) {
        return false;
    }
    return record['active']
        ? terminalEpochMs === null && record['terminalStatus'] === null
        : finitePositive(terminalEpochMs) &&
              terminalEpochMs >= startedEpochMs &&
              record['terminalStatus'] === 'completed';
}

function finitePositive(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
}
