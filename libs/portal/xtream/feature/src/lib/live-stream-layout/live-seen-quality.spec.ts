import {
    computed,
    ElementRef,
    Injector,
    runInInjectionContext,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    injectSeenQualityText,
    injectSeenQualityWatch,
    seenQualityName,
} from './live-seen-quality';
import { XtreamSeenQualityService } from './xtream-seen-quality.service';

describe('What a channel really sends (idea 50)', () => {
    const currentPlaylist = signal<{ id: string } | null>(null);
    let seen: XtreamSeenQualityService;
    const inContext = <T>(make: () => T): T =>
        runInInjectionContext(TestBed.inject(Injector), make);

    beforeEach(() => {
        localStorage.clear();
        currentPlaylist.set({ id: 'p1' });
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                { provide: XtreamStore, useValue: { currentPlaylist } },
            ],
        });
        seen = TestBed.inject(XtreamSeenQualityService);
    });

    it.each([
        [1920, 1080, '1080p'],
        [3840, 2160, '4K'],
        [1280, 720, '720p'],
        [720, 576, '576p'],
        // Squeezed, as many channels are sent: told by its lines.
        [1440, 1080, '1080p'],
        // The lines of its blocks, which some decoders keep.
        [1440, 1088, '1080p'],
        [400, 226, '226p'],
    ])('names %i × %i « %s »', (width, height, name) => {
        expect(seenQualityName(width, height)).toBe(name);
    });

    it('says the size and the images per second, for the account shown, in the app’s language', () => {
        const translate = TestBed.inject(TranslateService);
        for (const [language, unit] of [
            ['fr', 'i/s'],
            ['en', 'fps'],
        ])
            translate.setTranslation(language, {
                PORTALS: { DETAIL: { FRAME_RATE_CHIP: `{{value}} ${unit}` } },
            });
        translate.use('fr');
        seen.note('p1', 7, { quality: '1080p', frameRate: 50 });
        seen.note('p1', 8, { quality: '4K', frameRate: null });
        const text = inContext(injectSeenQualityText);
        const shown = computed(() =>
            [7, '7', 8, 9, null, undefined].map((id) => text(id))
        );

        expect(shown()).toEqual([
            '1080p · 50 i/s',
            '1080p · 50 i/s',
            '4K',
            null,
            null,
            null,
        ]);
        translate.use('en');
        expect(shown()[0]).toBe('1080p · 50 fps');
        // The same number, on another account: another channel.
        currentPlaylist.set({ id: 'p2' });
        expect(shown()[0]).toBeNull();
        currentPlaylist.set(null);
        expect(shown()[0]).toBeNull();
    });

    it('notes the picture for the channel it plays, never for the one before', () => {
        const host = document.createElement('div');
        /** jsdom tells no frame: the size alone, said at once. */
        const show = (videoWidth: number, videoHeight: number) => {
            const video = document.createElement('video');
            Object.defineProperties(video, {
                videoWidth: { value: videoWidth },
                videoHeight: { value: videoHeight },
                paused: { value: false },
            });
            host.replaceChildren(video);
            video.dispatchEvent(new Event('playing'));
        };
        const element = signal<ElementRef<HTMLElement> | undefined>(undefined);
        const first = {};
        const second = {};
        const playback = signal<object | null>(first);
        const watch = inContext(() =>
            injectSeenQualityWatch(element, playback)
        );
        const quality = (id: number) => seen.of('p1', id)?.quality ?? null;
        // Woken by its own note, the watch would run without end: held after
        // five, so that this test fails instead of never ending.
        let notes = 0;
        const note = seen.note.bind(seen);
        jest.spyOn(seen, 'note').mockImplementation((...noted) => {
            if (++notes <= 5) note(...noted);
        });

        show(1920, 1080);
        watch.started({ accountId: 'p1', channelId: 7, playback: first });
        TestBed.tick();
        expect(quality(7)).toBeNull();
        element.set(new ElementRef(host));
        TestBed.tick();
        expect([quality(7), notes]).toEqual(['1080p', 1]);

        // The next channel's picture, before Direct hears that it started.
        playback.set(second);
        TestBed.tick();
        show(3840, 2160);
        expect(quality(7)).toBe('1080p');
        watch.started({ accountId: 'p1', channelId: 8, playback: second });
        TestBed.tick();
        expect([quality(7), quality(8)]).toEqual(['1080p', '4K']);
    });
});
