import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { registerWorkspaceBack } from './register-workspace-back';
import { WorkspaceBackNavigationService } from './workspace-back-navigation.service';

@Component({ template: '' })
class PageComponent {
    readonly available = signal(true);
    readonly run = jest.fn();

    constructor() {
        registerWorkspaceBack({
            available: this.available,
            phoneDrawerToggle: 'beside',
            run: () => this.run(),
        });
    }
}

describe('registerWorkspaceBack', () => {
    function setup() {
        TestBed.resetTestingModule();
        const fixture = TestBed.createComponent(PageComponent);
        fixture.detectChanges();
        const backNavigation = TestBed.inject(WorkspaceBackNavigationService);
        return { fixture, backNavigation, page: fixture.componentInstance };
    }

    it('offers a generic Back without Escape that runs the page handler', () => {
        const { backNavigation, page } = setup();
        const target = backNavigation.target();

        expect(target?.label()).toBeNull();
        expect(target?.escapeShortcut()).toBe(false);
        expect(target?.phoneDrawerToggle).toBe('beside');
        expect(backNavigation.goBack()).toBe(true);
        expect(page.run).toHaveBeenCalledTimes(1);
    });

    it('registers only while available and releases with the page', () => {
        const { fixture, backNavigation, page } = setup();

        page.available.set(false);
        TestBed.tick();
        expect(backNavigation.target()).toBeNull();

        page.available.set(true);
        TestBed.tick();
        expect(backNavigation.target()).not.toBeNull();

        fixture.destroy();
        expect(backNavigation.target()).toBeNull();
    });

    it('names its page, whose Back stands aside while the router keeps it out of the document (4b-1)', () => {
        const { fixture, backNavigation } = setup();
        expect(backNavigation.target()?.element).toBe(fixture.nativeElement);
    });

    it('is a page Back with its pill unless the page asks for the gestures only (S2-3a)', () => {
        const { backNavigation } = setup();
        expect(backNavigation.target()?.gesturesOnly).toBeFalsy();
    });

    it('passes on a gestures-only step (S2-3a)', () => {
        TestBed.resetTestingModule();
        const fixture = TestBed.createComponent(StepComponent);
        fixture.detectChanges();
        const backNavigation = TestBed.inject(WorkspaceBackNavigationService);
        expect(backNavigation.target()?.gesturesOnly).toBe(true);
        expect(backNavigation.goBack()).toBe(true);
        expect(fixture.componentInstance.run).toHaveBeenCalledTimes(1);
    });
});

/** A bar screen's own step (S2-3a): a channel playing in Direct. */
@Component({ template: '' })
class StepComponent {
    readonly run = jest.fn();

    constructor() {
        registerWorkspaceBack({
            gesturesOnly: true,
            run: () => this.run(),
        });
    }
}
