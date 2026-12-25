import { DOCUMENT } from '@angular/common';
import {
    ApplicationRef,
    type ComponentRef,
    createComponent,
    EnvironmentInjector,
    Injector,
    signal,
} from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgGuideSheetService } from './epg-guide-sheet.service';
import {
    EPG_GUIDE_SOURCE,
    type EpgGuideChannel,
    type EpgGuideSource,
} from './epg-guide-source';
import { EpgGuideComponent } from './epg-guide.component';

/** One transparent pixel, in the address itself: nothing is asked for. */
const NO_PICTURE =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
/** More than its box shows: the rows near the screen are chosen, as for real. */
const CHANNELS = 40;
const PROGRAMME_MS = 45 * 60_000;
/**
 * The box nobody sees: laid out by the browser as the real guide, never drawn,
 * out of reach of the mouse, of the keyboard and of a voice.
 */
const BOX =
    'position:fixed;top:0;left:0;width:960px;height:480px;overflow:hidden;visibility:hidden;contain:strict;pointer-events:none;z-index:-1';

function madeUpChannels(count: number): EpgGuideChannel[] {
    return Array.from({ length: count }, (_, at) => ({
        id: `rehearsal-${at}`,
        number: at + 1,
        name: `Aurora ${at + 1}`,
        logoUrl: at % 2 ? null : NO_PICTURE,
        epgKey: `rehearsal-${at}`,
    }));
}

function madeUpProgrammes(
    channel: string,
    { fromMs, toMs }: { fromMs: number; toMs: number }
): EpgProgram[] {
    const programmes: EpgProgram[] = [];
    for (let at = fromMs; at < toMs; at += PROGRAMME_MS) {
        programmes.push({
            channel,
            title: `Aurora ${programmes.length}`,
            desc: null,
            category: null,
            start: new Date(at).toISOString(),
            stop: new Date(at + PROGRAMME_MS).toISOString(),
        });
    }
    return programmes;
}

/** A host with no provider behind it: every answer is there already. */
function madeUpSource(channels: EpgGuideSource['channels']): EpgGuideSource {
    const nothing = () => undefined;
    return {
        channels,
        scopes: signal([{ id: 'all', label: 'Aurora', kind: 'all' as const }]),
        scopeId: signal('all'),
        setScope: nothing,
        numberByDisplayedOrder: true,
        knownPrograms: madeUpProgrammes,
        programsExpireAt: () => Infinity,
        loadPrograms: async (range) =>
            new Map(
                range.channels.map(({ id }) => [
                    id,
                    madeUpProgrammes(id, range),
                ])
            ),
        deferredCoverage: true,
        loadCoverage: async () => new Set<string>(),
        activeChannelId: signal('rehearsal-0'),
        activate: nothing,
        searchPrograms: async () => [],
        catchUp: {
            canWatch: (_channel, { stop }) => Date.parse(stop) < Date.now(),
            watch: nothing,
        },
    };
}

/**
 * 5-GUIDE-1RE-OUVERTURE-CODE-PAS-PREPARE-F4 (Hugo, 22 Dec 2026: every answer
 * of the app as short as it can be): the first guide of a session took three
 * times the time of the next ones. Its code was there already, but none of it
 * had run.
 *
 * So a guide of made-up channels is drawn once while nobody waits, in a box
 * laid out with the page but never shown, one idle moment per step. A real
 * guide on the page: there is nothing left to prepare. Whatever goes wrong
 * here is dropped: the click draws the guide as before.
 */
export async function rehearseEpgGuide(
    injector: Injector,
    idle: () => Promise<void>
): Promise<void> {
    const app = injector.get(ApplicationRef);
    const page = injector.get(DOCUMENT);
    // Not an `app-epg-guide`: whoever looks for the page's guide finds it only.
    const box = page.createElement('div');
    box.style.cssText = BOX;
    box.inert = true;
    box.setAttribute('aria-hidden', 'true');

    const channels = signal(madeUpChannels(1));
    let guide: ComponentRef<EpgGuideComponent> | undefined;
    const steps = [
        () => {
            guide = createComponent(EpgGuideComponent, {
                environmentInjector: injector.get(EnvironmentInjector),
                elementInjector: Injector.create({
                    parent: injector,
                    providers: [
                        {
                            provide: EPG_GUIDE_SOURCE,
                            useValue: madeUpSource(channels),
                        },
                        // Under an open dialog a guide leaves every key alone:
                        // Escape stays the page's.
                        {
                            provide: MatDialog,
                            useValue: { openDialogs: [null] },
                        },
                        // Its own: the strip beside the image replays with the
                        // rows of the guide on screen, never with these.
                        { provide: EpgGuideSheetService, deps: [] },
                    ],
                }),
                hostElement: box,
            });
            page.body.append(box);
            app.attachView(guide.hostView);
        },
        () => channels.set(madeUpChannels(CHANNELS)),
        // The CDK draws a list one turn after it comes: this one, before it goes.
        () => undefined,
    ];
    try {
        for (const step of steps) {
            await idle();
            if (page.querySelector('app-epg-guide')) break;
            const from = performance.now();
            step();
            app.tick();
            void box.offsetHeight;
            performance.measure('f4-repete', { start: from });
        }
    } catch {
        // Nobody waits for it.
    }
    // Its box leaves the page with it.
    guide?.destroy();
}
