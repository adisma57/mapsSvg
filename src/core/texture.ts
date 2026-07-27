/**
 * Textures de remplissage : pointilles.
 *
 * Sur la reference, le feuillage n'est pas hachure mais mouchete de petits
 * points et de tirets courts, plus denses du cote a l'ombre. Ce module tire
 * ces marques a l'interieur d'un polygone, en gardant une marge par rapport
 * au contour pour ne jamais toucher le trait.
 */

import {
  boundsOf,
  distanceToPolygon,
  pointInPolygon,
  toRad,
  type Vec2,
} from "./geom.ts";
import type { Segment } from "./hatch.ts";
import type { Rng } from "./rng.ts";

export interface StippleOptions {
  rng: Rng;
  /** Distance moyenne visee entre deux marques. */
  spacing: number;
  /** Marge minimale au contour. */
  edgeMargin?: number;
  /** Direction de l'ombre : les marques s'y concentrent. */
  shadowDir?: Vec2;
  /** Force du biais d'ombre, 0 (uniforme) a 1 (uniquement a l'ombre). */
  bias?: number;
  /** Proportion de tirets par rapport aux points, 0 a 1. */
  dashRatio?: number;
  /** Longueur des tirets. */
  dashLength?: number;
  /** Orientation des tirets, en degres. */
  dashAngleDeg?: number;
  /** Garde-fou sur le nombre de marques. */
  maxMarks?: number;
}

export interface StippleMarks {
  dots: Vec2[];
  dashes: Segment[];
}

export function stipplePolygon(
  polygon: readonly Vec2[],
  options: StippleOptions,
): StippleMarks {
  const {
    rng,
    spacing,
    edgeMargin = spacing * 0.35,
    shadowDir,
    bias = 0.5,
    dashRatio = 0.45,
    dashLength = spacing * 0.7,
    dashAngleDeg = 35,
    maxMarks = 400,
  } = options;

  const dots: Vec2[] = [];
  const dashes: Segment[] = [];
  if (polygon.length < 3 || spacing <= 0) return { dots, dashes };

  const box = boundsOf(polygon);
  const target = Math.min(
    maxMarks,
    Math.round((box.width * box.height) / (spacing * spacing)),
  );
  if (target <= 0) return { dots, dashes };

  const centroid: Vec2 = {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  };
  const reach = Math.max(box.width, box.height) / 2;

  const a = toRad(dashAngleDeg);
  const dashVec: Vec2 = {
    x: (Math.cos(a) * dashLength) / 2,
    y: (Math.sin(a) * dashLength) / 2,
  };

  const attempts = target * 12;
  for (let i = 0; i < attempts && dots.length + dashes.length < target; i++) {
    const p: Vec2 = {
      x: box.x + rng.next() * box.width,
      y: box.y + rng.next() * box.height,
    };
    if (!pointInPolygon(p, polygon)) continue;
    if (distanceToPolygon(p, polygon) < edgeMargin) continue;

    if (shadowDir && bias > 0) {
      const along =
        ((p.x - centroid.x) * shadowDir.x + (p.y - centroid.y) * shadowDir.y) / reach;
      const weight = 0.5 + 0.5 * Math.max(-1, Math.min(1, along));
      if (rng.next() > 1 - bias + bias * weight) continue;
    }

    if (rng.next() < dashRatio) {
      const wobble = 1 + rng.jitter(0.35);
      dashes.push([
        { x: p.x - dashVec.x * wobble, y: p.y - dashVec.y * wobble },
        { x: p.x + dashVec.x * wobble, y: p.y + dashVec.y * wobble },
      ]);
    } else {
      dots.push(p);
    }
  }

  return { dots, dashes };
}

/**
 * Points rendus comme des sous-chemins de longueur nulle : avec
 * stroke-linecap="round", le moteur SVG dessine un disque du diametre de
 * l'epaisseur de trait. Bien plus leger qu'autant d'elements <circle>.
 */
export function dotsToPathData(points: readonly Vec2[], precision = 2): string {
  return points
    .map((p) => `M ${p.x.toFixed(precision)} ${p.y.toFixed(precision)} l 0.01 0`)
    .join(" ");
}
