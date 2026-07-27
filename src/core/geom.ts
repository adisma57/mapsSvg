/**
 * Geometrie de base et projection isometrique.
 *
 * Convention de l'ecran : x vers la droite, y vers le BAS (comme SVG).
 * Convention du monde : x et y au sol, z vers le HAUT.
 * Dans un composant, l'origine locale (0, 0) est le point de contact au sol.
 */

export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const vec2 = (x: number, y: number): Vec2 => ({ x, y });

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);

export function normalize(a: Vec2): Vec2 {
  const l = len(a);
  return l === 0 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
}

/** Normale a gauche du vecteur (rotation de -90 deg en repere ecran). */
export const normal = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x });

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const lerpVec = (a: Vec2, b: Vec2, t: number): Vec2 => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
});

export const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

export function rotate(p: Vec2, angleRad: number, origin: Vec2 = { x: 0, y: 0 }): Vec2 {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  return { x: origin.x + dx * c - dy * s, y: origin.y + dx * s + dy * c };
}

export const toRad = (deg: number): number => (deg * Math.PI) / 180;

/**
 * Projection isometrique vraie (axes du sol a 30 deg de l'horizontale).
 * Une hauteur z se lit directement en pixels vers le haut de l'ecran, ce qui
 * permet de dessiner les entites de face (elevation) et de ne se servir de la
 * projection que pour les POSER sur le terrain.
 */
export const ISO_ANGLE_DEG = 30;

export function projectIso(p: Vec3, angleDeg: number = ISO_ANGLE_DEG): Vec2 {
  const a = toRad(angleDeg);
  return {
    x: (p.x - p.y) * Math.cos(a),
    y: (p.x + p.y) * Math.sin(a) - p.z,
  };
}

/** Cle de tri en profondeur : plus la valeur est grande, plus l'objet est devant. */
export function depthKey(p: Vec3): number {
  return p.x + p.y;
}

export function boundsOf(points: readonly Vec2[]): Rect {
  if (points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function unionRect(a: Rect, b: Rect): Rect {
  const minX = Math.min(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxX = Math.max(a.x + a.width, b.x + b.width);
  const maxY = Math.max(a.y + a.height, b.y + b.height);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function padRect(r: Rect, pad: number): Rect {
  return {
    x: r.x - pad,
    y: r.y - pad,
    width: r.width + pad * 2,
    height: r.height + pad * 2,
  };
}

/** Test d'appartenance a un polygone (lancer de rayon, regle pair-impair). */
export function pointInPolygon(p: Vec2, polygon: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i] as Vec2;
    const b = polygon[j] as Vec2;
    if (a.y > p.y !== b.y > p.y) {
      const x = a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x);
      if (p.x < x) inside = !inside;
    }
  }
  return inside;
}

/** Distance d'un point a un segment. */
export function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1);
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** Distance d'un point au contour d'un polygone (signe ignore). */
export function distanceToPolygon(p: Vec2, polygon: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const d = distanceToSegment(p, polygon[j] as Vec2, polygon[i] as Vec2);
    if (d < best) best = d;
  }
  return best;
}

/** Ellipse au sol (empreinte isometrique) echantillonnee en polygone. */
export function isoFootprint(radius: number, steps = 24, angleDeg = ISO_ANGLE_DEG): Vec2[] {
  const points: Vec2[] = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    points.push(
      projectIso(
        { x: Math.cos(t) * radius, y: Math.sin(t) * radius, z: 0 },
        angleDeg,
      ),
    );
  }
  return points;
}
