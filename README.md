# mapsSvg

Générateur procédural de cartes SVG en vue isométrique, dans un style *line art*
à l'encre : noir sur blanc, aucun aplat, le volume est porté uniquement par la
densité des traits et des pointillés.

Le projet se construit entité par entité. Chaque sous-entité (sapin, maison,
rocher, pont, rivière…) est un générateur autonome et testable ; l'assemblage de
la carte complète viendra ensuite, en instanciant ces générateurs et en les
triant en profondeur.

**Aujourd'hui disponible : le générateur de sapins.**

## Démarrage

```bash
npm install                 # typescript + @types/node (rien d'autre)
npm test                    # garde-fous du générateur
npm run check               # typage

# un sapin
npm run render -- --kind fir --seed 42 --out out/sapin.svg

# une planche de contact : variantes, diversité, balayages de paramètres,
# et une petite forêt isométrique
npm run gallery -- --kind fir --count 24 --out out/gallery.html
```

Node 22+ suffit : les fichiers TypeScript sont exécutés directement
(`--experimental-strip-types`), il n'y a pas d'étape de build.

## Le générateur de sapins

```ts
import { createFir } from "./src/entities/fir.ts";

const sapin = createFir({ seed: "foret-01", height: 120 });
// sapin.node       -> groupe SVG en coordonnées locales
// sapin.bbox       -> boîte englobante
// sapin.footprint  -> empreinte au sol projetée
```

Deux morphologies :

- **`silhouette`** (défaut) — un seul contour fermé. Depuis la flèche, chaque
  flanc descend vers une pointe de branche, remonte brièvement vers l'intérieur
  (l'encoche), puis repart plus bas et plus large ; le bas se referme sur un
  tronc court. C'est la morphologie de l'image de référence, lisible jusqu'à
  ~20 px de haut.
- **`tiers`** — étages triangulaires empilés, remplis en blanc opaque et se
  masquant les uns les autres. Plus riche, pour les sujets de premier plan.

Deux textures : `stipple` (points et tirets courts, celle de la référence),
`hatch` (hachures parallèles alignées sur la pente des branches), ou `none`.
Dans les deux cas la texture se pose du côté opposé à la lumière.

### Paramètres principaux

| Paramètre | Défaut | Rôle |
| --- | --- | --- |
| `seed` | `"fir"` | Tout est déterministe : même seed, même SVG au caractère près. |
| `height` | `120` | Hauteur totale en pixels, du sol à la flèche. |
| `widthRatio` | `0.5` | Largeur du feuillage, en fraction de la hauteur. |
| `tiers` | auto | Nombre d'étages de branches (auto d'après la hauteur). |
| `taper` | `0.85` | Profil du cône : < 1 trapu, > 1 élancé. |
| `notchDepth` / `notchRise` | `0.52` / `0.15` | Géométrie des encoches entre étages. |
| `droop` | `0.12` | Plongée des pointes de branches. |
| `shade` | `0.55` | Densité de la texture d'ombre, 0 à 1. |
| `jitter` | `0.22` | Tremblé du trait ; `0` donne un tracé géométrique exact. |
| `variation` | `0.7` | Dispersion des paramètres **non fournis** (voir ci-dessous). |
| `detail` | `1` | `0` silhouette nue, `1` standard, `2` branches internes. |
| `lightAngleDeg` | `-135` | Direction de la lumière (haut-gauche par défaut). |

La liste complète et commentée est dans `FirOptions` (`src/entities/fir.ts`).

### `variation` : de la variété sans effort

Un paramètre **non fourni** est tiré autour de sa valeur par défaut, de sorte que
deux seeds donnent deux arbres de morphologies réellement différentes et pas
seulement deux textures différentes. Un paramètre **fourni explicitement** est
respecté à l'identique. `variation: 0` fige tout et redonne exactement l'arbre
par défaut.

Des variantes prêtes à l'emploi sont exposées dans `FIR_PRESETS` (`jeune`,
`eleve`, `trapu`, `fleche`, `esquisse`, `net`, `detaille`, `hachure`, `etages`…),
utilisables en CLI via `--preset`.

## Architecture

```
src/
  core/
    rng.ts         PRNG déterministe (mulberry32) + sous-générateurs isolés
    noise.ts       bruit de valeur 1D, cohérent, pour le trait tremblé
    geom.ts        vecteurs, projection isométrique, tests polygonaux
    ink.ts         géométrie exacte -> chemins SVG « à la plume »
    hatch.ts       remplissage par traits parallèles (scanline) + demi-plan
    texture.ts     pointillés (points et tirets) à l'intérieur d'un polygone
    svg.ts         mini modèle de document SVG + sérialisation
    component.ts   contrat commun aux entités, placement et tri de scène
  entities/
    fir.ts         le générateur de sapins
    index.ts       registre des entités (utilisé par la CLI)
  cli/
    render.ts      rend une entité en fichier SVG
    gallery.ts     planche de contact HTML
test/
  fir.test.ts      déterminisme, respect des paramètres, calage au sol
```

### Le contrat `Component`

Une entité est dessinée en coordonnées **locales**, l'origine `(0, 0)` étant son
point de contact avec le sol, l'axe `y` montant en négatif. Elle ne connaît ni sa
position sur la carte ni son ordre de dessin :

```ts
interface Component {
  kind: string;        // "fir"
  seed: string;
  node: SvgNode;       // groupe SVG local
  bbox: Rect;
  footprint: Vec2[];   // empreinte au sol projetée, pour l'implantation
  groundRadius: number;// rayon au sol (unités monde), espacement et collisions
  height: number;
  meta: Record<string, unknown>; // paramètres résolus
}
```

Le compositeur place l'entité (`placeComponent`) et trie la scène par
profondeur (`composeScene`) : les objets les plus proches de la caméra sont
dessinés en dernier et masquent ceux de derrière grâce au remplissage blanc
opaque. La section « Composition isométrique » de la planche de contact montre
ce mécanisme sur une forêt.

### Conventions de dessin

- **Écran** : `x` vers la droite, `y` vers le bas (comme SVG).
- **Monde** : `x`, `y` au sol, `z` vers le haut.
- Projection isométrique vraie, axes du sol à 30° : une hauteur `z` se lit
  directement en pixels vers le haut. Les entités sont donc dessinées **de
  face**, la projection ne servant qu'à les *poser* sur le terrain.
- Une seule couleur d'encre, un remplissage blanc opaque pour les occlusions.
- L'épaisseur de trait est proportionnelle à la hauteur par défaut ; sur une
  carte, passer un `strokeWidth` explicite pour garder un trait uniforme d'un
  bout à l'autre du dessin.

## Ajouter une entité

1. Créer `src/entities/<nom>.ts` exposant `create<Nom>(options): Component`,
   construit avec `makeComponent`.
2. L'enregistrer dans `src/entities/index.ts` (`ENTITIES`) avec ses presets.
3. `npm run gallery -- --kind <nom>` pour juger le style sur une planche.

La CLI et le futur compositeur n'ont alors rien à savoir de plus.
