/**
 * Bruit de valeur 1D, coherent et deterministe.
 *
 * Sert au trait "dessine a la main" : on deplace les points d'un contour le
 * long de sa normale en suivant ce bruit. Comme il est continu, la ligne
 * ondule doucement au lieu de vibrer point par point.
 */

import { hashSeed } from "./rng.ts";

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Valeur pseudo-aleatoire dans [-1, 1] pour un entier donne. */
function hashedValue(seed: number, i: number): number {
  let h = (seed ^ Math.imul(i | 0, 0x27d4eb2d)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), h | 1);
  h ^= h + Math.imul(h ^ (h >>> 7), h | 61);
  return (((h ^ (h >>> 14)) >>> 0) / 4294967296) * 2 - 1;
}

export interface Noise1D {
  /** Bruit lisse dans [-1, 1] a l'abscisse x. */
  (x: number): number;
}

/** Bruit de valeur simple : interpolation lisse entre valeurs entieres. */
export function createNoise1D(seed: number | string): Noise1D {
  const s = hashSeed(seed);
  return (x: number): number => {
    const i = Math.floor(x);
    const t = smoothstep(x - i);
    const a = hashedValue(s, i);
    const b = hashedValue(s, i + 1);
    return a + (b - a) * t;
  };
}

/**
 * Bruit fractal : plusieurs octaves superposees.
 * Donne un trait a la fois legerement ondule (basse frequence) et
 * imperceptiblement irregulier (haute frequence), comme une vraie plume.
 */
export function createFractalNoise1D(
  seed: number | string,
  octaves = 2,
  persistence = 0.45,
): Noise1D {
  const layers = Array.from({ length: octaves }, (_, i) =>
    createNoise1D(`${seed}::octave${i}`),
  );
  let norm = 0;
  for (let i = 0; i < octaves; i++) norm += persistence ** i;

  return (x: number): number => {
    let sum = 0;
    for (let i = 0; i < octaves; i++) {
      sum += (layers[i] as Noise1D)(x * 2 ** i) * persistence ** i;
    }
    return sum / norm;
  };
}
