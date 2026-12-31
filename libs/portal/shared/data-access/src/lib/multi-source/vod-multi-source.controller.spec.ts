import type { VodSourceCandidate } from '@iptvnator/shared/interfaces';
import { VodMultiSourceController } from './vod-multi-source.controller';
import { listedQuality } from './vod-source-metadata.util';

function source(
    id: string,
    overrides: Partial<VodSourceCandidate> = {}
): VodSourceCandidate {
    return {
        id,
        playlistId: id,
        playlistName: id.toUpperCase(),
        portalType: 'xtream',
        contentId: 1,
        rawTitle: 'Dune',
        matchConfidence: 'exact',
        ...overrides,
    };
}

function controllerWith(...ids: string[]) {
    const controller = new VodMultiSourceController();
    controller.setSources(ids.map((id) => source(id)));
    return controller;
}

describe('VodMultiSourceController', () => {
    describe('alternatives and the chip', () => {
        it('reports no alternatives when the only source is the active one', () => {
            const controller = controllerWith('a');
            controller.setActiveSource('a');

            expect(controller.alternatives()).toEqual([]);
        });

        it('excludes the active source from the alternatives', () => {
            const controller = controllerWith('a', 'b', 'c');
            controller.setActiveSource('a');

            expect(controller.alternatives().map((s) => s.id)).toEqual([
                'b',
                'c',
            ]);
        });
    });

    describe('failover cannot loop', () => {
        it('never returns a source that was already tried', () => {
            const controller = controllerWith('a', 'b', 'c');
            controller.markPlaying('a');

            const first = controller.pickFailoverTarget();
            expect(first).not.toBeNull();
            controller.markPlaying(first!.id);

            const second = controller.pickFailoverTarget();
            expect(second!.id).not.toBe(first!.id);
            expect(second!.id).not.toBe('a');
        });

        it('exhausts after each source has been tried exactly once', () => {
            const controller = controllerWith('a', 'b', 'c');
            controller.markPlaying('a');

            const visited = ['a'];
            for (let hop = 0; hop < 5; hop++) {
                const next = controller.pickFailoverTarget();
                if (!next) {
                    break;
                }
                expect(visited).not.toContain(next.id);
                visited.push(next.id);
                controller.markPlaying(next.id);
            }

            // Three sources, three visits, then an honest dead end.
            expect(visited).toEqual(['a', 'b', 'c']);
            expect(controller.pickFailoverTarget()).toBeNull();
        });

        it('stays exhausted even if the user returns to an earlier source', () => {
            const controller = controllerWith('a', 'b');
            controller.markPlaying('a');
            controller.markPlaying('b');
            controller.markPlaying('a');

            // Returning by hand is allowed; automatic retrying is not.
            expect(controller.pickFailoverTarget()).toBeNull();
        });

        describe('selection is not an attempt', () => {
            it('keeps the route source available after discovery selects it', () => {
                // Discovery marks the route's row active the moment the page
                // opens. Spending its turn there means a failure on some other
                // source skips a healthy fallback.
                const controller = controllerWith('a', 'b');
                controller.setActiveSource('a');

                controller.markPlaying('b');

                expect(controller.pickFailoverTarget()?.id).toBe('a');
            });

            it('still exhausts once every source has actually played', () => {
                const controller = controllerWith('a', 'b');
                controller.setActiveSource('a');

                controller.markPlaying('b');
                controller.markPlaying('a');

                expect(controller.pickFailoverTarget()).toBeNull();
            });
        });
    });

    describe('failover ranking', () => {
        it('prefers a probed-reachable source', () => {
            const controller = controllerWith('a', 'b', 'c');
            controller.setActiveSource('a');
            controller.setProbe('c', { status: 'ok' });

            expect(controller.pickFailoverTarget()!.id).toBe('c');
        });

        it('avoids a source probed as failing', () => {
            const controller = controllerWith('a', 'b', 'c');
            controller.setActiveSource('a');
            controller.setProbe('b', { status: 'fail' });

            expect(controller.pickFailoverTarget()!.id).toBe('c');
        });

        it('treats an unknown probe as neutral, not as a failure', () => {
            const controller = new VodMultiSourceController();
            controller.setSources([source('a'), source('b'), source('c')]);
            controller.setActiveSource('a');
            controller.setProbe('b', { status: 'unknown' });
            controller.setProbe('c', { status: 'fail' });

            // 'unknown' means we could not check — it must not be ranked
            // below a source we positively know is broken.
            expect(controller.pickFailoverTarget()!.id).toBe('b');
        });

        /**
         * Hugo, 31 Dec 2026 at 19:12: « changer de source, donc d'avoir une
         * qualité inférieure si celle qu'on regarde ne marche pas ». Each row:
         * the copy that failed, the others in the list's order, and the order
         * they take over in when each one fails in turn.
         */
        it.each([
            [
                'the same picture, then the one under it, then the one over',
                'FR - Dune FHD',
                // The 1440p is the nearer of the two: still the last.
                ['FR - Dune 1440p', 'FR - Dune 480p', 'FR - Dune 1080p'],
                ['FR - Dune 1080p', 'FR - Dune 480p', 'FR - Dune 1440p'],
            ],
            [
                'a copy that writes no quality counts as full HD',
                'FR - Dune 4K',
                ['FR - Dune 480p', 'FR - Dune', 'FR - Dune 720p'],
                ['FR - Dune', 'FR - Dune 720p', 'FR - Dune 480p'],
            ],
            [
                'one filmed in a cinema goes after every real copy',
                'FR - Dune 480p',
                ['FR - Dune HDCAM', 'FR - Dune 1080p'],
                ['FR - Dune 1080p', 'FR - Dune HDCAM'],
            ],
            [
                'the language before the picture, however it is written',
                'FR - Dune 4K',
                [
                    'EN - Dune 4K',
                    'FR - Dune 4K (VOSTFR)',
                    'Dune 4K',
                    'VF - Dune 480p',
                ],
                [
                    'VF - Dune 480p',
                    'Dune 4K',
                    'FR - Dune 4K (VOSTFR)',
                    'EN - Dune 4K',
                ],
            ],
            [
                'a bouquet or « MULTI » names no other language',
                'FR - Dune',
                ['DE - Dune', 'NF - Dune', 'MULTI | Dune'],
                ['NF - Dune', 'MULTI | Dune', 'DE - Dune'],
            ],
            [
                'after a copy that says no language: such a one, then French',
                'Dune',
                ['EN - Dune', 'FR - Dune', 'Dune 720p'],
                ['Dune 720p', 'FR - Dune', 'EN - Dune'],
            ],
            [
                'after a foreign copy: French, its subtitles, then the rest',
                'EN - Dune',
                ['DE - Dune', 'FR - Dune VOSTFR', 'FR - Dune'],
                ['FR - Dune', 'FR - Dune VOSTFR', 'DE - Dune'],
            ],
        ])('%s', (_rule, failed, others, expected) => {
            const controller = new VodMultiSourceController();
            controller.setSources(
                [failed, ...others].map((rawTitle) =>
                    source(rawTitle, {
                        rawTitle,
                        quality: listedQuality(rawTitle, null),
                    })
                )
            );
            controller.markPlaying(failed);

            const order: string[] = [];
            for (
                let next = controller.pickFailoverTarget();
                next;
                next = controller.pickFailoverTarget()
            ) {
                order.push(next.id);
                // Unusable: still the first copy that failed is compared to.
                controller.markTried(next.id);
            }

            expect(order).toEqual(expected);
        });

        it('compares with the copy that just failed, not the first one', () => {
            const controller = new VodMultiSourceController();
            controller.setSources(
                ['Dune 4K', 'Dune 2160p', 'Dune 1080p', 'Dune 720p'].map(
                    (rawTitle) =>
                        source(rawTitle, {
                            rawTitle,
                            quality: listedQuality(rawTitle, null),
                        })
                )
            );
            controller.markPlaying('Dune 4K');
            // Put there by hand: the 4K was too much for the line.
            controller.markPlaying('Dune 1080p');

            expect(controller.pickFailoverTarget()!.id).toBe('Dune 720p');
        });

        it('believes the language the provider states over the names', () => {
            const controller = new VodMultiSourceController();
            controller.setSources([
                source('a', { rawTitle: 'FR - Dune' }),
                source('named', {
                    rawTitle: 'FR - Dune',
                    audioLanguage: { value: 'en', provenance: 'api' },
                }),
                source('heard', {
                    rawTitle: 'EN - Dune',
                    audioLanguage: { value: 'fr', provenance: 'api' },
                }),
            ]);
            controller.setActiveSource('a');

            expect(controller.pickFailoverTarget()!.id).toBe('heard');
        });

        it('prefers the copy whose facts are known, all else equal', () => {
            const controller = new VodMultiSourceController();
            controller.setSources([
                source('a'),
                source('guessy', {
                    codec: { value: 'HEVC', provenance: 'parsed' },
                    audio: { value: 'Дубляж', provenance: 'parsed' },
                }),
                source('factual', {
                    container: { value: 'mp4', provenance: 'api' },
                }),
            ]);
            controller.setActiveSource('a');

            expect(controller.pickFailoverTarget()!.id).toBe('factual');
        });

        it('puts the pinned copy before the closest one', () => {
            const controller = new VodMultiSourceController();
            controller.setSources([
                source('a', { rawTitle: 'FR - Dune' }),
                source('close', { rawTitle: 'FR - Dune' }),
                source('pinned', { rawTitle: 'EN - Dune' }),
            ]);
            controller.setActiveSource('a');
            controller.setPinnedSource('pinned');

            expect(controller.pickFailoverTarget()!.id).toBe('pinned');
        });

        it('prefers an exact match over a fuzzy one, all else equal', () => {
            const controller = new VodMultiSourceController();
            controller.setSources([
                source('a'),
                source('fuzzy', { matchConfidence: 'fuzzy' }),
                source('exact', { matchConfidence: 'exact' }),
            ]);
            controller.setActiveSource('a');

            expect(controller.pickFailoverTarget()!.id).toBe('exact');
        });

        it('deprioritizes a source known to have failed before', () => {
            const controller = new VodMultiSourceController();
            controller.setSources([
                source('a'),
                source('stale', {
                    lastFailedAt: '2026-07-01T00:00:00.000Z',
                }),
                source('fresh'),
            ]);
            controller.setActiveSource('a');

            expect(controller.pickFailoverTarget()!.id).toBe('fresh');
        });
    });

    describe('resume position', () => {
        it('carries the last reported position, ignoring nonsensical ones rather than losing it', () => {
            const controller = controllerWith('a');
            controller.setResumeSeconds(2538);

            controller.setResumeSeconds(NaN);
            controller.setResumeSeconds(-5);
            controller.setResumeSeconds(Infinity);

            expect(controller.getResumeSeconds()).toBe(2538);
        });

        it('seeds from the stored position before playback reports one', () => {
            // Switching straight off the Resume button happens before any
            // timeupdate, so without this the movie restarts.
            const controller = controllerWith('a');
            controller.seedResumeSeconds(2538);

            expect(controller.getResumeSeconds()).toBe(2538);
        });

        it('never lets the stored position override the live one', () => {
            const controller = controllerWith('a');
            controller.setResumeSeconds(2560);

            // The persisted value lags the live one by up to the save
            // throttle; applying it would visibly rewind the switch.
            controller.seedResumeSeconds(2538);

            expect(controller.getResumeSeconds()).toBe(2560);
        });
    });

    describe('source state', () => {
        it('marks the pinned and active sources', () => {
            const controller = controllerWith('a', 'b');
            controller.setActiveSource('a');
            controller.setPinnedSource('b');

            const [first, second] = controller.sources();
            expect(first.isActive).toBe(true);
            expect(first.isPinned).toBe(false);
            expect(second.isActive).toBe(false);
            expect(second.isPinned).toBe(true);
        });

        it('merges upgraded metadata without reordering the list', () => {
            const controller = controllerWith('a', 'b');

            controller.updateSource(
                source('b', {
                    container: { value: 'mp4', provenance: 'api' },
                })
            );

            expect(controller.sources().map((s) => s.id)).toEqual(['a', 'b']);
            expect(controller.sources()[1].container).toEqual({
                value: 'mp4',
                provenance: 'api',
            });
        });

        it('defaults every source to an idle probe', () => {
            const controller = controllerWith('a');
            expect(controller.sources()[0].probe).toEqual({ status: 'idle' });
        });
    });
});
