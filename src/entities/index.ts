/**
 * Registre des entites.
 *
 * Chaque generateur expose la meme signature (options -> Component), ce qui
 * permet a la CLI et, plus tard, au compositeur de carte de les instancier
 * par nom sans les connaitre.
 */

import type { Component } from "../core/component.ts";
import { createFir, FIR_PRESETS, type FirOptions } from "./fir.ts";

export interface EntityDefinition<O = Record<string, unknown>> {
  kind: string;
  label: string;
  create: (options: O) => Component;
  presets: Record<string, O>;
}

export const ENTITIES: Record<string, EntityDefinition<any>> = {
  fir: {
    kind: "fir",
    label: "Sapin",
    create: (options: FirOptions) => createFir(options),
    presets: FIR_PRESETS,
  },
};

export function getEntity(kind: string): EntityDefinition<any> {
  const entity = ENTITIES[kind];
  if (!entity) {
    throw new Error(
      `Entite inconnue "${kind}". Disponibles : ${Object.keys(ENTITIES).join(", ")}`,
    );
  }
  return entity;
}

export { createFir, FIR_PRESETS };
export type { FirOptions };
