/**
 * Le "trait a l'encre" : conversion de geometrie exacte en chemins SVG
 * legerement trembles, comme tires a la plume.
 *
 * Principe : on reechantillonne chaque contour tous les few pixels, puis on
 * decale chaque echantillon le long de la normale locale en suivant un bruit
 * coherent indexe sur la longueur d'arc. Un jitter de 0 redonne exactement la
 * geometrie d'origine.
 */

import { createFractalNoise1D, createNoise1D, type Noise1D } from "./noise.ts";
import { len, lerpVec, normalize, type Vec2 } from "./geom.ts";
import { PEN_WIDTH } from "./pen.ts";
import { num } from "./svg.ts";

export interface InkOptions {
  /** Amplitude du tremble en unites de dessin (0 = trait parfaitement net). */
  jitter?: number;
  /** Distance cible entre deux echantillons du contour. */
  sampleStep?: number;
  /** Echelle du bruit : petit = ondulations longues, grand = trait nerveux. */
  frequency?: number;
  /** Bruit a utiliser ; par defaut un bruit fractal derive de `seed`. */
  noise?: Noise1D;
  /** Seed du bruit si aucun bruit n'est fourni. */
  seed?: number | string;
  /** Decalage de phase, pour que deux contours ne tremblent pas a l'identique. */
  phase?: number;
  /**
   * Deport constant le long de la normale gauche, en unites de dessin.
   * Sert a poser une seconde passe collee a la premiere (voir `strokePasses`).
   */
  offset?: number;
  /**
   * Proportion du trace ou la plume se leve, 0 a 1. Un trait a la main n'est
   * jamais continu : ces respirations sont ce qui le distingue le plus
   * nettement d'un trace machine.
   */
  gaps?: number;
  /**
   * Depassement aux extremites, en unites de dessin. Sur un contour ferme, le
   * trait revient croiser son point de depart au lieu de se refermer pile.
   */
  overshoot?: number;
}

interface ResolvedInk {
  jitter: number;
  sampleStep: number;
  frequency: number;
  noise: Noise1D;
  phase: number;
  offset: number;
  gaps: number;
  gapNoise: Noise1D;
  overshoot: number;
}

function resolve(options: InkOptions = {}): ResolvedInk {
  const seed = options.seed ?? "ink";
  return {
    jitter: options.jitter ?? 0.5,
    sampleStep: options.sampleStep ?? 3,
    // Basse frequence : la ligne DERIVE lentement au lieu de vibrer. C'est la
    // derive, pas le grain fin, qui donne le geste.
    frequency: options.frequency ?? 0.035,
    noise: options.noise ?? createFractalNoise1D(seed, 3, 0.5),
    phase: options.phase ?? 0,
    offset: options.offset ?? 0,
    gaps: options.gaps ?? 0,
    gapNoise: createNoise1D(`${seed}::gaps`),
    overshoot: options.overshoot ?? 0,
  };
}

/**
 * Reechantillonne une polyligne et applique le tremble.
 * Les sommets d'origine restent des sommets : les angles vifs (pointes de
 * branches, faites) ne sont pas arrondis.
 */
export function jitterPolyline(
  points: readonly Vec2[],
  options: InkOptions = {},
  closed = false,
): Vec2[] {
  const opt = resolve(options);
  const src = closed && points.length > 1 ? [...points, points[0] as Vec2] : [...points];
  if (src.length < 2) return src;

  const out: Vec2[] = [];
  let arc = 0;

  const offsetAt = (p: Vec2, dir: Vec2, distance: number): Vec2 => {
    if (opt.jitter === 0 && opt.offset === 0) return p;
    const n = opt.jitter === 0 ? 0 : opt.noise((distance + opt.phase) * opt.frequency);
    const d = n * opt.jitter + opt.offset;
    // normale gauche du vecteur direction
    return { x: p.x - dir.y * d, y: p.y + dir.x * d };
  };

  for (let i = 0; i < src.length - 1; i++) {
    const a = src[i] as Vec2;
    const b = src[i + 1] as Vec2;
    const segLen = len({ x: b.x - a.x, y: b.y - a.y });
    if (segLen === 0) continue;
    const dir = normalize({ x: b.x - a.x, y: b.y - a.y });
    const steps = Math.max(1, Math.round(segLen / opt.sampleStep));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push(offsetAt(lerpVec(a, b, t), dir, arc + segLen * t));
    }
    arc += segLen;
    if (i === src.length - 2 && !closed) {
      out.push(offsetAt(b, dir, arc));
    }
  }
  return out;
}

/**
 * Trace tremble, fragmente par les levees de plume.
 *
 * Retourne une liste de traits : un trait continu si `gaps` vaut 0, plusieurs
 * morceaux sinon. Les trous sont tires dans un bruit coherent, donc ils ont
 * une longueur naturelle au lieu d'etre des pixels manquants isoles.
 */
export function inkRuns(
  points: readonly Vec2[],
  options: InkOptions = {},
  closed = false,
): Vec2[][] {
  const opt = resolve(options);
  const samples = jitterPolyline(points, options, closed);
  if (samples.length < 2) return samples.length ? [samples] : [];

  let runs: Vec2[][] = [];
  if (opt.gaps <= 0) {
    runs = [samples];
  } else {
    // Le seuil convertit la proportion demandee en niveau de bruit.
    const threshold = -1 + 2 * Math.min(0.6, opt.gaps);
    let current: Vec2[] = [];
    let arc = 0;
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i] as Vec2;
      if (i > 0) {
        const prev = samples[i - 1] as Vec2;
        arc += len({ x: p.x - prev.x, y: p.y - prev.y });
      }
      const down = opt.gapNoise((arc + opt.phase) * 0.055) > threshold;
      if (down) {
        current.push(p);
      } else if (current.length > 1) {
        runs.push(current);
        current = [];
      } else {
        current = [];
      }
    }
    if (current.length > 1) runs.push(current);
    if (runs.length === 0) runs = [samples];
  }

  // Contour ferme d'un seul tenant : au lieu de se refermer pile, le trait
  // repasse un peu au-dela de son point de depart.
  if (closed && runs.length === 1 && opt.overshoot > 0) {
    const run = runs[0] as Vec2[];
    const extra: Vec2[] = [];
    let travelled = 0;
    for (let i = 0; i < run.length - 1 && travelled < opt.overshoot; i++) {
      const a = run[i] as Vec2;
      const b = run[i + 1] as Vec2;
      extra.push(a);
      travelled += len({ x: b.x - a.x, y: b.y - a.y });
    }
    runs = [[...run, ...extra]];
  } else if (!closed && opt.overshoot > 0) {
    // Trait ouvert : la plume depasse legerement, comme un geste lance.
    for (const run of runs) {
      if (run.length < 2) continue;
      const last = run[run.length - 1] as Vec2;
      const before = run[run.length - 2] as Vec2;
      const dir = normalize({ x: last.x - before.x, y: last.y - before.y });
      const k = opt.overshoot * (0.4 + 0.6 * Math.abs(opt.noise(opt.phase * 0.7)));
      run.push({ x: last.x + dir.x * k, y: last.y + dir.y * k });
    }
  }

  return runs;
}

/** Assemble plusieurs traits en un seul attribut `d`. */
export function runsToPath(runs: readonly Vec2[][], closeSingle = false): string {
  return runs
    .map((run, i) => polylineToPath(run, closeSingle && runs.length === 1 && i === 0))
    .filter(Boolean)
    .join(" ");
}

/** Chemin en segments droits (contours anguleux). */
export function polylineToPath(points: readonly Vec2[], closed = false): string {
  if (points.length === 0) return "";
  const head = points[0] as Vec2;
  let d = `M ${num(head.x)} ${num(head.y)}`;
  for (let i = 1; i < points.length; i++) {
    const p = points[i] as Vec2;
    d += ` L ${num(p.x)} ${num(p.y)}`;
  }
  return closed ? `${d} Z` : d;
}

/** Chemin lisse passant par tous les points (Catmull-Rom converti en cubiques). */
export function smoothToPath(points: readonly Vec2[], closed = false, tension = 1): string {
  const n = points.length;
  if (n < 2) return polylineToPath(points, closed);
  const at = (i: number): Vec2 => {
    if (closed) return points[((i % n) + n) % n] as Vec2;
    return points[Math.max(0, Math.min(n - 1, i))] as Vec2;
  };

  const head = at(0);
  let d = `M ${num(head.x)} ${num(head.y)}`;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const k = tension / 6;
    const c1 = { x: p1.x + (p2.x - p0.x) * k, y: p1.y + (p2.y - p0.y) * k };
    const c2 = { x: p2.x - (p3.x - p1.x) * k, y: p2.y - (p3.y - p1.y) * k };
    d += ` C ${num(c1.x)} ${num(c1.y)}, ${num(c2.x)} ${num(c2.y)}, ${num(p2.x)} ${num(p2.y)}`;
  }
  return closed ? `${d} Z` : d;
}

/** Contour anguleux tremble : polygones a pointes (etages de sapin, rochers). */
export function inkPolygon(points: readonly Vec2[], options?: InkOptions): string {
  return polylineToPath(jitterPolyline(points, options, true), true);
}

/** Polyligne ouverte tremblee, angles conserves. */
export function inkPolyline(points: readonly Vec2[], options?: InkOptions): string {
  return polylineToPath(jitterPolyline(points, options, false), false);
}

/** Courbe lisse tremblee : troncs, feuillus, reliefs. */
export function inkCurve(
  points: readonly Vec2[],
  options?: InkOptions,
  closed = false,
): string {
  return smoothToPath(jitterPolyline(points, options, closed), closed);
}

/** Segment simple tremble. */
export function inkSegment(a: Vec2, b: Vec2, options?: InkOptions): string {
  return inkPolyline([a, b], options);
}

/**
 * Appuie un trait SANS l'epaissir : la plume repasse a cote.
 *
 * L'epaisseur de trait etant unique et imposee par la plume, la seule facon
 * d'obtenir un trait plus gras est de le tracer plusieurs fois, chaque passe
 * decalee d'une largeur de plume vers l'interieur. Les passes se touchent
 * exactement, sans recouvrement ni interstice.
 *
 * `side` vaut +1 ou -1 selon le cote ou empiler les passes ; pour un contour
 * ferme parcouru dans le sens horaire, -1 empile vers l'interieur.
 */
export function strokePasses(
  points: readonly Vec2[],
  passes: number,
  options: InkOptions = {},
  { closed = false, smooth = false, penWidth = PEN_WIDTH, side = -1 } = {},
): string {
  const count = Math.max(1, Math.round(passes));
  const parts: string[] = [];

  for (let i = 0; i < count; i++) {
    // Chaque passe reprend le meme tremble (meme phase) et n'est deportee que
    // d'une largeur de plume : les passes restent parfaitement collees.
    const pass: InkOptions = {
      ...options,
      offset: (options.offset ?? 0) + side * i * penWidth,
    };
    if (smooth) parts.push(inkCurve(points, pass, closed));
    else if (closed) parts.push(inkPolygon(points, pass));
    else parts.push(inkPolyline(points, pass));
  }
  return parts.join(" ");
}
