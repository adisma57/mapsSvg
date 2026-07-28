/**
 * Planche de contact : une page HTML rassemblant des dizaines de variantes,
 * pour juger le style d'un coup d'oeil plutot que fichier par fichier.
 *
 *   npm run gallery -- --kind fir --count 24 --out out/gallery.html
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  componentToDocument,
  composeScene,
  type Placed,
} from "../core/component.ts";
import { padRect, projectIso, unionRect, type Rect } from "../core/geom.ts";
import { serialize, svgDocument } from "../core/svg.ts";
import { createFir } from "../entities/fir.ts";
import { getEntity } from "../entities/index.ts";
import { createRng } from "../core/rng.ts";
import { parseArgs } from "./args.ts";

function card(title: string, svg: string, note = ""): string {
  return `<figure class="card">
  <div class="art">${svg}</div>
  <figcaption>${title}${note ? `<span>${note}</span>` : ""}</figcaption>
</figure>`;
}

function inlineComponent(
  kind: string,
  options: Record<string, unknown>,
  previewWidth: number,
): string {
  const component = getEntity(kind).create(options);
  const doc = componentToDocument(component, {
    width: previewWidth,
    background: null,
  });
  return serialize(doc);
}

/** Petite foret : verifie la composition, le tri en profondeur et l'occlusion. */
function forestScene(seed: string, trees = 22): string {
  const rng = createRng(`foret::${seed}`);
  const items: Placed[] = [];
  let bounds: Rect | null = null;

  for (let i = 0; i < trees; i++) {
    const position = { x: rng.range(-150, 150), y: rng.range(-150, 150), z: 0 };
    const height = rng.range(70, 150);
    const component = createFir({
      seed: `${seed}-${i}`,
      height,
      widthRatio: rng.range(0.34, 0.5),
      shade: rng.range(0.4, 0.7),
      lean: rng.range(-2.5, 2.5),
      detail: rng.bool(0.3) ? 2 : 1,
    });
    items.push({ component, position });

    const screen = projectIso(position);
    const box: Rect = {
      x: component.bbox.x + screen.x,
      y: component.bbox.y + screen.y,
      width: component.bbox.width,
      height: component.bbox.height,
    };
    bounds = bounds ? unionRect(bounds, box) : box;
  }

  const viewBox = padRect(bounds ?? { x: 0, y: 0, width: 100, height: 100 }, 12);
  const doc = svgDocument(composeScene(items), {
    viewBox,
    width: 900,
    background: null,
    title: "Foret de sapins",
  });
  return serialize(doc);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const kind = String(args.kind ?? "fir");
  const count = Number(args.count ?? 24);
  const seed = String(args.seed ?? "atlas");
  const out = String(args.out ?? "out/gallery.html");
  const entity = getEntity(kind);

  const sections: string[] = [];

  // 1. Variantes predefinies
  sections.push(
    `<section><h2>Variantes</h2><div class="grid">${Object.entries(entity.presets)
      .map(([name, preset]) =>
        card(name, inlineComponent(kind, { ...preset, seed: `${seed}-${name}` }, 150)),
      )
      .join("")}</div></section>`,
  );

  // 2. Diversite : meme reglage, seeds differentes
  sections.push(
    `<section><h2>Diversite (${count} seeds)</h2><div class="grid">${Array.from(
      { length: count },
      (_, i) => card(`#${i + 1}`, inlineComponent(kind, { seed: `${seed}-${i + 1}` }, 130)),
    ).join("")}</div></section>`,
  );

  // 3. Balayages de parametres : une ligne par parametre
  const sweeps: Array<[string, number[]]> = [
    ["shade", [0, 0.25, 0.5, 0.75, 1]],
    ["penWidth", [0.5, 0.75, 1, 1.5, 2]],
    ["outlinePasses", [1, 2, 3]],
    ["jitter", [0, 0.3, 0.6, 1, 1.6]],
    ["widthRatio", [0.26, 0.34, 0.42, 0.5, 0.6]],
    ["taper", [0.7, 0.85, 1, 1.15, 1.35]],
    ["droop", [0, 0.25, 0.45, 0.65, 0.9]],
    ["tiers", [2, 3, 4, 5, 6]],
    ["notchDepth", [0.2, 0.35, 0.5, 0.62, 0.75]],
    ["notchRise", [0, 0.15, 0.3, 0.45, 0.6]],
    ["trunkRatio", [0.03, 0.07, 0.12, 0.18]],
    ["lean", [-6, -3, 0, 3, 6]],
    ["detail", [0, 1, 2]],
    ["variation", [0, 0.5, 1]],
  ];
  sections.push(
    `<section><h2>Parametres</h2>${sweeps
      .map(
        ([param, values]) =>
          `<h3>${param}</h3><div class="grid">${values
            .map((v) =>
              card(
                `${param} = ${v}`,
                inlineComponent(kind, { seed: `${seed}-sweep`, [param]: v }, 130),
              ),
            )
            .join("")}</div>`,
      )
      .join("")}</section>`,
  );

  // 4. Mise en situation
  if (kind === "fir") {
    sections.push(
      `<section><h2>Composition isometrique</h2><div class="scene">${forestScene(seed)}</div></section>`,
    );
  }

  const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${entity.label} — planche de contact</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; padding: 32px; background: #f4f1ea; color: #1c1c1c;
         font: 14px/1.5 ui-sans-serif, system-ui, sans-serif; }
  h1 { font-size: 22px; margin: 0 0 4px; letter-spacing: .02em; }
  .lede { margin: 0 0 32px; color: #6b6558; }
  h2 { font-size: 15px; text-transform: uppercase; letter-spacing: .12em;
       color: #6b6558; border-bottom: 1px solid #ddd7ca; padding-bottom: 8px; margin: 40px 0 16px; }
  h3 { font-size: 13px; font-weight: 600; color: #8a8272; margin: 20px 0 8px; font-family: ui-monospace, monospace; }
  .grid { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; }
  .card { margin: 0; background: #fff; border: 1px solid #e2dccf; border-radius: 4px;
          padding: 10px; display: flex; flex-direction: column; align-items: center; }
  .art { display: flex; align-items: flex-end; justify-content: center; min-height: 190px; }
  .art svg { max-height: 190px; width: auto; }
  figcaption { margin-top: 8px; font-size: 11px; color: #8a8272;
               font-family: ui-monospace, monospace; text-align: center; }
  figcaption span { display: block; color: #b0a795; }
  .scene { background: #fff; border: 1px solid #e2dccf; border-radius: 4px; padding: 16px; overflow-x: auto; }
  .scene svg { max-width: 100%; height: auto; }
</style>
</head>
<body>
<h1>${entity.label} — planche de contact</h1>
<p class="lede">Genere avec la seed « ${seed} ». Chaque vignette est un SVG inline, identique au fichier produit par <code>npm run render</code>.</p>
${sections.join("\n")}
</body>
</html>
`;

  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, html, "utf8");
  console.log(out);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
