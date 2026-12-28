import type { ReactNode } from "react";

import { HomeActions } from "@/components/home-actions";

// Semaine d'exemple, dessinée sous le texte : ce sont des classes de `globals.css`, sans aucune
// donnée réelle.
const EXAMPLE_ROWS: readonly (readonly string[])[] = [
  ["from-2 wide priority-high", "from-6 priority-medium"],
  ["from-1 priority-low", "from-4 wide priority-medium"],
  ["from-3 priority-high", "from-5 wide priority-low"],
];

// requires : rien.
// assigns  : rien (composant sans effet de bord).
// ensures  : renvoie une page d'accueil publique, sans aucune donnée utilisateur. Le dessin est
//            décoratif : il est masqué aux lecteurs d'écran.
export default function HomePage(): ReactNode {
  return (
    <main className="home">
      <h1>TaskHandler</h1>
      <p className="lead">
        Votre semaine dans un seul tableau : une ligne par jour, une colonne par heure, une case par
        heure de travail.
      </p>
      <HomeActions />
      <div className="home-week" aria-hidden="true">
        <div className="home-sky" />
        {EXAMPLE_ROWS.map((blocks) => (
          <div key={blocks.join()} className="home-row">
            {blocks.map((block) => (
              <span key={block} className={block} />
            ))}
          </div>
        ))}
      </div>
    </main>
  );
}
