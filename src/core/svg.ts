/**
 * Mini modele de document SVG.
 *
 * On construit un arbre de noeuds plutot que de concatener des chaines :
 * cela permet de composer, transformer et inspecter les entites avant
 * serialisation (utile pour l'assemblage de la carte finale).
 */

import type { Rect } from "./geom.ts";

export type AttrValue = string | number | undefined | null | false;

export interface SvgNode {
  tag: string;
  attrs: Record<string, AttrValue>;
  children: SvgNode[];
  /** Texte brut (pour <title>, <desc>...). */
  text?: string;
}

export function el(
  tag: string,
  attrs: Record<string, AttrValue> = {},
  children: SvgNode[] = [],
): SvgNode {
  return { tag, attrs, children };
}

export function group(
  attrs: Record<string, AttrValue> = {},
  children: SvgNode[] = [],
): SvgNode {
  return el("g", attrs, children);
}

export function path(d: string, attrs: Record<string, AttrValue> = {}): SvgNode {
  return el("path", { d, ...attrs });
}

export function textNode(tag: string, text: string): SvgNode {
  return { tag, attrs: {}, children: [], text };
}

/** Arrondi a une precision fixe : SVG plus leger et diffs stables. */
export function num(v: number, precision = 2): string {
  const rounded = Number(v.toFixed(precision));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function serialize(node: SvgNode, indent = 0): string {
  const pad = "  ".repeat(indent);
  const attrs = Object.entries(node.attrs)
    .filter(([, v]) => v !== undefined && v !== null && v !== false)
    .map(([k, v]) => ` ${k}="${escapeAttr(String(v))}"`)
    .join("");

  if (node.text !== undefined) {
    return `${pad}<${node.tag}${attrs}>${escapeText(node.text)}</${node.tag}>`;
  }
  if (node.children.length === 0) {
    return `${pad}<${node.tag}${attrs}/>`;
  }
  const inner = node.children.map((c) => serialize(c, indent + 1)).join("\n");
  return `${pad}<${node.tag}${attrs}>\n${inner}\n${pad}</${node.tag}>`;
}

export interface SvgDocumentOptions {
  viewBox: Rect;
  /** Largeur rendue ; la hauteur suit le ratio du viewBox si omise. */
  width?: number;
  height?: number;
  background?: string | null;
  title?: string;
  description?: string;
}

export function svgDocument(children: SvgNode[], options: SvgDocumentOptions): SvgNode {
  const { viewBox, background = "#ffffff", title, description } = options;
  const ratio = viewBox.height / viewBox.width;
  const width = options.width ?? viewBox.width;
  const height = options.height ?? width * ratio;

  const kids: SvgNode[] = [];
  if (title) kids.push(textNode("title", title));
  if (description) kids.push(textNode("desc", description));
  if (background) {
    kids.push(
      el("rect", {
        x: num(viewBox.x),
        y: num(viewBox.y),
        width: num(viewBox.width),
        height: num(viewBox.height),
        fill: background,
      }),
    );
  }
  kids.push(...children);

  return el(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: `${num(viewBox.x)} ${num(viewBox.y)} ${num(viewBox.width)} ${num(viewBox.height)}`,
      width: num(width),
      height: num(height),
    },
    kids,
  );
}

/**
 * Copie de l'arbre sans aucun remplissage.
 *
 * Le blanc opaque sert a l'occlusion A L'ECRAN. Un traceur ne peut rien
 * remplir : pour un export destine a la machine, on ne garde que les traits.
 * Les recouvrements entre entites redeviennent alors visibles ; c'est au
 * compositeur de la carte de les resoudre geometriquement.
 */
export function withoutFills(node: SvgNode): SvgNode {
  const attrs = { ...node.attrs };
  if ("fill" in attrs) attrs.fill = "none";
  return {
    ...node,
    attrs,
    children: node.children.map(withoutFills),
  };
}

export function renderSvg(node: SvgNode): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serialize(node)}\n`;
}
