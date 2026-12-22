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
                const command = recordValue(argument, 'command');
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
            // The palette (Ctrl+K) opens « Add new source » since R3 took
            // "+" out of the bar (runPaletteCommand, workspace-bar.helpers).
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

    async count(): Promise<number> {
        return 1;
    }

    async fill(value: string): Promise<void> {
        const selector = this.path.split(' >> ').at(-1) ?? this.path;
        this.page.log.push(`fill:${selector}:${value}`);
    }

    async isDisabled(): Promise<boolean> {
        return false;
    }

    /** The bar's tabs are on screen; its "More" panel opens on its button. */
    async isVisible(): Promise<boolean> {
        if (this.page.posterMode && this.path.includes('app-source-row')) {
            return false;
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
