/**
 * Generateur de sapins.
 *
 * Deux morphologies, meme contrat :
 *
 *  - "silhouette" (defaut, celle de la reference) : UN seul contour ferme.
 *    Depuis la fleche, chaque flanc descend en diagonale vers une pointe de
 *    branche, remonte brievement vers l'interieur (l'encoche), puis repart
 *    plus bas et plus large. Le bas se referme par deux obliques qui
 *    rejoignent un tronc court. Silhouette lisible meme a 20 px de haut.
 *
 *  - "tiers" : etages triangulaires empiles, remplis en blanc opaque et se
 *    masquant les uns les autres. Plus riche, pour les arbres de premier plan.
 *
 * Dans les deux cas la matiere vient d'une texture (pointilles ou hachures)
 * posee du cote oppose a la lumiere. Aucun aplat de gris.
 */

import { makeComponent, type Component } from "../core/component.ts";
import { boundsOf, clamp, lerp, normalize, rotate, toRad, type Vec2 } from "../core/geom.ts";
import {
  clipSegmentsToHalfPlane,
  dirFromAngle,
  hatchPolygon,
  type Segment,
} from "../core/hatch.ts";
import { inkCurve, inkPolyline, strokePasses, type InkOptions } from "../core/ink.ts";
import { PAPER, PEN_WIDTH, safeSpacing } from "../core/pen.ts";
import { createRng, type Rng } from "../core/rng.ts";
import { dotsToPathData, stipplePolygon } from "../core/texture.ts";
import { group, num, path, type SvgNode } from "../core/svg.ts";

export type FirStyle = "silhouette" | "tiers";
export type FirTexture = "stipple" | "hatch" | "none";

export interface FirOptions {
  seed?: number | string;
  /** Morphologie du feuillage. */
  style?: FirStyle;
  /** Hauteur totale en pixels, du sol a la fleche. */
  height?: number;
  /** Largeur maximale du feuillage, en fraction de la hauteur. */
  widthRatio?: number;
  /** Nombre d'etages de branches ; calcule d'apres la hauteur si omis. */
  tiers?: number;
  /** Profil du cone : < 1 flancs galbes et arbre trapu, > 1 silhouette elancee. */
  taper?: number;
  /** Profondeur des encoches entre etages, en fraction de la demi-largeur. */
  notchDepth?: number;
  /** Remontee des encoches, en fraction de la hauteur d'un etage. */
  notchRise?: number;
  /** Plongee des pointes de branches, en fraction de la hauteur d'etage. */
  droop?: number;
  /** Hauteur du tronc visible, en fraction de la hauteur totale. */
  trunkRatio?: number;
  /** Largeur du tronc, en fraction de la demi-largeur du feuillage. */
  trunkWidth?: number;
  /** Inclinaison de l'arbre en degres (positif = penche a droite). */
  lean?: number;
  /**
   * Amplitude du tirage automatique des parametres non fournis, 0 a 1.
   * 0 = tous les arbres ont exactement la morphologie par defaut.
   */
  variation?: number;
  /** Nature du remplissage. */
  texture?: FirTexture;
  /** Densite de la texture d'ombre, 0 (aucune) a 1 (dense). */
  shade?: number;
  /** Direction d'ou vient la lumiere, en degres ecran. -135 = haut-gauche. */
  lightAngleDeg?: number;
  /** Amplitude du tremble du trait. 0 = trait geometrique parfait. */
  jitter?: number;
  /**
   * Largeur de la plume, unique pour tout le dessin. Un trait n'est jamais
   * epaissi : pour l'appuyer, on augmente `outlinePasses`.
   */
  penWidth?: number;
  /**
   * Nombre de passes du contour exterieur. 2 = deux traits colles, seule
   * facon d'appuyer un contour avec une plume d'epaisseur fixe.
   */
  outlinePasses?: number;
  /** 0 = silhouette nue, 1 = standard, 2 = branches internes suggerees. */
  detail?: 0 | 1 | 2;
  /** Petites touffes d'herbe au pied de l'arbre. */
  ground?: boolean;
}

type ResolvedFir = Required<Omit<FirOptions, "seed">> & { seed: string };

const DEFAULTS = {
  style: "silhouette" as FirStyle,
  height: 120,
  widthRatio: 0.5,
  taper: 0.85,
  notchDepth: 0.52,
  notchRise: 0.15,
  droop: 0.12,
  trunkRatio: 0.07,
  trunkWidth: 0.16,
  lean: 0,
  variation: 0.7,
  texture: "hatch" as FirTexture,
  shade: 0.55,
  lightAngleDeg: -135,
  jitter: 0.22,
  penWidth: PEN_WIDTH,
  outlinePasses: 1,
  detail: 1 as 0 | 1 | 2,
  ground: true,
};

/**
 * Resout les options.
 *
 * Point important pour peupler une foret : un parametre NON fourni est tire
 * autour de sa valeur par defaut, de sorte que deux seeds donnent deux arbres
 * de morphologies differentes et pas seulement deux textures differentes. Un
 * parametre fourni explicitement, lui, est respecte a l'identique. Mettre
 * `variation: 0` desactive completement ce tirage.
 */
function resolveOptions(options: FirOptions, rng: Rng): ResolvedFir {
  const v = clamp(options.variation ?? DEFAULTS.variation, 0, 1);
  /** Valeur par defaut bruitee de +/- `spread` (en relatif), si non fournie. */
  const auto = (given: number | undefined, base: number, spread: number): number =>
    given ?? base * (1 + rng.jitter(spread * v));

  const height = auto(options.height, DEFAULTS.height, 0.1);
  const autoTiers = clamp(Math.round(height / 42) + 1, 2, 6);

  return {
    seed: String(options.seed ?? "fir"),
    style: options.style ?? DEFAULTS.style,
    variation: v,
    height,
    widthRatio: auto(options.widthRatio, DEFAULTS.widthRatio, 0.14),
    tiers:
      options.tiers ??
      clamp(autoTiers + (rng.next() < 0.3 * v ? (rng.bool() ? 1 : -1) : 0), 2, 6),
    taper: auto(options.taper, DEFAULTS.taper, 0.16),
    notchDepth: clamp(auto(options.notchDepth, DEFAULTS.notchDepth, 0.16), 0.1, 0.75),
    notchRise: clamp(auto(options.notchRise, DEFAULTS.notchRise, 0.3), 0, 0.6),
    droop: auto(options.droop, DEFAULTS.droop, 0.4),
    trunkRatio: auto(options.trunkRatio, DEFAULTS.trunkRatio, 0.25),
    trunkWidth: auto(options.trunkWidth, DEFAULTS.trunkWidth, 0.2),
    lean: options.lean ?? rng.jitter(2 * v),
    texture: options.texture ?? DEFAULTS.texture,
    shade: clamp(auto(options.shade, DEFAULTS.shade, 0.25), 0, 1),
    lightAngleDeg: options.lightAngleDeg ?? DEFAULTS.lightAngleDeg,
    jitter: options.jitter ?? DEFAULTS.jitter,
    penWidth: options.penWidth ?? DEFAULTS.penWidth,
    outlinePasses: Math.max(1, Math.round(options.outlinePasses ?? DEFAULTS.outlinePasses)),
    detail: options.detail ?? DEFAULTS.detail,
    ground: options.ground ?? DEFAULTS.ground,
  };
}

interface Metrics {
  /** Demi-largeur maximale du feuillage. */
  maxHalf: number;
  /** Hauteur du tronc visible. */
  trunkH: number;
  /** Hauteur du feuillage. */
  canopyH: number;
  /** Demi-largeur du tronc. */
  trunkHalf: number;
}

function metricsOf(opt: ResolvedFir): Metrics {
  const maxHalf = (opt.height * opt.widthRatio) / 2;
  const trunkH = opt.height * opt.trunkRatio;
  return {
    maxHalf,
    trunkH,
    canopyH: opt.height - trunkH,
    trunkHalf: Math.max(0.6, maxHalf * opt.trunkWidth),
  };
}

// ---------------------------------------------------------------------------
// Style "silhouette"
// ---------------------------------------------------------------------------

/**
 * Contour ferme complet, parcouru dans le sens horaire depuis la fleche :
 * flanc droit vers le bas, tronc, puis flanc gauche vers le haut.
 */
function buildSilhouette(opt: ResolvedFir, rng: Rng): Vec2[] {
  const m = metricsOf(opt);
  const n = opt.tiers;

  // Le dernier etage laisse la place a la jupe qui rejoint le tronc.
  const skirt = 0.55;
  const span = n + skirt;

  interface Step {
    tip: Vec2;
    notch: Vec2;
  }

  const steps: Step[] = [];
  for (let i = 0; i < n; i++) {
    const f = (i + 1) / span;
    const halfWidth = m.maxHalf * Math.pow((i + 1) / n, opt.taper) * (1 + rng.jitter(0.05));
    const tierH = m.canopyH / span;
    const tipY = -opt.height + m.canopyH * f + tierH * opt.droop * (1 + rng.jitter(0.25));
    const tip: Vec2 = { x: halfWidth, y: tipY };
    const notch: Vec2 = {
      x: halfWidth * (1 - opt.notchDepth * (1 + rng.jitter(0.15))),
      y: tipY - tierH * opt.notchRise * (1 + rng.jitter(0.15)),
    };
    steps.push({ tip, notch });
  }

  const apex: Vec2 = { x: 0, y: -opt.height };
  const right: Vec2[] = [];
  for (const step of steps) {
    right.push(step.tip, step.notch);
  }
  // Le dernier point utile est la pointe basse : on retire son encoche.
  right.pop();

  // Jupe : la derniere pointe redescend vers le sommet du tronc.
  const skirtEnd: Vec2 = { x: m.trunkHalf, y: -m.trunkH };

  return [
    apex,
    ...right,
    skirtEnd,
    { x: m.trunkHalf * 1.15, y: 0 },
    { x: -m.trunkHalf * 1.15, y: 0 },
    { x: -skirtEnd.x, y: skirtEnd.y },
    ...right.map((p) => ({ x: -p.x, y: p.y })).reverse(),
  ];
}

// ---------------------------------------------------------------------------
// Style "tiers"
// ---------------------------------------------------------------------------

interface Tier {
  outline: Vec2[];
  apex: Vec2;
  bottomY: number;
  halfWidth: number;
  /** Angle du flanc droit en degres : la texture s'y aligne. */
  slopeAngleDeg: number;
  tips: Vec2[];
}

/**
 * Nombre d'etages dessines en style "tiers" : plus nombreux et plus plats que
 * les dents de la silhouette, d'ou le doublement.
 */
function stackedTierCount(opt: ResolvedFir): number {
  return clamp(opt.tiers * 2, 4, 12);
}

function buildTier(index: number, opt: ResolvedFir, rng: Rng): Tier {
  const m = metricsOf(opt);
  const n = stackedTierCount(opt);
  const overlap = 0.35;

  const fBottom = index / n;
  const fTop = Math.min(1, (index + 1 + overlap) / n);
  const yBottom = -m.trunkH - m.canopyH * fBottom;
  const yTop = -m.trunkH - m.canopyH * fTop;
  const tierH = yBottom - yTop;

  const halfWidth = m.maxHalf * Math.pow(1 - fBottom, opt.taper) * (1 + rng.jitter(0.05));
  const droop = tierH * opt.droop * 2.2 * (1 + rng.jitter(0.18));
  const tooth = tierH * 0.16 * (1 + rng.jitter(0.2));

  // Bord inferieur : petites dents, l'ensemble plongeant vers les pointes.
  const teeth = clamp(2 * Math.round(halfWidth / Math.max(1.6, m.maxHalf * 0.2)), 4, 16);
  const bottom: Vec2[] = [];
  const tips: Vec2[] = [];
  for (let j = 0; j <= teeth; j++) {
    const u = -1 + (2 * j) / teeth;
    const isTip = j % 2 === 0;
    const y = yBottom + droop * u * u - (isTip ? 0 : tooth * (1 + rng.jitter(0.25)));
    const point = { x: u * halfWidth, y };
    bottom.push(point);
    if (isTip) tips.push(point);
  }

  const apex: Vec2 = { x: 0, y: yTop };
  const bow = halfWidth * 0.1;
  const flank = (to: Vec2, sign: number): Vec2[] =>
    [1, 2].map((s) => {
      const t = s / 3;
      return {
        x: lerp(apex.x, to.x, t) + sign * bow * Math.sin(Math.PI * t),
        y: lerp(apex.y, to.y, t),
      };
    });

  const left = bottom[0] as Vec2;
  const right = bottom[bottom.length - 1] as Vec2;
  const outline = [apex, ...flank(left, 1), ...bottom, ...flank(right, -1).reverse()];
  const slopeAngleDeg = (Math.atan2(right.y - apex.y, right.x - apex.x) * 180) / Math.PI;

  return { outline, apex, bottomY: yBottom, halfWidth, slopeAngleDeg, tips };
}

function buildTrunk(opt: ResolvedFir, rng: Rng): Vec2[] {
  const m = metricsOf(opt);
  // Le tronc remonte sous le feuillage : seul son pied reste visible.
  const top = -(m.trunkH + opt.height * 0.07);
  const half = m.trunkHalf * (1 + rng.jitter(0.12));
  const flare = half * 1.9;
  return [
    { x: -flare, y: 0 },
    { x: -half * 1.1, y: top * 0.45 },
    { x: -half * 0.85, y: top },
    { x: half * 0.85, y: top },
    { x: half * 1.1, y: top * 0.45 },
    { x: flare, y: 0 },
  ];
}

// ---------------------------------------------------------------------------
// Textures et details
// ---------------------------------------------------------------------------

/**
 * Direction de l'ombre.
 *
 * Sur un arbre, la lumiere rasante ne cree pas une ombre "en bas" mais une
 * ombre "a droite" : on aplatit fortement la composante verticale, sinon la
 * texture s'accumule dans le bas du feuillage et le sommet reste vide.
 */
function shadowDirection(opt: ResolvedFir): Vec2 {
  const d = dirFromAngle(opt.lightAngleDeg + 180 + opt.lean);
  // Un etage isole est une forme large et plate : son ombre garde une vraie
  // composante verticale, alors que la silhouette entiere s'ombre par la
  // droite.
  const flatten = opt.style === "tiers" ? 0.8 : 0.3;
  return normalize({ x: d.x, y: d.y * flatten });
}

/**
 * Echelle de la texture.
 *
 * L'ecartement est exprime en largeurs de plume : c'est la plume qui fixe la
 * finesse possible, pas la taille du sujet. Une legere dependance a la taille
 * (racine carree) evite qu'un tres grand arbre ne devienne une masse noire.
 */
function textureSpacing(opt: ResolvedFir, base: number): number {
  const size = Math.sqrt(opt.height / DEFAULTS.height);
  return safeSpacing(opt.penWidth * base * size, opt.penWidth);
}

/** Pointilles : points et tirets courts, tous a la largeur de la plume. */
function stippleNodes(
  polygon: readonly Vec2[],
  opt: ResolvedFir,
  rng: Rng,
  ink: InkOptions,
): SvgNode[] {
  if (opt.shade <= 0) return [];
  const spacing = Math.max(
    textureSpacing(opt, lerp(14, 6, opt.shade)),
    opt.penWidth * 4,
  );

  const marks = stipplePolygon(polygon, {
    rng,
    spacing,
    edgeMargin: Math.max(opt.penWidth * 1.6, spacing * 0.32),
    shadowDir: shadowDirection(opt),
    bias: 0.38,
    dashRatio: 0.38,
    dashLength: spacing * 0.3,
    dashAngleDeg: 30 + opt.lean,
    maxMarks: 120,
  });

  const nodes: SvgNode[] = [];
  if (marks.dots.length > 0) {
    // Un point = un sous-chemin de longueur nulle : la plume pique et repart.
    nodes.push(path(dotsToPathData(marks.dots)));
  }
  if (marks.dashes.length > 0) {
    const d = marks.dashes
      .map(([a, b], i) => inkPolyline([a, b], { ...ink, phase: (ink.phase ?? 0) + i * 23 }))
      .join(" ");
    nodes.push(path(d));
  }
  return nodes;
}

/**
 * Hachures : l'ombrage par defaut.
 *
 * Traits paralleles alignes sur la pente des branches, limites au cote oppose
 * a la lumiere. La valeur (clair/fonce) ne vient QUE de l'ecartement ; au-dela
 * d'un certain assombrissement on ajoute une seconde famille croisee dans le
 * coeur de l'ombre plutot que de resserrer jusqu'a l'aplat.
 */
function hatchNodes(
  polygon: readonly Vec2[],
  opt: ResolvedFir,
  rng: Rng,
  ink: InkOptions,
  angleDeg: number,
): SvgNode[] {
  if (opt.shade <= 0) return [];

  const perTier = opt.style === "tiers" ? 0.85 : 1;
  const spacing = textureSpacing(opt, lerp(7, 3.2, opt.shade) * perTier);
  const shadowDir = shadowDirection(opt);
  const box = boundsOf(polygon);
  const center: Vec2 = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // Profondeur mesuree sur la LARGEUR : l'ombre progresse lateralement.
  const reach = box.width * 0.5;

  /** Une famille de traits paralleles, coupee a `depth` dans l'ombre. */
  const family = (angle: number, step: number, depth: number): Segment[] => {
    const raw = hatchPolygon(polygon, {
      angleDeg: angle,
      spacing: step,
      inset: step * 0.18,
      lengthJitter: 0.35,
      skip: 0.1,
      offsetJitter: 0.18,
      minLength: opt.penWidth * 1.2,
      rng,
    });
    return clipSegmentsToHalfPlane(
      raw,
      {
        x: center.x + shadowDir.x * reach * depth,
        y: center.y + shadowDir.y * reach * depth,
      },
      shadowDir,
      step * 0.9,
      rng,
    );
  };

  const segments = family(angleDeg, spacing, 0.05);
  if (opt.shade > 0.72) {
    // Coeur de l'ombre : seconde famille croisee, plus lache.
    segments.push(...family(angleDeg + 58, spacing * 1.5, 0.45));
  }
  if (segments.length === 0) return [];

  const d = segments
    .map(([a, b], i) => inkPolyline([a, b], { ...ink, phase: (ink.phase ?? 0) + i * 13 }))
    .join(" ");
  return [path(d)];
}

function textureNodes(
  polygon: readonly Vec2[],
  opt: ResolvedFir,
  rng: Rng,
  ink: InkOptions,
  hatchAngleDeg: number,
): SvgNode[] {
  switch (opt.texture) {
    case "stipple":
      return stippleNodes(polygon, opt, rng, ink);
    case "hatch":
      return hatchNodes(polygon, opt, rng, ink, hatchAngleDeg);
    default:
      return [];
  }
}

/** Petites touffes d'herbe au pied, comme les reperes au sol de la reference. */
function buildGroundTufts(opt: ResolvedFir, rng: Rng): Vec2[][] {
  const scale = opt.height / DEFAULTS.height;
  const spread = (opt.height * opt.widthRatio) / 2;
  const tufts: Vec2[][] = [];

  for (let i = 0; i < rng.int(3, 5); i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * spread * rng.range(0.55, 1.2);
    const h = rng.range(2, 4.5) * scale;
    const tilt = rng.range(-0.55, 0.55);
    tufts.push([
      { x, y: 0 },
      { x: x + h * tilt, y: -h },
    ]);
  }
  return tufts;
}

/** Nervure centrale et amorces de branches, visibles sur les gros sujets. */
function buildInnerBranches(opt: ResolvedFir, rng: Rng): Vec2[][] {
  const m = metricsOf(opt);
  const strokes: Vec2[][] = [];
  const n = opt.tiers;
  const span = n + 0.55;

  for (let i = 1; i < n; i++) {
    if (!rng.bool(0.7)) continue;
    const f = (i + 0.5) / span;
    const y = -opt.height + m.canopyH * f;
    const halfWidth = m.maxHalf * Math.pow((i + 0.5) / n, opt.taper);
    const side = rng.bool() ? 1 : -1;
    const l = halfWidth * rng.range(0.35, 0.65);
    strokes.push([
      { x: side * halfWidth * 0.1, y: y - l * 0.4 },
      { x: side * l, y },
    ]);
  }
  return strokes;
}

// ---------------------------------------------------------------------------

/** Cree un sapin. L'origine (0, 0) du composant est le pied de l'arbre. */
export function createFir(options: FirOptions = {}): Component {
  const rng = createRng(options.seed ?? "fir");
  const opt = resolveOptions(options, rng.fork("variation"));
  const shapeRng = rng.fork("shape");
  const textureRng = rng.fork("texture");
  const detailRng = rng.fork("detail");

  const leanRad = toRad(opt.lean);
  const tilt = (p: Vec2): Vec2 => (opt.lean === 0 ? p : rotate(p, leanRad));
  const tiltAll = (pts: readonly Vec2[]): Vec2[] => pts.map(tilt);

  const ink = (phase: number, jitterScale = 1): InkOptions => ({
    jitter: opt.jitter * jitterScale,
    sampleStep: Math.max(1.8, opt.height * 0.035),
    frequency: 0.1,
    seed: `${opt.seed}::ink`,
    phase,
  });

  const children: SvgNode[] = [];
  const outlinePoints: Vec2[] = [];

  // --- touffes au sol ------------------------------------------------------
  if (opt.ground) {
    const tufts = buildGroundTufts(opt, detailRng);
    const d = tufts
      .map((t, i) => inkPolyline(tiltAll(t), ink(300 + i * 17, 0.6)))
      .join(" ");
    if (d) {
      children.push(path(d));
      for (const t of tufts) outlinePoints.push(...tiltAll(t));
    }
  }

  if (opt.style === "silhouette") {
    const outline = tiltAll(buildSilhouette(opt, shapeRng));
    outlinePoints.push(...outline);

    // Le contour est le seul trait que l'on peut appuyer, en le repassant.
    children.push(
      path(
        strokePasses(outline, opt.outlinePasses, ink(3), {
          closed: true,
          penWidth: opt.penWidth,
        }),
        { fill: PAPER },
      ),
    );

    if (opt.detail >= 2) {
      const d = buildInnerBranches(opt, detailRng)
        .map((b, i) => inkPolyline(tiltAll(b), ink(400 + i * 29, 0.6)))
        .join(" ");
      if (d) children.push(path(d));
    }

    children.push(...textureNodes(outline, opt, textureRng, ink(7, 0.5), 30 + opt.lean));
  } else {
    const trunk = tiltAll(buildTrunk(opt, shapeRng));
    outlinePoints.push(...trunk);
    children.push(path(inkCurve(trunk, ink(11), false), { fill: PAPER }));

    // Du bas vers le haut : chaque etage masque le sommet du precedent.
    for (let i = 0; i < stackedTierCount(opt); i++) {
      const tier = buildTier(i, opt, shapeRng);
      const outline = tiltAll(tier.outline);
      outlinePoints.push(...outline);

      const parts: SvgNode[] = [
        path(
          strokePasses(outline, opt.outlinePasses, ink(i * 37 + 3), {
            closed: true,
            penWidth: opt.penWidth,
          }),
          { fill: PAPER },
        ),
        ...textureNodes(
          outline,
          opt,
          textureRng,
          ink(i * 53 + 7, 0.5),
          tier.slopeAngleDeg + opt.lean,
        ),
      ];

      if (opt.detail >= 2) {
        const d = tier.tips
          .filter((tip) => Math.abs(tip.x) > tier.halfWidth * 0.3 && detailRng.bool(0.5))
          .map((tip, k) => {
            const inward = -Math.sign(tip.x);
            const l = detailRng.range(0.2, 0.35) * tier.halfWidth;
            return inkPolyline(
              tiltAll([
                { x: tip.x + inward * l * 0.15, y: tip.y - opt.penWidth },
                { x: tip.x + inward * l, y: tip.y - l * 0.7 },
              ]),
              ink(i * 71 + k * 19, 0.5),
            );
          })
          .join(" ");
        if (d) parts.push(path(d));
      }

      children.push(group({ class: "fir-tier", "data-tier": i }, parts));
    }
  }

  const m = metricsOf(opt);
  const bounds = boundsOf(outlinePoints);

  return makeComponent({
    kind: "fir",
    seed: opt.seed,
    children,
    outline: outlinePoints,
    groundRadius: m.maxHalf * 0.8,
    height: bounds.height,
    penWidth: opt.penWidth,
    padding: opt.penWidth * opt.outlinePasses + opt.jitter * 2,
    meta: { ...opt },
  });
}

/** Variantes pretes a l'emploi, utiles pour peupler une foret. */
export const FIR_PRESETS: Record<string, FirOptions> = {
  standard: {},
  jeune: { height: 70, widthRatio: 0.5, tiers: 3, shade: 0.5 },
  eleve: { height: 165, widthRatio: 0.36, taper: 1, tiers: 6 },
  trapu: { height: 95, widthRatio: 0.6, taper: 0.7, notchDepth: 0.4, shade: 0.6 },
  fleche: { height: 150, widthRatio: 0.3, taper: 1.15, tiers: 6, shade: 0.5 },
  esquisse: { jitter: 0.7, shade: 0.3, ground: false },
  net: { jitter: 0, shade: 0.5 },
  detaille: { detail: 2, shade: 0.7, height: 140 },
  // Contour appuye : deux passes collees, jamais un trait plus epais.
  "contour-appuye": { outlinePasses: 2 },
  "ombre-dense": { shade: 0.9 },
  pointille: { texture: "stipple" },
  nu: { texture: "none", ground: false },
  etages: { style: "tiers", height: 140, shade: 0.55 },
  "etages-pointilles": { style: "tiers", texture: "stipple", height: 140 },
};
