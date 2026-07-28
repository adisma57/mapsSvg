/**
 * Le "trait a l'encre" : conversion de geometrie exacte en chemins SVG
 * legerement trembles, comme tires a la plume.
 *
 * Principe : on reechantillonne chaque contour tous les few pixels, puis on
 * decale chaque echantillon le long de la normale locale en suivant un bruit
 * coherent indexe sur la longueur d'arc. Un jitter de 0 redonne exactement la
 * geometrie d'origine.
 */

import { createFractalNoise1D, type Noise1D } from "./noise.ts";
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
}

interface ResolvedInk {
  jitter: number;
  sampleStep: number;
  frequency: number;
  noise: Noise1D;
  phase: number;
  offset: number;
}

function resolve(options: InkOptions = {}): ResolvedInk {
  return {
    jitter: options.jitter ?? 0.5,
    sampleStep: options.sampleStep ?? 3,
    frequency: options.frequency ?? 0.09,
    noise: options.noise ?? createFractalNoise1D(options.seed ?? "ink"),
    phase: options.phase ?? 0,
    offset: options.offset ?? 0,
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
