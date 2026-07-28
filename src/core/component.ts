/**
 * Contrat commun a toutes les entites (sapin, maison, rocher, pont...).
 *
 * Un composant est dessine en coordonnees LOCALES, origine (0, 0) au point de
 * contact avec le sol, l'axe y allant vers le haut de l'ecran en negatif.
 * Il ne connait ni sa position sur la carte, ni son ordre de dessin : c'est le
 * compositeur de scene qui le place et le trie.
 */

import {
  boundsOf,
  depthKey,
  isoFootprint,
  padRect,
  projectIso,
  type Rect,
  type Vec2,
  type Vec3,
} from "./geom.ts";
import { el, group, num, svgDocument, withoutFills, type SvgNode } from "./svg.ts";
import { PAPER, PEN_WIDTH, penAttrs } from "./pen.ts";

export interface Component {
  /** Identifiant du type d'entite, ex: "fir". */
  kind: string;
  /** Seed ayant produit cette instance (reproductibilite). */
  seed: string;
  /** Groupe SVG en coordonnees locales. */
  node: SvgNode;
  /** Boite englobante locale, marges de trait comprises. */
  bbox: Rect;
  /** Empreinte au sol projetee (polygone local), pour l'implantation. */
  footprint: Vec2[];
  /** Rayon au sol en unites monde, pour l'espacement et les collisions. */
  groundRadius: number;
  /** Hauteur apparente en pixels. */
  height: number;
  /** Largeur de plume avec laquelle le composant a ete trace. */
  penWidth: number;
  /** Parametres resolus, utiles au debug et aux variantes. */
  meta: Record<string, unknown>;
}

export interface ComponentInit {
  kind: string;
  seed: string;
  children: SvgNode[];
  /** Points servant a calculer la bbox (contours exterieurs). */
  outline: readonly Vec2[];
  groundRadius: number;
  height: number;
  /** Largeur de plume ; posee une seule fois sur le groupe racine. */
  penWidth?: number;
  padding?: number;
  /** Attributs supplementaires du groupe racine (jamais `stroke-width`). */
  attrs?: Record<string, string | number>;
  meta?: Record<string, unknown>;
}

export function makeComponent(init: ComponentInit): Component {
  const {
    kind,
    seed,
    children,
    outline,
    groundRadius,
    height,
    penWidth = PEN_WIDTH,
    padding = 2,
    attrs = {},
    meta = {},
  } = init;

  // `stroke-width` est pose ICI et nulle part ailleurs : c'est ce qui garantit
  // qu'un composant n'a qu'une seule epaisseur de trait, celle de la plume.
  return {
    kind,
    seed,
    node: group(
      { class: kind, "data-seed": seed, ...attrs, ...penAttrs(penWidth) },
      children,
    ),
    bbox: padRect(boundsOf(outline), padding),
    footprint: isoFootprint(groundRadius),
    groundRadius,
    height,
    penWidth,
    meta,
  };
}

export interface Placed {
  component: Component;
  position: Vec3;
  /** Facteur d'echelle applique a l'instance (perspective, variete). */
  scale?: number;
}

/** Place un composant sur la carte : projection isometrique + translation. */
export function placeComponent(placed: Placed): SvgNode {
  const { component, position, scale = 1 } = placed;
  const screen = projectIso(position);
  const transform =
    scale === 1
      ? `translate(${num(screen.x)} ${num(screen.y)})`
      : `translate(${num(screen.x)} ${num(screen.y)}) scale(${num(scale, 3)})`;
  return group({ transform }, [component.node]);
}

/**
 * Assemble une scene : tri en profondeur (les objets les plus proches de la
 * camera sont dessines en dernier et masquent ceux de derriere, grace au
 * remplissage blanc opaque des entites).
 */
export function composeScene(items: readonly Placed[]): SvgNode[] {
  return [...items]
    .sort((a, b) => depthKey(a.position) - depthKey(b.position))
    .map(placeComponent);
}

export interface PreviewOptions {
  padding?: number;
  width?: number;
  background?: string | null;
  /** Affiche l'origine au sol et l'empreinte : aide au calage des entites. */
  debug?: boolean;
  /**
   * Export destine au traceur : aucun remplissage, aucun fond, seuls les
   * traits que la plume doit parcourir.
   */
  plot?: boolean;
}

/** Enveloppe un composant seul dans un document SVG cadre sur sa bbox. */
export function componentToDocument(
  component: Component,
  options: PreviewOptions = {},
): SvgNode {
  const { padding = 8, width, debug = false, plot = false } = options;
  const background = plot ? null : (options.background ?? PAPER);
  const viewBox = padRect(component.bbox, padding);
  const children: SvgNode[] = [plot ? withoutFills(component.node) : component.node];

  if (debug) {
    children.push(
      group({ fill: "none", stroke: "#d0362f", "stroke-width": 0.4, opacity: 0.9 }, [
        el("polygon", {
          points: component.footprint.map((p) => `${num(p.x)},${num(p.y)}`).join(" "),
          "stroke-dasharray": "2 2",
        }),
        el("path", { d: "M -4 0 L 4 0 M 0 -3 L 0 3" }),
        el("rect", {
          x: num(component.bbox.x),
          y: num(component.bbox.y),
          width: num(component.bbox.width),
          height: num(component.bbox.height),
          "stroke-dasharray": "3 3",
          opacity: 0.45,
        }),
      ]),
    );
  }

  return svgDocument(children, {
    viewBox,
    width: width ?? viewBox.width,
    background,
    title: `${component.kind} — seed ${component.seed}`,
  });
}
