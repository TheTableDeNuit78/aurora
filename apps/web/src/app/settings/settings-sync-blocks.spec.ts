import { signal, type Type } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SettingsActivitySectionComponent } from './settings-activity-section.component';
import { SettingsFavoritesSectionComponent } from './settings-favorites-section.component';
import { SettingsHistorySectionComponent } from './settings-history-section.component';

// 3R-ECRANS-IPTVNATOR-OUBLIES (Hugo, 19 Dec 2026 at 01:12): the three blocks
// under « Ton PC », on the phone — read here with the real French sentences.
const I18N_CANDIDATES = [
    resolve(process.cwd(), 'apps/web/src/assets/i18n'),
    resolve(process.cwd(), 'src/assets/i18n'),
];
const FRENCH = JSON.parse(
    readFileSync(
        join(
            I18N_CANDIDATES.find((candidate) =>
                existsSync(join(candidate, 'fr.json'))
            ) ?? I18N_CANDIDATES[0],
            'fr.json'
        ),
        'utf8'
    )
);

/** What each block reads of its runtime, switched on and up to date. */
function upToDate(prefix: string) {
    return {
        enabled: signal(true),
        busy: signal(false),
        error: signal(false),
        state: () => 'ready',
        stateKey: () => `${prefix}.STATE_ready`,
        lastSync: () => null,
        pending: () => 0,
        parkedCount: () => 0,
        localCount: () => 0,
        conflicts: () => [] as unknown[],
        sourceTitle: () => 'Salon',
    };
}

type Block = Type<
    | SettingsActivitySectionComponent
    | SettingsFavoritesSectionComponent
    | SettingsHistorySectionComponent
>;

function render(
    block: Block,
    runtime: Partial<ReturnType<typeof upToDate>>
): HTMLElement {
    TestBed.configureTestingModule({
        imports: [block, TranslateModule.forRoot(), NoopAnimationsModule],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('fr', FRENCH);
    translate.use('fr');
    const fixture: ComponentFixture<InstanceType<Block>> =
        TestBed.createComponent(block);
    fixture.componentInstance.runtime.set(runtime as never);
    fixture.detectChanges();
    return fixture.nativeElement;
}

/** A no-break space reads as a space: the sentences are what is compared. */
const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
const words = (element: Element | null | undefined) =>
    plain(element?.textContent ?? '');

beforeEach(() => localStorage.clear());
afterEach(() => TestBed.resetTestingModule());

const BLOCKS: [string, Block, string, string][] = [
    [
        'where a film was left',
        SettingsActivitySectionComponent,
        'ACTIVITY_SYNC',
        'activity-sync-enabled',
    ],
    [
        'the favourites',
        SettingsFavoritesSectionComponent,
        'FAVORITES_SYNC',
        'favorites-sync-enabled',
    ],
    [
        'the history',
        SettingsHistorySectionComponent,
        'HISTORY_SYNC',
        'history-sync-enable',
    ],
];

describe.each(BLOCKS)('the block of %s', (_name, block, prefix, testId) => {
    it('has one switch, named and described by the words beside it', () => {
        const element = render(block, upToDate(prefix));
        const switches = element.querySelectorAll('[role="switch"]');
        expect(switches).toHaveLength(1);
        expect(switches[0].closest(`[data-test-id="${testId}"]`)).toBeTruthy();
        const read = (attribute: string) =>
            words(
                element.querySelector(
                    `#${switches[0].getAttribute(attribute) ?? 'missing'}`
                )
            );
        expect(read('aria-labelledby')).toBe(plain(FRENCH[prefix].ENABLE));
        expect(read('aria-describedby')).toBe(
            plain(FRENCH[prefix].SHARED_HINT)
        );
    });

    it('says its state once, and nothing that waits when nothing does', () => {
        const element = render(block, upToDate(prefix));
        const states = element.querySelectorAll('[role="status"]');
        expect(states).toHaveLength(1);
        expect(words(states[0])).toBe(plain(FRENCH[prefix].STATE_ready));
        expect(
            element.querySelector('.sync-status--success .sync-status__dot')
        ).toBeTruthy();
        expect(element.textContent).not.toContain('pas encore envoyés');
        expect(element.querySelector('.sync-block__line--choice')).toBeNull();
    });

    it('counts what waits to be sent', () => {
        const element = render(block, {
            ...upToDate(prefix),
            pending: () => 3,
        });
        expect(words(element)).toContain('Changements pas encore envoyés : 3');
    });

    it('offers no action while it is off', () => {
        const element = render(block, {
            ...upToDate(prefix),
            enabled: signal(false),
            state: () => 'disabled',
            stateKey: () => `${prefix}.STATE_disabled`,
        });
        expect(element.querySelector('.sync-block__action')).toBeNull();
        expect(words(element.querySelector('[role="status"]'))).toBe(
            plain(FRENCH[prefix].STATE_disabled)
        );
        expect(
            element.querySelector('.sync-status--success, .sync-status--error')
        ).toBeNull();
    });
});

describe('one side of a conflict on where a film was left', () => {
    const { whereLeft } = SettingsActivitySectionComponent.prototype;

    it.each([
        ['a time, as the player writes it', false, 1234, '20:34'],
        ['seen, without a time', true, 0, 'Vu'],
        ['seen, then started again', true, 1234, 'Vu, 20:34'],
        ['never started', undefined, undefined, '0:00'],
    ])('%s', (_name, watched, seconds, said) => {
        expect(whereLeft(watched, seconds, 'Vu')).toBe(said);
    });

    it('shows a title seen here and its time on the PC, never its identifier', () => {
        const element = render(SettingsActivitySectionComponent, {
            ...upToDate('ACTIVITY_SYNC'),
            state: () => 'conflict',
            stateKey: () => 'ACTIVITY_SYNC.STATE_conflict',
            conflicts: () => [
                {
                    address: {
                        instanceId: 'synthetic-nas',
                        scope: 'shared',
                        sourceId: 'synthetic-source',
                        sourceIncarnation: 'first',
                        content: {
                            provider: 'xtream',
                            kind: 'vod',
                            id: '987654',
                        },
                    },
                    record: {
                        state: { watched: true },
                        position: {
                            contentXtreamId: 987654,
                            contentType: 'vod',
                            positionSeconds: 0,
                            activityTitle: 'Film inventé',
                        },
                        conflict: {
                            watched: false,
                            resume: { positionSeconds: 1234 },
                        },
                    },
                },
            ],
        });
        const conflict = element.querySelector(
            '[data-test-id="activity-conflict"]'
        );
        const said = words(conflict);
        expect(said).toContain('Film inventé');
        expect(said).toContain(
            plain(FRENCH.SOURCE_SYNC.BOTH_SIDES)
                .replace('{{local}}', 'Vu')
                .replace('{{server}}', '20:34')
        );
        expect(said).not.toContain('987654');
        expect(
            [...(conflict?.querySelectorAll('button') ?? [])].map(words)
        ).toEqual([
            plain(FRENCH.ACTIVITY_SYNC.KEEP_SERVER),
            plain(FRENCH.ACTIVITY_SYNC.USE_LOCAL),
        ]);
    });
});
