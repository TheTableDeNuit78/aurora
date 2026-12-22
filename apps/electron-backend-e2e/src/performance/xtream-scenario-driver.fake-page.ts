import type { Page } from '@playwright/test';

export class FakeXtreamScenarioPage {
    readonly log: string[] = [];
    /**
     * Aurora's Sources page with an account (C184): no row, the account
     * poster instead, opened on `posterTitle` (the sought source, unless a
     * test opens another account to make the driver click its card).
     */
    posterMode = false;
    posterTitle: string | null = null;
    operationSnapshot: unknown = null;
    readonly operationSnapshots: unknown[] = [];
    /** What the update window (xtream-scenario-update-observer) reads. */
    updateSnapshot: unknown = null;
    readonly updateSnapshots: unknown[] = [];
    readonly asPageReference: Page;
    cancellationSnapshot: Record<string, unknown> = {
        armedEpochMs: 100,
        clickEpochMs: 201,
        current: 1_000,
        operationId: 'save-content-1',
        progressEpochMs: 200,
        threshold: 1_000,
        total: 10_000,
    };

    constructor() {
        this.asPageReference = this.createPage();
    }

    asPage(): Page {
        return this.asPageReference;
    }

    clicksMatching(fragment: string): number {
        return this.log.filter(
            (entry) => entry.startsWith('click:') && entry.includes(fragment)
        ).length;
    }

    private createPage(): Page {
        return {
            evaluate: async (_callback: unknown, argument: unknown) => {
                // navigateWithinWorkspace passes the route itself.
                const command =
                    typeof argument === 'string'
                        ? `route:${argument}`
                        : recordValue(argument, 'command');
                this.log.push(`evaluate:${String(command)}`);
                if (command === 'snapshot-operation') {
                    return (
                        this.operationSnapshots.shift() ??
                        this.operationSnapshot
                    );
                }
                if (command === 'snapshot-update') {
                    return this.updateSnapshots.shift() ?? this.updateSnapshot;
                }
                if (command === 'snapshot-cancellation') {
                    return this.cancellationSnapshot;
                }
                return undefined;
            },
            getByRole: (role: string, options?: unknown) =>
                new FakeLocator(
                    this,
                    `page.role(${role};${roleOptions(options)})`
                ),
            keyboard: {
                press: async (key: string) => {
                    this.log.push(`press:${key}`);
                },
            },
            locator: (selector: string, options?: unknown) =>
                new FakeLocator(this, `${selector}${textOption(options)}`),
            // The update in place never leaves Sources.
            url: () => 'http://localhost/workspace/sources',
            waitForFunction: async (_callback: unknown, argument: unknown) => {
                this.log.push(
                    `waitForFunction:${String(
                        recordValue(argument, 'waitFor')
                    )}`
                );
            },
            waitForURL: async (url: unknown) => {
                this.log.push(`waitForURL:${String(url)}`);
            },
        } as unknown as Page;
    }
}

class FakeLocator {
    constructor(
        private readonly page: FakeXtreamScenarioPage,
        readonly path: string
    ) {}

    or(other: FakeLocator): FakeLocator {
        return new FakeLocator(this.page, `(${this.path} | ${other.path})`);
    }

    and(other: FakeLocator): FakeLocator {
        return new FakeLocator(this.page, `(${this.path} & ${other.path})`);
    }

    async textContent(): Promise<string | null> {
        return this.path.endsWith('.poster__name')
            ? this.page.posterTitle
            : null;
    }

    first(): FakeLocator {
        return new FakeLocator(this.page, `${this.path}.first`);
    }

    last(): FakeLocator {
        return new FakeLocator(this.page, `${this.path}.last`);
    }

    filter(options: unknown): FakeLocator {
        const has = recordValue(options, 'has');
        const hasNotText = recordValue(options, 'hasNotText');
        return new FakeLocator(
            this.page,
            has instanceof FakeLocator
                ? `${this.path}.filter(has=${has.path})`
                : `${this.path}.filter(${String(recordValue(options, 'hasText'))}${
                      hasNotText === undefined
                          ? ''
                          : `;not=${String(hasNotText)}`
                  })`
        );
    }

    async focus(): Promise<void> {
        this.page.log.push(`focus:${this.path}`);
    }

    /**
     * No attribute is set: the welcome's kind and the add dialog's method
     * are chosen by a click (openAddPlaylist).
     * The fake bar's links carry neither a key nor an address: openBarTab
     * then returns on the click, as it does for such a link. Its wait for
     * the page it opens (3R-E2E-OPENBARTAB-SANS-ROUTE-F4) is proven in the
     * real app (workspace-bar-landing.e2e.ts), not by this fake, which only
     * records what the driver clicks.
     */
    async getAttribute(): Promise<string | null> {
        return null;
    }

    getByRole(role: string, options?: unknown): FakeLocator {
        return new FakeLocator(
            this.page,
            `${this.path}.role(${role};${roleOptions(options)})`
        );
    }

    locator(selector: string): FakeLocator {
        return new FakeLocator(this.page, `${this.path} >> ${selector}`);
    }

    async click(): Promise<void> {
        this.page.log.push(`click:${this.path}`);
    }

    /**
     * One of everything but the bar's greyed tabs: Aurora greys them only
     * with no account (3B-BIENVENUE-MAQUETTE), the empty dashboard the driver
     * waits for before an import. With an account (refresh, delete, update in
     * place) none is greyed, and the driver clicks the tab it opens.
     */
    async count(): Promise<number> {
        if (this.path.endsWith('a.bar-tab[aria-disabled="true"]')) {
            return this.page.log.includes(
                'waitForFunction:empty-dashboard-ready'
            )
                ? 1
                : 0;
        }
        return 1;
    }

    async fill(value: string): Promise<void> {
        const selector = this.path.split(' >> ').at(-1) ?? this.path;
        this.page.log.push(`fill:${selector}:${value}`);
    }

    async isDisabled(): Promise<boolean> {
        return false;
    }

    /**
     * The bar's tabs are on screen; its "More" panel opens on its button; the
     * add dialog, on one of its doors (the welcome's « or a file on this
     * PC » link, or « M3U playlists »' « Add a playlist » card:
     * openAddPlaylist).
     */
    async isVisible(): Promise<boolean> {
        if (this.page.posterMode && this.path.includes('app-source-row')) {
            return false;
        }
        if (this.path.startsWith('mat-dialog-container app-add-playlist')) {
            return (
                this.page.clicksMatching('[data-test-id="welcome-m3u-file"]') +
                    this.page.clicksMatching('[data-test-id="m3u-add-card"]') >
                0
            );
        }
        return (
            this.path !== '#rail-more-panel' ||
            this.page.clicksMatching('[data-test-id="rail-more"]') > 0
        );
    }

    async waitFor(options: { readonly state: string }): Promise<void> {
        this.page.log.push(`waitFor:${this.path}:${options.state}`);
    }
}

function recordValue(value: unknown, key: string): unknown {
    if (typeof value !== 'object' || value === null) return undefined;
    return Reflect.get(value, key);
}

/** A locator's `hasText`, written into its path: `{hasText=/…/}`. */
function textOption(value: unknown): string {
    const text = recordValue(value, 'hasText');
    if (text === undefined) return '';
    return `{hasText=${text instanceof RegExp ? text.toString() : String(text)}}`;
}

function roleOptions(value: unknown): string {
    const name = recordValue(value, 'name');
    const exact = recordValue(value, 'exact');
    return `name=${name instanceof RegExp ? name.toString() : String(name)};exact=${String(exact)}`;
}
