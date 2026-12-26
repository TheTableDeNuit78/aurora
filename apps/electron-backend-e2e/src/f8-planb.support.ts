// THROWAWAY (window 8, 26 Dec 2026), never on master. On Hugo's PC the whole
// window changes painter when the star of a tile joins it: from six stroked
// concave paths on, Chromium paints a layer with multisampling, and the
// graphics card gets seven programs ready at once (150 to 190 ms, one picture).
// Here the six strokes are put on a tile by hand. Two apps: as today, and with
// what is still missing drawn at rest, one thing at a time, beside six strokes.
import { mkdirSync } from 'node:fs';
import type { APIRequestContext, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronAppAndConfirmExit,
    createMutableTextServer,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    ajouter,
    CARD,
    court,
    neufs,
    type Programme,
    serrer,
    type TraceEvent,
} from './f8-formes-affiches.support';
import { ecrire, milieu, pause } from './f8-mesures.support';
import {
    guide,
    logos,
    memeImage,
    mesurer,
    rendre,
    rouler,
    type Suivi,
    suivre,
    survoler,
    TUILE,
} from './f8-tuiles-remontee.support';

const FACONS = {
    'comme aujourd’hui': [],
    'les dessins de plus': [],
} as const satisfies Readonly<Record<string, readonly string[]>>;
type Nom = keyof typeof FACONS;
const NOMS = Object.keys(FACONS) as Nom[];
const TOURS = 4;

/** A box and all it holds: its style, then its own boxes. */
type Boite = readonly [css: string, ...dedans: Boite[]];
const DEUX: readonly Boite[] = [
    ['position:absolute;inset:0;background:#f0902c'],
    ['position:absolute;inset:12px;background:#6a5cff'],
];
/** What a whole window draws and no poster does, one program or two each. */
const DESSINS: Readonly<Record<string, Boite>> = {
    // The window's own halo (`--app-shell-gradient`), smaller.
    'un dégradé rond': [
        'height:120px;background:radial-gradient(115px 64px at 8% -12%,rgba(124,92,255,.2),transparent 60%)',
    ],
    // The mask of Direct's halos (`_live-tiles-page.scss`), as it is there: its
    // last color goes on past 40px, so it has two parts, not one.
    'un masque': [
        'height:120px;background:#2a2440;mask-image:linear-gradient(180deg,transparent,#000 40px)',
    ],
    // A provider's logo, larger than its cell (`.channel-tile-logo`): shrunk as
    // it is drawn. Alone, half seen, then against the cell's round corner.
    'un logo réduit': [
        'width:44px;height:44px',
        ['logo;display:block;width:44px;height:44px'],
    ],
    'un logo réduit, pâle': [
        'width:44px;height:44px',
        ['logo;display:block;width:44px;height:44px;opacity:.5'],
    ],
    'un logo réduit, au coin': [
        'width:44px;height:44px;border-radius:12px;overflow:hidden',
        ['logo;display:block;width:34px;height:34px'],
    ],
    // A group against a round corner, and short of the other sides: over the
    // whole frame, the cut goes into the drawing itself, another program.
    'un groupe au coin': [
        'position:relative;height:120px;overflow:hidden;border-radius:14px',
        ['position:absolute;inset:0 30px 30px 0;opacity:.5', ...DEUX],
    ],
    // The same, round at the top only: a card the page's foot cuts.
    'un groupe au coin, carré en bas': [
        'position:relative;height:120px;overflow:hidden;border-radius:14px 14px 0 0',
        ['position:absolute;inset:0 30px 30px 0;opacity:.5', ...DEUX],
    ],
};

/** As `poster-paint-ahead.ts` does it: the worst picture the page had meanwhile. */
const peindre = (page: Page, quoi: string) =>
    page.evaluate(async (texte) => {
        const toile = document.createElement('canvas');
        toile.width = toile.height = 300;
        const encre = toile.getContext('2d');
        if (encre) {
            encre.fillStyle = '#f0902c';
            encre.arc(150, 150, 120, 0, 7);
            encre.fill();
        }
        const faire = ([css, ...dedans]: Boite): HTMLElement => {
            if (css.startsWith('logo;')) {
                const logo = document.createElement('img');
                logo.src = toile.toDataURL('image/png');
                logo.style.cssText = css.slice('logo;'.length);
                return logo;
            }
            const un = document.createElement('div');
            un.style.cssText = css;
            un.append(...dedans.map(faire));
            return un;
        };
        const NS = 'http://www.w3.org/2000/svg';
        const dessin = document.createElementNS(NS, 'svg');
        dessin.setAttribute('viewBox', '0 0 8 8');
        dessin.style.cssText =
            'position:absolute;right:0;bottom:0;width:8px;height:8px';
        for (let n = 0; n < 6; n++) {
            const trait = document.createElementNS(NS, 'path');
            trait.setAttribute('d', 'M1 1H7L4 4L7 7H1');
            trait.setAttribute('fill', 'none');
            trait.setAttribute('stroke', '#fff');
            dessin.append(trait);
        }
        const boite = faire([
            'position:fixed;top:0;left:0;z-index:2147483647;width:196px;opacity:.001;will-change:opacity;contain:layout paint;pointer-events:none',
        ]);
        boite.append(faire(JSON.parse(texte) as Boite), dessin);
        for (const logo of Array.from(boite.querySelectorAll('img')))
            await logo.decode();
        await new Promise((ok) => requestIdleCallback(ok));
        const image = () =>
            new Promise<number>((ok) => requestAnimationFrame(ok));
        let avant = await image();
        document.body.append(boite);
        let pire = 0;
        for (let n = 0; n < 24; n++) {
            const t = await image();
            pire = Math.max(pire, t - avant);
            avant = t;
        }
        boite.remove();
        return pire;
    }, JSON.stringify(DESSINS[quoi]));

/** The seven programs of Hugo's PC, by their own text. */
const DU_PC: Readonly<Record<string, string>> = {
    '15243556':
        'out vec4 sk_FragColor;uniform mat3 umatrix_S1_c0;uniform sampler2D uTextureSampler_0_S1;noperspective in vec4 vcolor_S0;noperspective in vec2 varccoord_S0;noperspective in vec2 vTransformedCoords_3_S0;void main(){vec4 outputColor_S0=vcolor_S0;float x_plus_1=varccoord_S0.x;float y=varccoord_S0.y;float coverage;if(0.0==x_plus_1){coverage=y;}else{float fn=x_plus_1*(x_plus_1-2.0);fn=((y)*(y)+(fn));float fnwidth=fwidth(fn);coverage=0.5-fn/fnwidth;coverage=clamp(coverage,0.0,1.0);}vec4 outputCoverage_S0=vec4(coverage);vec4 _0_input=outputColor_S0;_0_input=texture(uTextureSampler_0_S1,vTransformedCoords_3_S0,-0.475);vec4 output_S1=_0_input;{sk_FragColor=output_S1*outputCoverage_S0;}}',
    '17969720':
        'out vec4 sk_FragColor;uniform mat3 umatrix_S1_c0;uniform sampler2D uTextureSampler_0_S1;noperspective in vec4 vcolor_S0;noperspective in vec2 varccoord_S0;noperspective in vec2 vTransformedCoords_3_S0;void main(){vec4 outputColor_S0=vcolor_S0;float x_plus_1=varccoord_S0.x;float y=varccoord_S0.y;float coverage;if(0.0==x_plus_1){coverage=y;}else{float fn=x_plus_1*(x_plus_1-2.0);fn=((y)*(y)+(fn));float fnwidth=fwidth(fn);coverage=0.5-fn/fnwidth;coverage=clamp(coverage,0.0,1.0);}vec4 outputCoverage_S0=vec4(coverage);vec4 output_S1=texture(uTextureSampler_0_S1,vTransformedCoords_3_S0,-0.475)*outputColor_S0;{sk_FragColor=output_S1*outputCoverage_S0;}}',
    '30660573':
        'uniform vec2 u_skRTFlip;out vec4 sk_FragColor;uniform mat3 umatrix_S1_c0;uniform vec4 uinnerRect_S2;uniform vec2 uradiusPlusHalf_S2;uniform sampler2D uTextureSampler_0_S1;noperspective in vec4 vcolor_S0;noperspective in vec2 varccoord_S0;noperspective in vec2 vTransformedCoords_3_S0;void main(){vec4 sk_FragCoord=vec4(gl_FragCoord.x,u_skRTFlip.x+u_skRTFlip.y*gl_FragCoord.y,gl_FragCoord.z,gl_FragCoord.w);vec4 outputColor_S0=vcolor_S0;float x_plus_1=varccoord_S0.x;float y=varccoord_S0.y;float coverage;if(0.0==x_plus_1){coverage=y;}else{float fn=x_plus_1*(x_plus_1-2.0);fn=((y)*(y)+(fn));float fnwidth=fwidth(fn);coverage=0.5-fn/fnwidth;coverage=clamp(coverage,0.0,1.0);}vec4 outputCoverage_S0=vec4(coverage);vec4 output_S1=texture(uTextureSampler_0_S1,vTransformedCoords_3_S0,-0.475)*outputColor_S0;vec2 _0_dxy0=uinnerRect_S2.xy-sk_FragCoord.xy;vec2 _1_dxy1=sk_FragCoord.xy-uinnerRect_S2.zw;vec2 _2_dxy=max(max(_0_dxy0,_1_dxy1),0.0);float _3_alpha=clamp(uradiusPlusHalf_S2.x-length(_2_dxy),0.0,1.0);vec4 output_S2=outputCoverage_S0*_3_alpha;{sk_FragColor=output_S1*output_S2;}}',
    '7a46b9':
        'uniform vec2 u_skRTFlip;out vec4 sk_FragColor;uniform vec4 uscale_S1_c0_c0_c0[2];uniform vec4 ubias_S1_c0_c0_c0[2];uniform float uthreshold_S1_c0_c0_c0;uniform mat3 umatrix_S1_c0_c0_c1;uniform vec4 uleftBorderColor_S1_c0_c0;uniform vec4 urightBorderColor_S1_c0_c0;uniform mat3 umatrix_S1_c1;uniform float urange_S1;uniform sampler2D uTextureSampler_0_S1;noperspective in vec4 vcolor_S0;noperspective in vec2 varccoord_S0;noperspective in vec2 vTransformedCoords_6_S0;void main(){vec4 sk_FragCoord=vec4(gl_FragCoord.x,u_skRTFlip.x+u_skRTFlip.y*gl_FragCoord.y,gl_FragCoord.z,gl_FragCoord.w);vec4 outputColor_S0=vcolor_S0;float x_plus_1=varccoord_S0.x;float y=varccoord_S0.y;float coverage;if(0.0==x_plus_1){coverage=y;}else{float fn=x_plus_1*(x_plus_1-2.0);fn=((y)*(y)+(fn));float fnwidth=fwidth(fn);coverage=0.5-fn/fnwidth;coverage=clamp(coverage,0.0,1.0);}vec4 outputCoverage_S0=vec4(coverage);vec4 _31_tmp_6_inColor=outputColor_S0;vec4 _32_input=_31_tmp_6_inColor;vec2 _35_tmp_3_coords=vTransformedCoords_6_S0;vec4 _36_t=vec4(length(_35_tmp_3_coords),1.0,0.0,0.0);vec4 _37_outColor;if(_36_t.x<0.0){_37_outColor=uleftBorderColor_S1_c0_c0;}else if(_36_t.x>1.0){_37_outColor=urightBorderColor_S1_c0_c0;}else{vec2 _39_tmp_1_coords=vec2(_36_t.x,0.0);float _40_t=_39_tmp_1_coords.x;vec4 _41_s;vec4 _42_b;if(_40_t<uthreshold_S1_c0_c0_c0){_41_s=uscale_S1_c0_c0_c0[0];_42_b=ubias_S1_c0_c0_c0[0];}else{_41_s=uscale_S1_c0_c0_c0[1];_42_b=ubias_S1_c0_c0_c0[1];}_37_outColor=_40_t*_41_s+_42_b;}_32_input=_37_outColor;vec4 _44_color=_32_input;float _45_value=texture(uTextureSampler_0_S1,mat3x2(umatrix_S1_c1)*vec3(sk_FragCoord.xy,1.0),-0.475).x-0.5;vec4 output_S1=vec4(clamp(_44_color.xyz+_45_value*urange_S1,0.0,_44_color.w),_44_color.w);{sk_FragColor=output_S1*outputCoverage_S0;}}',
    '5e9ada':
        'uniform vec2 u_skRTFlip;out vec4 sk_FragColor;uniform vec4 uscale_S1_c0_c0_c0[2];uniform vec4 ubias_S1_c0_c0_c0[2];uniform float uthreshold_S1_c0_c0_c0;uniform mat3 umatrix_S1_c0_c0_c1;uniform vec4 uleftBorderColor_S1_c0_c0;uniform vec4 urightBorderColor_S1_c0_c0;uniform mat3 umatrix_S1_c1;uniform float urange_S1;uniform sampler2D uTextureSampler_0_S1;noperspective in vec4 vcolor_S0;noperspective in vec2 varccoord_S0;noperspective in vec2 vTransformedCoords_6_S0;void main(){vec4 sk_FragCoord=vec4(gl_FragCoord.x,u_skRTFlip.x+u_skRTFlip.y*gl_FragCoord.y,gl_FragCoord.z,gl_FragCoord.w);vec4 outputColor_S0=vcolor_S0;float x_plus_1=varccoord_S0.x;float y=varccoord_S0.y;float coverage;if(0.0==x_plus_1){coverage=y;}else{float fn=x_plus_1*(x_plus_1-2.0);fn=((y)*(y)+(fn));float fnwidth=fwidth(fn);coverage=0.5-fn/fnwidth;coverage=clamp(coverage,0.0,1.0);}vec4 outputCoverage_S0=vec4(coverage);vec4 _31_tmp_6_inColor=outputColor_S0;vec4 _32_input=_31_tmp_6_inColor;vec2 _35_tmp_3_coords=vTransformedCoords_6_S0;vec4 _36_t=vec4(_35_tmp_3_coords.x+1e-05,1.0,0.0,0.0);vec4 _37_outColor;if(_36_t.x<0.0){_37_outColor=uleftBorderColor_S1_c0_c0;}else if(_36_t.x>1.0){_37_outColor=urightBorderColor_S1_c0_c0;}else{vec2 _39_tmp_1_coords=vec2(_36_t.x,0.0);float _40_t=_39_tmp_1_coords.x;vec4 _41_s;vec4 _42_b;if(_40_t<uthreshold_S1_c0_c0_c0){_41_s=uscale_S1_c0_c0_c0[0];_42_b=ubias_S1_c0_c0_c0[0];}else{_41_s=uscale_S1_c0_c0_c0[1];_42_b=ubias_S1_c0_c0_c0[1];}_37_outColor=_40_t*_41_s+_42_b;}_32_input=_37_outColor;vec4 _44_color=_32_input;float _45_value=texture(uTextureSampler_0_S1,mat3x2(umatrix_S1_c1)*vec3(sk_FragCoord.xy,1.0),-0.475).x-0.5;vec4 output_S1=vec4(clamp(_44_color.xyz+_45_value*urange_S1,0.0,_44_color.w),_44_color.w);{sk_FragColor=output_S1*outputCoverage_S0;}}',
    '8734c6':
        'out vec4 sk_FragColor;uniform mat3 umatrix_S1_c0;uniform sampler2D uTextureSampler_0_S1;noperspective in vec4 vcolor_S0;noperspective in vec2 varccoord_S0;noperspective in vec2 vTransformedCoords_3_S0;void main(){vec4 outputColor_S0=vcolor_S0;float x_plus_1=varccoord_S0.x;float y=varccoord_S0.y;float coverage;if(0.0==x_plus_1){coverage=y;}else{float fn=x_plus_1*(x_plus_1-2.0);fn=((y)*(y)+(fn));float fnwidth=fwidth(fn);coverage=0.5-fn/fnwidth;coverage=clamp(coverage,0.0,1.0);}vec4 outputCoverage_S0=vec4(coverage);vec4 _0_input=outputColor_S0;_0_input=texture(uTextureSampler_0_S1,vTransformedCoords_3_S0,-0.475);vec4 output_S1=_0_input;{sk_FragColor=(1.0-output_S1.w)*outputCoverage_S0;}}',
    db735d: 'uniform vec2 u_skRTFlip;out vec4 sk_FragColor;uniform mat3 umatrix_S1_c0;uniform vec4 uinnerRect_S2;uniform vec2 uradiusPlusHalf_S2;uniform sampler2D uTextureSampler_0_S1;noperspective in vec4 vcolor_S0;noperspective in vec2 varccoord_S0;noperspective in vec2 vTransformedCoords_3_S0;void main(){vec4 sk_FragCoord=vec4(gl_FragCoord.x,u_skRTFlip.x+u_skRTFlip.y*gl_FragCoord.y,gl_FragCoord.z,gl_FragCoord.w);vec4 outputColor_S0=vcolor_S0;float x_plus_1=varccoord_S0.x;float y=varccoord_S0.y;float coverage;if(0.0==x_plus_1){coverage=y;}else{float fn=x_plus_1*(x_plus_1-2.0);fn=((y)*(y)+(fn));float fnwidth=fwidth(fn);coverage=0.5-fn/fnwidth;coverage=clamp(coverage,0.0,1.0);}vec4 outputCoverage_S0=vec4(coverage);vec4 output_S1=texture(uTextureSampler_0_S1,vTransformedCoords_3_S0,-0.475)*outputColor_S0;vec2 _0_dxy0=uinnerRect_S2.xy-sk_FragCoord.xy;float _1_dx1=sk_FragCoord.x-uinnerRect_S2.z;vec2 _2_dxy=max(vec2(max(_0_dxy0.x,_1_dx1),_0_dxy0.y),0.0);float _3_bottomAlpha=clamp(uinnerRect_S2.w-sk_FragCoord.y,0.0,1.0);float _4_alpha=_3_bottomAlpha*clamp(uradiusPlusHalf_S2.x-length(_2_dxy),0.0,1.0);vec4 output_S2=outputCoverage_S0*_4_alpha;{sk_FragColor=output_S1*output_S2;}}',
};
const duPc = (texte: string) => {
    const dit = serrer(texte).replace(/\b(highp|mediump|lowp) /g, '');
    const nom = Object.keys(DU_PC).find((un) => DU_PC[un] === dit);
    return nom ? ` = ${nom} DU PC` : '';
};

/** Six more stroked concave paths in the window's own layer, or none. */
const tracer = (page: Page, oui: boolean) =>
    page.evaluate(
        ([tuile, poser]) => {
            document.getElementById('f8-traits')?.remove();
            if (!poser) return;
            const NS = 'http://www.w3.org/2000/svg';
            const dessin = document.createElementNS(NS, 'svg');
            dessin.id = 'f8-traits';
            dessin.setAttribute('viewBox', '0 0 8 8');
            dessin.style.cssText =
                'position:absolute;right:0;bottom:0;width:8px;height:8px;pointer-events:none';
            for (let n = 0; n < 6; n++) {
                const trait = document.createElementNS(NS, 'path');
                trait.setAttribute('d', 'M1 1H7L4 4L7 7H1');
                trait.setAttribute('fill', 'none');
                // Nearly nothing: the pictures are compared.
                trait.setAttribute('stroke', '#ffffff02');
                dessin.append(trait);
            }
            const cible = document.querySelector(tuile);
            if (!cible) throw new Error('no tile');
            cible.append(dessin);
        },
        [TUILE, oui] as const
    );

async function basculer(page: Page, oui: boolean): Promise<Suivi> {
    await suivre(page);
    await tracer(page, oui);
    await pause(900);
    return rendre(page, 1, 1);
}

/** Which painter drew, how much of the window, and for how long. */
function peintures(events: readonly TraceEvent[]) {
    const ops = new Map<string, number>();
    const couches = new Map<string, number>();
    let carte = 0;
    for (const { args, dur, name, ph } of events) {
        if (ph !== 'X') continue;
        if (/^\w+Op$/.test(name)) ops.set(name, (ops.get(name) ?? 0) + 1);
        if (/^RasterDecoderImpl::Do(Begin|End)?RasterCHROMIUM$/.test(name))
            carte += (dur ?? 0) / 1000;
        const tuile = args?.['tileData'] as { layerId?: number } | undefined;
        if (name === 'RasterTask' && tuile)
            couches.set(
                String(tuile.layerId),
                (couches.get(String(tuile.layerId)) ?? 0) + 1
            );
    }
    const dire = (m: Map<string, number>) =>
        [...m]
            .sort(([, a], [, b]) => b - a)
            .slice(0, 8)
            .map(([quoi, n]) => `${quoi} ${n}`)
            .join(', ') || 'rien';
    return {
        carte,
        dit: `${dire(ops)} ; carreaux par couche : ${dire(couches)}`,
        fondus: ops.get('FillRRectOp') ?? 0,
    };
}

/** The whole page, without what moves with the time. */
const photo = async (page: Page) => {
    await page.mouse.move(1, 1);
    await pause(900);
    return page.screenshot({ animations: 'allow' });
};

export async function jouer(
    dataDir: string,
    request: APIRequestContext,
    machine: number
): Promise<void> {
    test.setTimeout(19 * 60_000);
    const depuis = Date.now();
    await resetMockServers(request, ['xtream']);
    const premiere = await launchElectronApp(dataDir, { args: CARD });
    await addXtreamPortal(premiere.mainWindow);
    await waitForXtreamWorkspaceReady(premiere.mainWindow);
    const reponse = await request.get(
        `${xtreamMockServer}/player_api.php?username=user1&password=pass1&action=get_live_streams`
    );
    const xmltv = await createMutableTextServer(
        guide((await reponse.json()) as { epg_channel_id: string }[]),
        {
            contentType: 'application/xml; charset=utf-8',
            resourcePath: '/guide.xml',
        }
    );
    await premiere.mainWindow.evaluate(
        (url) => window.electron.forceFetchEpg(url),
        xmltv.resourceUrl
    );
    await xmltv.close();
    await closeElectronAppAndConfirmExit(premiere);

    const lignes: string[] = [];
    const textes = new Map<string, Programme>();
    const demandes = new Map<string, number[]>();
    const longues = new Map<string, number[]>();
    const temps = new Map<string, number[]>();
    const fondus = new Map<string, number[]>();
    const photos = new Map<string, Buffer>();
    const mettre = (m: Map<string, number[]>, cle: string, n: number) =>
        m.set(cle, [...(m.get(cle) ?? []), n]);
    let plusLong = 0;
    let tours = 0;
    for (let tour = 0; tour < TOURS; tour++) {
        const debutDuTour = Date.now();
        if (debutDuTour - depuis + plusLong > 17 * 60_000) break;
        for (const nom of NOMS.map(
            (_, n) => NOMS[(n + tour + machine) % NOMS.length]
        )) {
            const dossier = test
                .info()
                .outputPath(`programmes-${tour}-${NOMS.indexOf(nom)}`);
            mkdirSync(dossier, { recursive: true });
            const app = await launchElectronApp(dataDir, {
                args: [...CARD, ...FACONS[nom]],
                env: { ANGLE_SHADER_DUMP_PATH: dossier },
            });
            const page = app.mainWindow;
            try {
                await logos(page);
                await page.setViewportSize({ width: 1264, height: 681 });
                const vus = new Set<string>();
                const noter = (geste: string, faits: readonly Programme[]) => {
                    const dessins = faits.filter(
                        ({ sommets, texte }) =>
                            !sommets && !texte.startsWith('GL_VERTEX_SHADER')
                    );
                    for (const fait of dessins) textes.set(fait.cle, fait);
                    mettre(demandes, `${geste} | ${nom}`, dessins.length);
                    return dessins
                        .map(
                            ({ cle, texte }) =>
                                `${court(cle)}${duPc(texte)}${/arccoord/.test(texte) ? ' (six tracés)' : /uinnerRect/.test(texte) ? ' (découpe)' : ''}`
                        )
                        .join(', ');
                };
                await page.locator('[data-test-id="bar-tab-live"]').click();
                await expect(
                    page.locator('app-grid-list .channel-tile-live-dot').first()
                ).toBeVisible({ timeout: 30_000 });
                await ajouter(
                    page,
                    `${TUILE} .channel-tile-bar-fill{visibility:hidden} ${TUILE} .channel-tile-live-dot{animation:none!important}`
                );
                // The six drawings of Films are made at rest meanwhile.
                await pause(6000);
                lignes.push(
                    `== ${nom}, tour ${tour + 1}`,
                    `ouvrir : ${noter('ouvrir', neufs(dossier, vus)) || 'aucun programme'}`
                );
                if (nom === 'les dessins de plus')
                    for (const quoi of Object.keys(DESSINS)) {
                        const pire = await peindre(page, quoi);
                        await pause(400);
                        const dits = noter(
                            `au repos, ${quoi}`,
                            neufs(dossier, vus)
                        );
                        lignes.push(
                            `au repos, ${quoi} : ${dits || 'rien de neuf'} ; pire image ${pire.toFixed(0)} ms`
                        );
                    }
                const cdp = await app.electronApp.context().newCDPSession(page);
                for (const [geste, faire] of [
                    ['bas', () => rouler(page, 1)],
                    ['haut', () => rouler(page, -1)],
                    ['souris', () => survoler(page)],
                    ['bascule', () => basculer(page, true)],
                    ['retour', () => basculer(page, false)],
                    ['rebascule', () => basculer(page, true)],
                ] as const) {
                    if (tour === 0 && geste === 'bascule')
                        photos.set(
                            `${nom}, avant la bascule`,
                            await photo(page)
                        );
                    const lu = await mesurer(cdp, dossier, vus, faire);
                    await page.mouse.move(1, 1);
                    await pause(700);
                    const dits = noter(geste, [
                        ...lu.neufs,
                        ...neufs(dossier, vus),
                    ]);
                    const { images } = lu.suivi;
                    const pire = Math.max(
                        0,
                        ...images.slice(1).map((t, n) => t - images[n])
                    );
                    const { carte, dit, fondus: n } = peintures(lu.events);
                    mettre(longues, `${geste} | ${nom}`, pire);
                    mettre(temps, `${geste} | ${nom}`, carte);
                    mettre(fondus, `${geste} | ${nom}`, n);
                    lignes.push(
                        `${geste} : la plus longue ${pire.toFixed(0)} ms ; la carte ${carte.toFixed(0)} ms ; programmes : ${dits || 'aucun'} ; ${dit}`
                    );
                }
                if (tour === 0)
                    photos.set(`${nom}, après la bascule`, await photo(page));
                expect(vus.size, 'ANGLE wrote its programs').toBeGreaterThan(5);
            } finally {
                await closeElectronAppAndConfirmExit(app);
            }
        }
        tours++;
        plusLong = Math.max(plusLong, Date.now() - debutDuTour);
    }
    const temoin = photos.get('comme aujourd’hui, avant la bascule');
    const images: string[] = [];
    for (const [nom, png] of photos)
        if (temoin && png !== temoin)
            images.push(
                `LA PAGE, ${nom} contre aujourd'hui avant la bascule : ${await memeImage(temoin, png)}`
            );
    const table = (titre: string, m: Map<string, number[]>) => [
        titre,
        ...[...m].map(
            ([cle, n]) =>
                `${cle} : ${milieu(n).toFixed(0)} (${n.map((x) => x.toFixed(0)).join(', ')})`
        ),
    ];
    const resume = [
        `LE PLAN B, l'app relancée à chaque façon ; ${tours} tours sur ${TOURS}, ${Math.round(plusLong / 1000)} s le plus long`,
        ...images,
        ...table('LES PROGRAMMES DEMANDÉS, au milieu :', demandes),
        ...table(
            'LES FillRRectOp (le peintre « six tracés »), au milieu :',
            fondus
        ),
        ...table('LA PLUS LONGUE IMAGE (ms de cette machine) :', longues),
        ...table('LE TEMPS DE LA CARTE (ms de cette machine) :', temps),
    ];
    console.log([...resume, ...lignes].join('\n'));
    await ecrire(test.info().outputPath('tuiles.png'), [...resume, ...lignes]);
    const tracés = (un: Programme) => Number(/arccoord/.test(un.texte));
    const dits = [...textes.values()]
        .sort((a, b) => tracés(b) - tracés(a))
        .map(({ cle, texte }) => `### ${court(cle)}\n${serrer(texte)}`);
    console.log(dits.join('\n'));
    await ecrire(test.info().outputPath('textes.png'), dits);
}
