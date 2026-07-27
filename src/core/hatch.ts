/**
 * Hachures.
 *
 * Le style de reference n'utilise aucun aplat : tout le modele (volume,
 * ombre, matiere) vient de familles de traits paralleles plus ou moins
 * denses. Ce module remplit un polygone de segments paralleles, puis permet
 * de n'en garder qu'une partie (cote a l'ombre) via un demi-plan.
 */

import { rotate, toRad, type Vec2 } from "./geom.ts";
import type { Rng } from "./rng.ts";

export type Segment = readonly [Vec2, Vec2];

export interface HatchOptions {
  /** Direction des traits, en degres (0 = horizontal, 90 = vertical). */
  angleDeg: number;
  /** Distance entre deux traits. */
  spacing: number;
  /** Retrait par rapport au bord du polygone, aux deux extremites. */
  inset?: number;
  /** Raccourcissement aleatoire supplementaire, en fraction de la longueur. */
  lengthJitter?: number;
  /** Probabilite d'omettre un trait (donne une trame vivante). */
  skip?: number;
  /** Decalage aleatoire de la position de chaque trait, en fraction du pas. */
  offsetJitter?: number;
  /** Longueur minimale conservee. */
  minLength?: number;
  rng?: Rng;
}

/**
 * Remplit un polygone de segments paralleles (algorithme scanline).
 * Le polygone est suppose simple ; la regle pair-impair gere les concavites.
 */
export function hatchPolygon(polygon: readonly Vec2[], options: HatchOptions): Segment[] {
  const {
    angleDeg,
    spacing,
    inset = 0,
    lengthJitter = 0,
    skip = 0,
    offsetJitter = 0,
    minLength = 0.6,
    rng,
  } = options;

  if (polygon.length < 3 || spacing <= 0) return [];

  // On travaille dans un repere ou les hachures sont horizontales.
  const a = toRad(-angleDeg);
  const local = polygon.map((p) => rotate(p, a));

  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of local) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const back = toRad(angleDeg);
  const out: Segment[] = [];

  for (let y = minY + spacing * 0.5; y < maxY; y += spacing) {
    if (rng && skip > 0 && rng.next() < skip) continue;
    const scanY = y + (rng && offsetJitter ? rng.jitter(spacing * offsetJitter) : 0);

    const xs: number[] = [];
    for (let i = 0; i < local.length; i++) {
      const p1 = local[i] as Vec2;
      const p2 = local[(i + 1) % local.length] as Vec2;
      if (p1.y === p2.y) continue;
      const lo = Math.min(p1.y, p2.y);
      const hi = Math.max(p1.y, p2.y);
      // Intervalle semi-ouvert : evite de compter deux fois un sommet.
      if (scanY < lo || scanY >= hi) continue;
      const t = (scanY - p1.y) / (p2.y - p1.y);
      xs.push(p1.x + (p2.x - p1.x) * t);
    }
    if (xs.length < 2) continue;
    xs.sort((u, v) => u - v);

    for (let i = 0; i + 1 < xs.length; i += 2) {
      let x1 = (xs[i] as number) + inset;
      let x2 = (xs[i + 1] as number) - inset;
      if (rng && lengthJitter > 0) {
        const span = x2 - x1;
        x1 += rng.next() * span * lengthJitter * 0.5;
        x2 -= rng.next() * span * lengthJitter * 0.5;
      }
      if (x2 - x1 < minLength) continue;
      out.push([
        rotate({ x: x1, y: scanY }, back),
        rotate({ x: x2, y: scanY }, back),
      ]);
    }
  }

  return out;
}

/**
 * Ne conserve que la portion des segments situee du cote `direction` du
 * plan passant par `origin`. Sert a limiter les hachures a la face a l'ombre
 * sans avoir a calculer une intersection de polygones.
 */
export function clipSegmentsToHalfPlane(
  segments: readonly Segment[],
  origin: Vec2,
  direction: Vec2,
  feather = 0,
  rng?: Rng,
): Segment[] {
  const out: Segment[] = [];
  const side = (p: Vec2): number =>
    (p.x - origin.x) * direction.x + (p.y - origin.y) * direction.y;

  for (const [a, b] of segments) {
    const shift = feather && rng ? rng.jitter(feather) : 0;
    const da = side(a) + shift;
    const db = side(b) + shift;
    if (da >= 0 && db >= 0) {
      out.push([a, b]);
    } else if (da < 0 && db < 0) {
      continue;
    } else {
      const t = da / (da - db);
      const cut = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      out.push(da >= 0 ? [a, cut] : [cut, b]);
    }
  }
  return out;
}

/** Vecteur unitaire d'un angle en degres (repere ecran, y vers le bas). */
export function dirFromAngle(angleDeg: number): Vec2 {
  const a = toRad(angleDeg);
  return { x: Math.cos(a), y: Math.sin(a) };
}
