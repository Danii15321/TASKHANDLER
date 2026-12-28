"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

// requires : `onClose` ferme le panneau et rend le focus à la grille.
// assigns  : place le focus sur le titre du panneau à l'ouverture ; écoute la touche Échap.
// ensures  : affiche un panneau titré, annoncé par un lecteur d'écran dès son ouverture, que
//            l'on ferme par le bouton ou par Échap.
export function PlanningPanel({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}): ReactNode {
  const titleId = useId();
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    const element = section.current;
    // requires : une touche est enfoncée dans le panneau.
    // assigns  : ferme le panneau sur Échap.
    // ensures  : les autres touches gardent leur effet.
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    element?.addEventListener("keydown", handleKeyDown);
    return () => {
      element?.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  return (
    <section ref={section} aria-labelledby={titleId} className="planning-panel">
      {/* `tabIndex={-1}` : le titre reçoit le focus par le code, sans ajouter d'arrêt à Tab. */}
      <h2 id={titleId} ref={heading} tabIndex={-1} className="task-title">
        {title}
      </h2>
      {children}
      <button type="button" className="secondary" onClick={onClose}>
        Fermer
      </button>
    </section>
  );
}
