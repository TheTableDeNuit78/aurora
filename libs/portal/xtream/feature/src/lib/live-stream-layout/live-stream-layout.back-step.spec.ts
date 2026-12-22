import { TestBed } from '@angular/core/testing';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import { LiveStreamLayoutComponent } from './live-stream-layout.component';
import { setupLiveStreamLayoutNativeFixture } from './live-stream-layout-native.test-fixture';
import { sampleChannel } from './live-stream-layout-stubs.spec-data';

// S2-3a (Hugo, 28 Nov 2026 at 20:32: « quand je suis dans le direct, je
// clique sur un direct et que je fais bouton de souris, bah, ça me remet dans
// le direct et non pas dans Serie ou autre »): while a channel plays in
// Direct's own player, the mouse's Back button and Alt+← take one step inside
// Direct — the guide first if it is open, then the channel, back to Direct's
// grid — and only then leave for the screen before.
describe('Direct: « précédent » takes one step inside Direct (S2-3a)', () => {
    const { portalPlayer, restoreElectron } =
        setupLiveStreamLayoutNativeFixture();

    afterEach(restoreElectron);

    function mount() {
        const fixture = TestBed.createComponent(LiveStreamLayoutComponent);
        fixture.detectChanges();
        TestBed.tick();
        return {
            fixture,
            component: fixture.componentInstance,
            back: TestBed.inject(WorkspaceBackNavigationService),
        };
    }

    it('offers no step of its own while nothing plays', () => {
        const { back } = mount();
        expect(back.target()).toBeNull();
    });

    it('stops the channel and gives Direct its grid back, then leaves the step to history', () => {
        const { fixture, component, back } = mount();
        component.playLive(sampleChannel, true);
        fixture.detectChanges();
        TestBed.tick();
        expect(component.activeStreamUrl()).not.toBe('');
        const step = back.target();
        expect(step?.gesturesOnly).toBe(true);
        expect(step?.fromHistory).toBeFalsy();

        expect(back.goBack()).toBe(true);
        fixture.detectChanges();
        TestBed.tick();
        expect(component.activeStreamUrl()).toBe('');
        expect(component.showLiveChannelSidebar()).toBe(false);
        expect(back.target()).toBeNull();

        // Played again, the step comes back.
        component.playLive(sampleChannel, true);
        fixture.detectChanges();
        TestBed.tick();
        expect(back.target()?.gesturesOnly).toBe(true);
    });

    it('closes the open guide first, the channel still playing', () => {
        const { fixture, component, back } = mount();
        component.playLive(sampleChannel, true);
        fixture.detectChanges();
        component.guide.open();
        fixture.detectChanges();
        TestBed.tick();
        expect(component.guide.isOpen()).toBe(true);

        back.goBack();
        fixture.detectChanges();
        TestBed.tick();
        expect(component.guide.isOpen()).toBe(false);
        expect(component.activeStreamUrl()).not.toBe('');

        back.goBack();
        fixture.detectChanges();
        TestBed.tick();
        expect(component.activeStreamUrl()).toBe('');
    });

    it('leaves an outside player alone: no step of its own', () => {
        portalPlayer.isEmbeddedPlayer.set(false);
        const { fixture, component, back } = mount();
        component.playLive(sampleChannel, true);
        fixture.detectChanges();
        TestBed.tick();
        expect(back.target()).toBeNull();
    });

    it('lets go of the step when Direct closes', () => {
        const { fixture, component, back } = mount();
        component.playLive(sampleChannel, true);
        fixture.detectChanges();
        TestBed.tick();
        expect(back.target()).not.toBeNull();
        fixture.destroy();
        expect(back.target()).toBeNull();
    });
});
