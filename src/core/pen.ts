/**
 * La plume.
 *
 * Contrainte fondatrice du projet : le dessin est destine a un traceur
 * (plotter). Il n'existe donc qu'UNE SEULE epaisseur de trait dans tout le
 * document, celle de la plume physique. Deux consequences :
 *
 *  - aucun element ne porte son propre `stroke-width` : l'attribut est pose
 *    une seule fois sur le groupe racine du composant et herite partout ;
 *  - pour appuyer un trait, on ne l'epaissit pas, on le repasse : deux passes
 *    decalees d'une largeur de plume (voir `strokePasses` dans ink.ts).
 *
 * Les valeurs claires/foncees se rendent donc uniquement par l'ECARTEMENT des
 * traits, jamais par leur epaisseur ni par un aplat de gris.
 */

/** Largeur de plume par defaut, en unites de dessin (1 unite = 1 px de sortie). */
export const PEN_WIDTH = 1;

/** Encre unique du projet. */
export const INK = "#1c1c1c";

/** Blanc du papier : sert aux occlusions a l'ecran (voir `plot` a l'export). */
export const PAPER = "#ffffff";

/**
 * Ecartement minimal entre deux traits paralleles, en largeurs de plume.
 * En deca, les traits se touchent et forment un aplat : le rendu devient
 * une tache noire au lieu d'un gris.
 */
export const MIN_SPACING_RATIO = 2.2;

/** Borne un ecartement pour qu'il reste lisible avec la plume donnee. */
export function safeSpacing(spacing: number, penWidth: number): number {
  return Math.max(spacing, penWidth * MIN_SPACING_RATIO);
}

/**
 * Attributs de trait a poser UNE FOIS sur le groupe racine d'un composant.
 * Tout ce qui est dessine en dessous en herite.
 */
export function penAttrs(penWidth: number = PEN_WIDTH): Record<string, string | number> {
  return {
    fill: "none",
    stroke: INK,
    "stroke-width": penWidth,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  };
}
