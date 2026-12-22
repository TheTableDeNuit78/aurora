// Shared by dashboard-hero.component.spec.ts and dashboard-hero-title-link.spec.ts
// (C120 1 moved its test out: the first spec is at its size limit): a slide
// the hero can show, « Lire » to resume, no page linked from its title.
import type { DashboardHeroSlide } from './dashboard-hero.utils';

export const heroSpecSlide = (
    id: string,
    title: string
): DashboardHeroSlide => ({
    id,
    kind: 'continue',
    contentType: 'movie',
    title,
    language: null,
    newThisWeek: false,
    technical: '4K',
    favorite: null,
    typeLabelKey: 'WORKSPACE.DASHBOARD.TYPE_MOVIE',
    reasonLabelKey: 'WORKSPACE.DASHBOARD.CONTINUE_WATCHING',
    episodeBadge: null,
    rating: null,
    genres: [],
    year: null,
    source: 'Source',
    programmeTitle: null,
    category: null,
    timeRange: null,
    description: null,
    progress: null,
    accentHue: 200,
    backdropSource: 'fallback',
    hasBackdrop: false,
    primaryAction: {
        labelKey: 'WORKSPACE.DASHBOARD.HERO_CONTINUE',
        icon: 'play_arrow',
        link: ['/workspace', id],
        testId: 'dashboard-hero-primary-action',
    },
    secondaryAction: null,
    detailLink: null,
    download: null,
});
