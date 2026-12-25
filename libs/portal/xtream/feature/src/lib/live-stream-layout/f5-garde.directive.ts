import {
    afterNextRender,
    Directive,
    EmbeddedViewRef,
    inject,
    Injector,
    Input,
    OnDestroy,
    TemplateRef,
    ViewContainerRef,
} from '@angular/core';

/**
 * UNE MESURE JETABLE, jamais commitée (la 5, 25 déc. 2026) : le Guide TV fermé
 * est jeté (0, comme aujourd'hui), détaché de la page (1), ou laissé dans la
 * page, caché à sa taille (2). La façon se lit à la FERMETURE (`__f5`).
 */
@Directive({ selector: '[f5Garde]' })
export class F5GardeDirective implements OnDestroy {
    private readonly place = inject(ViewContainerRef);
    private readonly gabarit = inject<TemplateRef<unknown>>(TemplateRef);
    private readonly injector = inject(Injector);
    private vue: EmbeddedViewRef<unknown> | null = null;
    private la = false;
    private haut = 0;
    private gauche = 0;

    @Input() set f5Garde(ouvert: boolean) {
        if (ouvert === this.la) return;
        this.la = ouvert;
        if (ouvert) this.montrer();
        else this.cacher();
    }

    ngOnDestroy(): void {
        this.vue?.destroy();
    }

    private racine(): HTMLElement {
        return this.vue?.rootNodes.find(
            (n) => n instanceof HTMLElement
        ) as HTMLElement;
    }

    private fenetre(): HTMLElement | null {
        return this.racine().querySelector<HTMLElement>('.epg-guide__viewport');
    }

    private montrer(): void {
        if (!this.vue) {
            this.vue = this.place.createEmbeddedView(this.gabarit);
            return;
        }
        const racine = this.racine();
        if (racine.classList.contains('f5-cache')) {
            racine.classList.remove('f5-cache');
            racine.removeAttribute('style');
            this.vue.reattach();
            return;
        }
        this.place.insert(this.vue);
        // Ôtée de la page, la liste a perdu sa place.
        afterNextRender(
            () =>
                this.fenetre()?.scrollTo({
                    top: this.haut,
                    left: this.gauche,
                    behavior: 'instant',
                }),
            { injector: this.injector }
        );
    }

    private cacher(): void {
        if (!this.vue) return;
        const facon = (globalThis as { __f5?: number }).__f5 ?? 0;
        if (facon === 0) {
            this.place.clear();
            this.vue = null;
            return;
        }
        if (facon === 1) {
            const liste = this.fenetre();
            this.haut = liste?.scrollTop ?? 0;
            this.gauche = liste?.scrollLeft ?? 0;
            this.place.detach();
            return;
        }
        const racine = this.racine();
        const { width, height } = racine.getBoundingClientRect();
        this.vue.detach();
        racine.classList.add('f5-cache');
        racine.style.cssText = `position:fixed;left:0;top:0;box-sizing:border-box;width:${width}px;height:${height}px;content-visibility:hidden;opacity:0;pointer-events:none;z-index:-1`;
    }
}
