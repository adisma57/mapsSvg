/**
 * Garde-fous du generateur de sapins.
 *
 *   npm test
 *
 * On ne teste pas l'apparence (c'est le role de la planche de contact) mais
 * les proprietes dont dependra l'assemblage de la carte : determinisme,
 * respect des parametres explicites, calage sur le sol, SVG bien forme.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { createFir } from "../src/entities/fir.ts";
import { componentToDocument } from "../src/core/component.ts";
import { renderSvg } from "../src/core/svg.ts";
import { PEN_WIDTH } from "../src/core/pen.ts";

const render = (options: Parameters<typeof createFir>[0]): string =>
  renderSvg(componentToDocument(createFir(options)));

test("une meme seed produit exactement le meme SVG", () => {
  assert.equal(render({ seed: "alpha" }), render({ seed: "alpha" }));
});

test("deux seeds produisent des arbres differents", () => {
  assert.notEqual(render({ seed: "alpha" }), render({ seed: "beta" }));
});

test("les parametres explicites sont respectes a l'identique", () => {
  const fixed = { height: 100, widthRatio: 0.4, tiers: 4, lean: 0 } as const;
  const a = createFir({ ...fixed, seed: "un" });
  const b = createFir({ ...fixed, seed: "deux" });

  for (const tree of [a, b]) {
    assert.equal(tree.meta.height, 100);
    assert.equal(tree.meta.widthRatio, 0.4);
    assert.equal(tree.meta.tiers, 4);
  }
  // Meme morphologie imposee, mais textures differentes : les deux arbres
  // restent distincts.
  assert.notEqual(renderSvg(componentToDocument(a)), renderSvg(componentToDocument(b)));
});

test("variation: 0 fige completement la morphologie", () => {
  const a = createFir({ seed: "un", variation: 0 });
  const b = createFir({ seed: "deux", variation: 0 });
  for (const key of ["height", "widthRatio", "taper", "tiers", "notchDepth"] as const) {
    assert.equal(a.meta[key], b.meta[key], `${key} devrait etre identique`);
  }
});

test("l'arbre est pose sur le sol, origine au pied", () => {
  const tree = createFir({ seed: "sol", height: 120, ground: false });
  // La bbox monte au-dessus de l'origine et ne descend pas dessous, a la
  // tolerance du trait et du tremble pres.
  const margin = Number(tree.meta.penWidth) + 2;
  assert.ok(tree.bbox.y < -100, "le feuillage doit s'elever au-dessus de y = 0");
  assert.ok(
    tree.bbox.y + tree.bbox.height <= margin,
    "rien ne doit depasser sous le sol",
  );
});

test("la hauteur demandee est tenue", () => {
  const tree = createFir({ seed: "h", height: 200, variation: 0, ground: false });
  assert.ok(Math.abs(tree.height - 200) < 6, `hauteur mesuree ${tree.height}`);
});

test("le SVG produit est bien forme et sans NaN", () => {
  for (const style of ["silhouette", "tiers"] as const) {
    for (const texture of ["stipple", "hatch", "none"] as const) {
      const svg = render({ seed: `${style}-${texture}`, style, texture });
      assert.ok(svg.startsWith("<?xml"), "prologue XML attendu");
      assert.ok(svg.trimEnd().endsWith("</svg>"), "balise racine fermee");
      assert.ok(!svg.includes("NaN"), `NaN dans le rendu ${style}/${texture}`);
      assert.ok(!svg.includes("undefined"), `undefined dans ${style}/${texture}`);
    }
  }
});

test("les tailles extremes restent dessinables", () => {
  for (const height of [12, 24, 400]) {
    const svg = render({ seed: `t${height}`, height });
    assert.ok(!svg.includes("NaN"), `NaN a la hauteur ${height}`);
    assert.ok(svg.includes("<path"), `aucun trace a la hauteur ${height}`);
  }
});

test("le document n'a qu'UNE SEULE epaisseur de trait", () => {
  // Contrainte traceur : `stroke-width` n'est pose que sur le groupe racine.
  for (const options of [
    {},
    { style: "tiers" } as const,
    { texture: "stipple" } as const,
    { detail: 2 } as const,
    { shade: 1 } as const,
    { outlinePasses: 3 } as const,
    { penWidth: 0.4 } as const,
  ]) {
    const svg = render({ seed: "plume", ...options });
    const widths = [...svg.matchAll(/stroke-width="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(widths.length, 1, `attendu 1 stroke-width, trouve ${widths.length}`);
  }
});

test("le trait est appuye par des passes, jamais epaissi", () => {
  const simple = createFir({ seed: "passe", outlinePasses: 1, variation: 0 });
  const double = createFir({ seed: "passe", outlinePasses: 2, variation: 0 });

  const widthOf = (svg: string): string =>
    (svg.match(/stroke-width="([^"]+)"/)?.[1] ?? "") as string;
  const a = renderSvg(componentToDocument(simple));
  const b = renderSvg(componentToDocument(double));

  assert.equal(widthOf(a), widthOf(b), "l'epaisseur ne doit pas changer");
  assert.ok(b.length > a.length, "la seconde passe ajoute bien du trace");
  assert.equal(String(simple.penWidth), String(PEN_WIDTH));
});

test("l'export traceur ne contient aucun remplissage", () => {
  const svg = renderSvg(
    componentToDocument(createFir({ seed: "traceur" }), { plot: true }),
  );
  const fills = [...svg.matchAll(/fill="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(fills.length > 0, "l'attribut fill doit rester present");
  for (const fill of fills) {
    assert.equal(fill, "none", `remplissage ${fill} interdit a l'export traceur`);
  }
});

test("shade: 0 supprime toute texture", () => {
  const tree = createFir({ seed: "nu", shade: 0, ground: false, detail: 1 });
  // Contour + rien d'autre : un seul <path> dans le groupe.
  const paths = tree.node.children.filter((c) => c.tag === "path");
  assert.equal(paths.length, 1);
});
