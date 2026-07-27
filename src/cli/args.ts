/** Parseur d'arguments minimal : --cle valeur, --drapeau, --cle=valeur. */

export type ParsedArgs = Record<string, string | number | boolean>;

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const out: ParsedArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] as string;
    if (!token.startsWith("--")) continue;
    const eq = token.indexOf("=");
    let key: string;
    let raw: string | undefined;

    if (eq !== -1) {
      key = token.slice(2, eq);
      raw = token.slice(eq + 1);
    } else {
      key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        raw = next;
        i++;
      }
    }

    if (raw === undefined) {
      out[key] = true;
      continue;
    }
    if (raw === "true" || raw === "false") {
      out[key] = raw === "true";
      continue;
    }
    const n = Number(raw);
    out[key] = raw !== "" && Number.isFinite(n) ? n : raw;
  }
  return out;
}

/** Ne garde que les cles connues d'un generateur, en ignorant celles de la CLI. */
export function pickOptions(args: ParsedArgs, exclude: readonly string[]): ParsedArgs {
  const out: ParsedArgs = {};
  for (const [k, v] of Object.entries(args)) {
    if (!exclude.includes(k)) out[k] = v;
  }
  return out;
}
