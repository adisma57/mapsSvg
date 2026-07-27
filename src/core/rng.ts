/**
 * Generateur pseudo-aleatoire deterministe.
 *
 * Toute la generation du projet passe par ici : une meme seed doit toujours
 * produire exactement le meme SVG, sinon on ne peut ni reproduire un rendu
 * qui nous plait, ni diffuser une carte.
 */

export interface Rng {
  /** Flottant dans [0, 1). */
  next(): number;
  /** Flottant dans [min, max). */
  range(min: number, max: number): number;
  /** Entier dans [min, max] inclus. */
  int(min: number, max: number): number;
  /** true avec la probabilite p (0..1). */
  bool(p?: number): boolean;
  /** Element au hasard, uniformement. */
  pick<T>(items: readonly T[]): T;
  /** Bruit centre : valeur dans [-amount, amount]. */
  jitter(amount: number): number;
  /**
   * Sous-generateur independant, derive de la seed courante.
   * Permet d'isoler une partie du dessin (ex: les hachures) pour que la
   * modification d'un parametre ne decale pas tout le reste du tirage.
   */
  fork(salt: string): Rng;
}

/** Hash de chaine 32 bits (FNV-1a), pour accepter des seeds lisibles. */
export function hashSeed(seed: number | string): number {
  if (typeof seed === "number") return seed >>> 0;
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 : rapide, bonne distribution, etat sur 32 bits. */
export function createRng(seed: number | string): Rng {
  let state = hashSeed(seed);
  const seedLabel = String(seed);

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const rng: Rng = {
    next,
    range: (min, max) => min + next() * (max - min),
    int: (min, max) => Math.floor(min + next() * (max - min + 1)),
    bool: (p = 0.5) => next() < p,
    pick: <T>(items: readonly T[]): T => {
      if (items.length === 0) throw new Error("pick() sur une liste vide");
      return items[Math.floor(next() * items.length)] as T;
    },
    jitter: (amount) => (next() * 2 - 1) * amount,
    fork: (salt) => createRng(`${seedLabel}::${salt}`),
  };

  return rng;
}
