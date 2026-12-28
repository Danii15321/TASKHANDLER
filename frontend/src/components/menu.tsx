"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

// requires : `label` nomme le bouton ; `children` reçoit de quoi fermer le menu après une action.
// assigns  : ouvre et ferme le contenu ; écoute les clics et la touche Échap tant qu'il est ouvert.
// ensures  : affiche un bouton qui annonce son état (`aria-expanded`). Le contenu, absent du
//            document quand il est fermé, garde ses rôles naturels (liens, cases, champs) : le
//            rôle ARIA « menu » imposerait un clavier d'application pour de simples liens.
//            Échap rend le focus au bouton ; un clic ou un focus ailleurs referme.
export function Menu({
  label,
  children,
}: {
  label: string;
  children: (close: () => void) => ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const listeners = new AbortController();
    const { signal } = listeners;
    // requires : le menu est ouvert ; un clic ou un focus arrive quelque part dans la page.
    // assigns  : ferme le menu si sa cible est ailleurs.
    // ensures  : le menu ouvert ne recouvre jamais l'élément que l'utilisateur vient de viser.
    const closeOutside = (event: Event): void => {
      if (event.target instanceof Node && root.current?.contains(event.target) === false) {
        setOpen(false);
      }
    };
    // requires : une touche est enfoncée alors que le menu est ouvert.
    // assigns  : ferme le menu sur Échap et rend le focus au bouton.
    // ensures  : les autres touches gardent leur effet.
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOutside, { signal });
    document.addEventListener("focusin", closeOutside, { signal });
    document.addEventListener("keydown", closeOnEscape, { signal });
    return () => {
      listeners.abort();
    };
  }, [open]);

  return (
    <div ref={root} className="menu">
      <button
        ref={button}
        type="button"
        className="secondary menu-button"
        aria-expanded={open}
        aria-controls={open ? contentId : undefined}
        onClick={() => {
          setOpen((current) => !current);
        }}
      >
        {label}
      </button>
      {open ? (
        <div id={contentId} className="menu-content">
          {children(() => {
            setOpen(false);
          })}
        </div>
      ) : null}
    </div>
  );
}
