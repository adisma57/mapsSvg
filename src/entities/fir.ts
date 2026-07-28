/**
 * Generateur de sapins.
 *
 * Ce qui distingue un dessin d'un trace machine tient a trois choses, et le
 * generateur les traite comme des regles, pas comme des reglages :
 *
 *  1. AUCUNE SYMETRIE. Les deux flancs sont tires independamment : largeurs,
 *     hauteurs de pointes, profondeurs d'encoches different d'un cote a
 *     l'autre. Un arbre miroir se reconnait immediatement (`asymmetry: 0`
 *     retablit le miroir si on en veut un).
 *  2. AUCUNE ARETE DROITE. Chaque descente vers une pointe est galbee, chaque
 *     dessous de branche s'affaisse. Une branche ne va jamais en ligne droite.
 *  3. L'OMBRE SUIT LA FORME. Elle n'est pas un remplissage calcule mais des
 *     traits suspendus sous chaque etage de branches, dans le sens de la
 *     branche, longs pres de la pointe et courts pres du tronc — la maniere
 *     dont on ombre reellement un conifere a la plume.
 *
 * S'y ajoute le geste : derive lente du trait, levees de plume, depassement au
 * point de fermeture.
 *
 * Deux morphologies partagent ce contrat : "silhouette" (defaut, un seul
 * contour ferme, lisible jusqu'a ~20 px) et "tiers" (etages empiles opaques,
 * pour les sujets de premier plan).
 */

import { makeComponent, type Component } from "../core/component.ts";
import {
  boundsOf,
  clamp,
  distanceToPolygon,
  len,
  lerp,
  lerpVec,
  normalize,
  pointInPolygon,
  rotate,
  sub,
  toRad,
  type Vec2,
} from "../core/geom.ts";
import {
  clipSegmentsToHalfPlane,
  dirFromAngle,
  hatchPolygon,
  type Segment,
} from "../core/hatch.ts";
import {
  inkCurve,
  inkPolyline,
  inkRuns,
  jitterPolyline,
  polylineToPath,
  runsToPath,
  type InkOptions,
} from "../core/ink.ts";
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
  /** Galbe des aretes : 0 = segments droits, 0.2 = branches tres cintrees. */
  bow?: number;
  /**
   * Divergence entre les deux flancs, 0 a 1. A 0 l'arbre est parfaitement
   * miroir — ce qui se voit tout de suite.
   */
  asymmetry?: number;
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
  /** Densite de l'ombre, 0 (aucune) a 1 (dense). */
  shade?: number;
  /** Direction d'ou vient la lumiere, en degres ecran. -135 = haut-gauche. */
  lightAngleDeg?: number;
  /** Amplitude de la derive du trait. 0 = trait geometrique parfait. */
  jitter?: number;
  /** Proportion du contour ou la plume se leve, 0 a 1. */
  gaps?: number;
  /** Depassement au point de fermeture du contour, en largeurs de plume. */
  overshoot?: number;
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
  droop: 0.22,
  bow: 0.06,
  asymmetry: 1,
  trunkRatio: 0.07,
  trunkWidth: 0.16,
  lean: 0,
  variation: 0.7,
  texture: "hatch" as FirTexture,
  shade: 0.55,
  lightAngleDeg: -135,
  jitter: 0.5,
  gaps: 0.05,
  overshoot: 2,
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
    bow: auto(options.bow, DEFAULTS.bow, 0.3),
    asymmetry: clamp(options.asymmetry ?? DEFAULTS.asymmetry, 0, 1),
    trunkRatio: auto(options.trunkRatio, DEFAULTS.trunkRatio, 0.25),
    trunkWidth: auto(options.trunkWidth, DEFAULTS.trunkWidth, 0.2),
    lean: options.lean ?? rng.jitter(2 * v),
    texture: options.texture ?? DEFAULTS.texture,
    shade: clamp(auto(options.shade, DEFAULTS.shade, 0.25), 0, 1),
    lightAngleDeg: options.lightAngleDeg ?? DEFAULTS.lightAngleDeg,
    jitter: options.jitter ?? DEFAULTS.jitter,
    gaps: clamp(options.gaps ?? DEFAULTS.gaps, 0, 1),
    overshoot: options.overshoot ?? DEFAULTS.overshoot,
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

/** Un etage de branches, vu d'un seul cote de l'arbre. */
interface Branch {
  /** Point de depart de la descente : la fleche, ou l'encoche du dessus. */
  from: Vec2;
  /** Pointe exterieure de la branche. */
  tip: Vec2;
  /** Creux interieur qui la separe de l'etage suivant. */
  notch: Vec2;
}

/**
 * Arete galbee entre deux points.
 *
 * `sign` choisit le cote du gonflement. Une branche de conifere n'est jamais
 * rectiligne : elle part du tronc, s'affaisse, puis se releve legerement a la
 * pointe.
 */
function bowedEdge(a: Vec2, b: Vec2, amount: number, sign: number, steps = 4): Vec2[] {
  const chord = sub(b, a);
  const length = len(chord);
  if (length === 0 || amount === 0) return [b];
  const n = normalize({ x: -chord.y, y: chord.x });
  const out: Vec2[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const bulge = Math.sin(Math.PI * t) * amount * length * sign;
    const p = lerpVec(a, b, t);
    out.push({ x: p.x + n.x * bulge, y: p.y + n.y * bulge });
  }
  return out;
}

/**
 * Un flanc complet, de la fleche au tronc.
 *
 * Tire independamment pour chaque cote : c'est la source principale du
 * caractere dessine.
 */
function buildFlank(
  side: 1 | -1,
  opt: ResolvedFir,
  rng: Rng,
): { points: Vec2[]; branches: Branch[] } {
  const m = metricsOf(opt);
  const n = opt.tiers;
  const skirt = 0.55;
  const span = n + skirt;
  const tierH = m.canopyH / span;
  const a = opt.asymmetry;

  const apex: Vec2 = { x: 0, y: -opt.height };
  const points: Vec2[] = [];
  const branches: Branch[] = [];
  let from = apex;

  for (let i = 0; i < n; i++) {
    const f = ((i + 1) / span) * (1 + rng.jitter(0.05 * a));
    const halfWidth =
      m.maxHalf * Math.pow((i + 1) / n, opt.taper) * (1 + rng.jitter(0.12 * a));
    const tipY =
      -opt.height + m.canopyH * f + tierH * opt.droop * (1 + rng.jitter(0.3 * a));

    const tip: Vec2 = { x: side * halfWidth, y: tipY };
    const notch: Vec2 = {
      x: side * halfWidth * (1 - opt.notchDepth * (1 + rng.jitter(0.2 * a))),
      y: tipY - tierH * opt.notchRise * (1 + rng.jitter(0.35 * a)),
    };

    // Descente vers la pointe : creusee vers l'interieur, ce qui affute la
    // fleche et les pointes au lieu de les arrondir.
    points.push(...bowedEdge(from, tip, opt.bow * (1 + rng.jitter(0.3)), side));
    branches.push({ from, tip, notch });

    if (i < n - 1) {
      // Dessous de branche : il s'affaisse au lieu de remonter droit.
      points.push(...bowedEdge(tip, notch, opt.bow * 0.8 * (1 + rng.jitter(0.4)), side, 3));
      from = notch;
    }
  }

  // Jupe : la derniere pointe redescend vers le sommet du tronc.
  const lastTip = branches[branches.length - 1]?.tip ?? apex;
  const skirtEnd: Vec2 = {
    x: side * m.trunkHalf,
    y: -m.trunkH,
  };
  points.push(...bowedEdge(lastTip, skirtEnd, opt.bow * 0.6, side, 3));
  points.push({ x: side * m.trunkHalf * 1.15, y: 0 });

  // La jupe se comporte comme un dernier dessous de branche pour l'ombrage,
  // mais avec un axe raccourci : sinon ses traits balaient toute la hauteur de
  // l'etage et forment un eventail.
  if (branches.length > 0) {
    const last = branches[branches.length - 1] as Branch;
    branches.push({
      from: lerpVec(last.tip, last.from, 0.45),
      tip: last.tip,
      notch: skirtEnd,
    });
  }

  return { points, branches };
}

interface Silhouette {
  outline: Vec2[];
  left: Branch[];
  right: Branch[];
}

function buildSilhouette(opt: ResolvedFir, rng: Rng): Silhouette {
  const right = buildFlank(1, opt, rng.fork("flanc-droit"));
  // Le flanc gauche a sa propre seed : aucun risque de retomber sur un miroir.
  const left =
    opt.asymmetry > 0
      ? buildFlank(-1, opt, rng.fork("flanc-gauche"))
      : (() => {
          const mirrored = buildFlank(1, opt, rng.fork("flanc-droit"));
          const flip = (p: Vec2): Vec2 => ({ x: -p.x, y: p.y });
          return {
            points: mirrored.points.map(flip),
            branches: mirrored.branches.map((b) => ({
              from: flip(b.from),
              tip: flip(b.tip),
              notch: flip(b.notch),
            })),
          };
        })();

  return {
    outline: [
      { x: 0, y: -opt.height },
      ...right.points,
      ...[...left.points].reverse(),
    ],
    right: right.branches,
    left: left.branches,
  };
}

// ---------------------------------------------------------------------------
// Ombre : des traits suspendus sous les branches
// ---------------------------------------------------------------------------

/**
 * Direction de l'ombre.
 *
 * Sur un arbre, la lumiere rasante ne cree pas une ombre "en bas" mais une
 * ombre "a droite" : on aplatit fortement la composante verticale.
 */
function shadowDirection(opt: ResolvedFir): Vec2 {
  const d = dirFromAngle(opt.lightAngleDeg + 180 + opt.lean);
  const flatten = opt.style === "tiers" ? 0.8 : 0.3;
  return normalize({ x: d.x, y: d.y * flatten });
}

/**
 * Traits d'ombre accroches sous un etage de branches.
 *
 * Ils partent du dessous de la branche et remontent vers l'interieur dans
 * l'axe de la branche : longs pres de la pointe, courts pres du tronc. C'est
 * ce qui fait lire le volume, la ou un remplissage a angle constant fait lire
 * une trame.
 */
function underBranchStrokes(
  branches: readonly Branch[],
  outline: readonly Vec2[],
  opt: ResolvedFir,
  rng: Rng,
  density = 1,
): Vec2[][] {
  if (opt.shade <= 0 || density <= 0) return [];
  const strokes: Vec2[][] = [];
  const margin = opt.penWidth * 1.4;

  for (const branch of branches) {
    const edge = sub(branch.notch, branch.tip);
    const edgeLen = len(edge);
    const axis = sub(branch.from, branch.tip);
    const axisLen = len(axis);
    if (edgeLen < opt.penWidth * 3 || axisLen === 0) continue;

    const baseDir = normalize(axis);
    const m = metricsOf(opt);
    const count = clamp(
      Math.round(
        lerp(3, 8, opt.shade) * density * (edgeLen / Math.max(4, m.maxHalf * 0.5)),
      ),
      density < 1 ? 0 : 1,
      12,
    );

    for (let k = 0; k < count; k++) {
      if (rng.next() > 0.94) continue; // la main saute un trait de temps en temps
      const t = (k + 0.5) / count + rng.jitter(0.06);
      const base = lerpVec(branch.tip, branch.notch, clamp(t, 0, 1));
      const dir = rotate(baseDir, rng.jitter(0.13));

      // On decolle du contour pour ne pas venir souder le trait dessus.
      const start = {
        x: base.x + dir.x * margin,
        y: base.y + dir.y * margin,
      };
      // Long pres de la pointe, court pres du tronc.
      const profile = lerp(1, 0.3, clamp(t, 0, 1)) * (1 + rng.jitter(0.28));
      let length = axisLen * 0.48 * profile * (density < 1 ? 0.7 : 1);

      // Garde-fou : le trait ne doit jamais sortir de la silhouette.
      for (let attempt = 0; attempt < 4; attempt++) {
        const end = { x: start.x + dir.x * length, y: start.y + dir.y * length };
        if (pointInPolygon(end, outline) && distanceToPolygon(end, outline) > margin) break;
        length *= 0.6;
      }
      if (length < opt.penWidth * 2) continue;

      strokes.push([
        start,
        { x: start.x + dir.x * length, y: start.y + dir.y * length },
      ]);
    }
  }
  return strokes;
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

  const halfWidth = m.maxHalf * Math.pow(1 - fBottom, opt.taper) * (1 + rng.jitter(0.08));
  const droop = tierH * opt.droop * 1.2 * (1 + rng.jitter(0.2));
  const tooth = tierH * 0.16 * (1 + rng.jitter(0.25));

  // Bord inferieur : petites dents, l'ensemble plongeant vers les pointes.
  const teeth = clamp(2 * Math.round(halfWidth / Math.max(1.6, m.maxHalf * 0.2)), 4, 16);
  const bottom: Vec2[] = [];
  const tips: Vec2[] = [];
  for (let j = 0; j <= teeth; j++) {
    const u = -1 + (2 * j) / teeth;
    const isTip = j % 2 === 0;
    const y = yBottom + droop * u * u - (isTip ? 0 : tooth * (1 + rng.jitter(0.3)));
    const point = { x: u * halfWidth * (1 + rng.jitter(0.03)), y };
    bottom.push(point);
    if (isTip) tips.push(point);
  }

  const apex: Vec2 = { x: rng.jitter(halfWidth * 0.06), y: yTop };
  const left = bottom[0] as Vec2;
  const right = bottom[bottom.length - 1] as Vec2;
  const outline = [
    apex,
    ...bowedEdge(apex, left, opt.bow * 0.8, 1, 3),
    ...bottom.slice(1, -1),
    ...bowedEdge(right, apex, opt.bow * 0.8, 1, 3).slice(0, -1),
  ];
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
    { x: -half * 1.1 * (1 + rng.jitter(0.1)), y: top * 0.45 },
    { x: -half * 0.85, y: top },
    { x: half * 0.85, y: top },
    { x: half * 1.1 * (1 + rng.jitter(0.1)), y: top * 0.45 },
    { x: flare, y: 0 },
  ];
}

// ---------------------------------------------------------------------------
// Textures generiques (style "tiers")
// ---------------------------------------------------------------------------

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
 * Hachures paralleles pour les etages empiles.
 *
 * La valeur ne vient QUE de l'ecartement ; au-dela d'un certain
 * assombrissement on ajoute une seconde famille croisee dans le coeur de
 * l'ombre plutot que de resserrer jusqu'a l'aplat.
 */
function hatchNodes(
  polygon: readonly Vec2[],
  opt: ResolvedFir,
  rng: Rng,
  ink: InkOptions,
  angleDeg: number,
): SvgNode[] {
  if (opt.shade <= 0) return [];

  const spacing = textureSpacing(opt, lerp(7, 3.2, opt.shade) * 0.85);
  const shadowDir = shadowDirection(opt);
  const box = boundsOf(polygon);
  const center: Vec2 = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // Profondeur mesuree sur la LARGEUR : l'ombre progresse lateralement.
  const reach = box.width * 0.5;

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

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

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
function buildInnerBranches(
  branches: readonly Branch[],
  opt: ResolvedFir,
  rng: Rng,
): Vec2[][] {
  const strokes: Vec2[][] = [];
  for (const branch of branches) {
    if (!rng.bool(0.5)) continue;
    const axis = sub(branch.from, branch.tip);
    const l = len(axis);
    if (l < opt.height * 0.08) continue;
    const dir = normalize(axis);
    const start = lerpVec(branch.tip, branch.from, rng.range(0.12, 0.3));
    const length = l * rng.range(0.3, 0.55);
    strokes.push([
      start,
      { x: start.x + dir.x * length, y: start.y + dir.y * length },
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
    sampleStep: clamp(opt.height * 0.03, 1.6, 5),
    frequency: 0.035,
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
    const silhouette = buildSilhouette(opt, shapeRng);
    const outline = tiltAll(silhouette.outline);
    outlinePoints.push(...outline);

    // Le trace tremble est calcule UNE fois : le blanc d'occlusion epouse
    // exactement le trait visible, au lieu d'etre un polygone parallele.
    const inked = jitterPolyline(outline, ink(3), true);
    children.push(
      path(polylineToPath(inked, true), { fill: PAPER, stroke: "none" }),
    );

    for (let pass = 0; pass < opt.outlinePasses; pass++) {
      const runs = inkRuns(
        outline,
        {
          ...ink(3),
          offset: -pass * opt.penWidth,
          gaps: opt.gaps,
          overshoot: opt.overshoot * opt.penWidth,
        },
        true,
      );
      children.push(path(runsToPath(runs)));
    }

    // L'ombre porte sur le flanc oppose a la lumiere ; le flanc eclaire n'en
    // recoit que quelques traits, juste assez pour que le dessin ne soit pas a
    // moitie vide.
    const dark = shadowDirection(opt).x >= 0 ? silhouette.right : silhouette.left;
    const bright = dark === silhouette.right ? silhouette.left : silhouette.right;
    const shading = [
      ...underBranchStrokes(dark, silhouette.outline, opt, textureRng),
      ...underBranchStrokes(bright, silhouette.outline, opt, textureRng, 0.3),
    ];
    if (opt.texture === "hatch" && shading.length > 0) {
      const d = shading
        .map((stroke, i) =>
          inkPolyline(tiltAll(stroke), {
            ...ink(500 + i * 31, 0.7),
            overshoot: opt.penWidth * 0.8,
          }),
        )
        .join(" ");
      children.push(path(d));
    } else if (opt.texture === "stipple") {
      children.push(...stippleNodes(outline, opt, textureRng, ink(7, 0.5)));
    }

    if (opt.detail >= 2) {
      const d = buildInnerBranches([...silhouette.left, ...silhouette.right], opt, detailRng)
        .map((b, i) => inkPolyline(tiltAll(b), ink(400 + i * 29, 0.6)))
        .join(" ");
      if (d) children.push(path(d));
    }
  } else {
    const trunk = tiltAll(buildTrunk(opt, shapeRng));
    outlinePoints.push(...trunk);
    children.push(path(inkCurve(trunk, ink(11), false), { fill: PAPER }));

    // Du bas vers le haut : chaque etage masque le sommet du precedent.
    for (let i = 0; i < stackedTierCount(opt); i++) {
      const tier = buildTier(i, opt, shapeRng);
      const outline = tiltAll(tier.outline);
      outlinePoints.push(...outline);

      const inked = jitterPolyline(outline, ink(i * 37 + 3), true);
      const parts: SvgNode[] = [
        path(polylineToPath(inked, true), { fill: PAPER, stroke: "none" }),
      ];
      for (let pass = 0; pass < opt.outlinePasses; pass++) {
        parts.push(
          path(
            runsToPath(
              inkRuns(
                outline,
                { ...ink(i * 37 + 3), offset: -pass * opt.penWidth, gaps: opt.gaps },
                true,
              ),
            ),
          ),
        );
      }
      parts.push(
        ...textureNodes(
          outline,
          opt,
          textureRng,
          ink(i * 53 + 7, 0.5),
          tier.slopeAngleDeg + opt.lean,
        ),
      );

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
    padding: opt.penWidth * opt.outlinePasses + opt.jitter * 2 + opt.overshoot,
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
  esquisse: { jitter: 1, gaps: 0.14, overshoot: 4, shade: 0.4, ground: false },
  net: { jitter: 0, gaps: 0, overshoot: 0, shade: 0.5, bow: 0.04, asymmetry: 0.2 },
  detaille: { detail: 2, shade: 0.7, height: 140 },
  // Contour appuye : deux passes collees, jamais un trait plus epais.
  "contour-appuye": { outlinePasses: 2 },
  "ombre-dense": { shade: 0.95 },
  pointille: { texture: "stipple" },
  nu: { texture: "none", ground: false },
  symetrique: { asymmetry: 0, bow: 0, jitter: 0, gaps: 0, overshoot: 0 },
  etages: { style: "tiers", height: 140, shade: 0.55 },
  "etages-pointilles": { style: "tiers", texture: "stipple", height: 140 },
};
