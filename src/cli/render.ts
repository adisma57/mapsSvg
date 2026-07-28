/**
 * Rend une entite en fichier SVG.
 *
 *   npm run render -- --kind fir --seed 42 --height 140 --out out/sapin.svg
 *   npm run render -- --kind fir --preset trapu --count 6 --outDir out/sapins
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { componentToDocument } from "../core/component.ts";
import { renderSvg } from "../core/svg.ts";
import { getEntity } from "../entities/index.ts";
import { parseArgs, pickOptions } from "./args.ts";

const CLI_KEYS = [
  "kind",
  "preset",
  "out",
  "outDir",
  "count",
  "debug",
  "previewWidth",
  "plot",
  "help",
];

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(
      [
        "Usage : npm run render -- --kind <entite> [options]",
        "",
        "  --kind <nom>        entite a generer (defaut: fir)",
        "  --preset <nom>      variante predefinie",
        "  --seed <valeur>     seed de depart",
        "  --count <n>         genere n variantes (seed incrementee)",
        "  --out <fichier>     fichier de sortie (une seule variante)",
        "  --outDir <dossier>  dossier de sortie (defaut: out)",
        "  --debug             affiche origine, empreinte et bbox",
        "  --plot              export traceur : aucun remplissage, aucun fond",
        "  --previewWidth <n>  largeur de rendu du SVG",
        "",
        "Toute autre option --cle valeur est transmise au generateur.",
      ].join("\n"),
    );
    return;
  }

  const kind = String(args.kind ?? "fir");
  const entity = getEntity(kind);
  const count = Number(args.count ?? 1);
  const debug = Boolean(args.debug ?? false);
  const plot = Boolean(args.plot ?? false);
  const previewWidth = args.previewWidth ? Number(args.previewWidth) : undefined;

  const preset = args.preset ? entity.presets[String(args.preset)] : undefined;
  if (args.preset && !preset) {
    throw new Error(
      `Preset inconnu "${args.preset}". Disponibles : ${Object.keys(entity.presets).join(", ")}`,
    );
  }

  const overrides = pickOptions(args, CLI_KEYS);
  const baseSeed = args.seed ?? 1;
  const outDir = String(args.outDir ?? "out");

  for (let i = 0; i < count; i++) {
    const seed = count === 1 ? baseSeed : `${baseSeed}-${i + 1}`;
    const component = entity.create({ ...preset, ...overrides, seed });
    const doc = componentToDocument(component, { debug, plot, width: previewWidth });
    const svg = renderSvg(doc);

    const file =
      count === 1 && args.out
        ? String(args.out)
        : join(outDir, `${kind}-${String(seed).replace(/[^\w.-]/g, "_")}.svg`);

    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, svg, "utf8");
    console.log(`${file}  (${component.bbox.width.toFixed(0)}x${component.bbox.height.toFixed(0)})`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
