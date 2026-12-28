"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { FIRST_ALLOWED_DAY, LAST_ALLOWED_DAY, type PlanningEntry } from "@/api/schemas";
import { Menu } from "@/components/menu";
import { EntryPanel } from "@/planning/entry-panel";
import { PlacePanel } from "@/planning/place-panel";
import {
  loadPlanning,
  planningErrorMessage,
  type PlanningFilters,
} from "@/planning/planning-actions";
import { PlanningFilterFields } from "@/planning/planning-filters";
import {
  NIGHT_END,
  NIGHT_OPEN_CLASS,
  PlanningGrid,
  type Now,
  type OpenedCell,
} from "@/planning/planning-grid";
import { buildRows, firstFreeSlot, type Cursor } from "@/planning/planning-layout";
import {
  addDays,
  daysOf,
  DAYS_PER_WEEK,
  formatPeriod,
  mondayOf,
  neighbourWeek,
  weekPeriod,
  type Period,
} from "@/planning/planning-week";
import type { DayActionDone } from "@/planning/use-day-action";
import { getBrowserSessionManager } from "@/session/browser-session";
import { isAllowedDay, TASK_MESSAGES } from "@/tasks/task-actions";
import { localDay } from "@/tasks/task-format";

// Annonces de l'écran.
export const PLANNING_STALE_MESSAGE = "La grille affichée peut être dépassée.";
export const PLANNING_HIDDEN_MESSAGE = "Les filtres actifs peuvent la masquer.";
// Heure visée par le curseur à l'ouverture de la page.
const INITIAL_HOUR = 9;
// Rythme de mise à jour du trait de l'heure courante.
const CLOCK_INTERVAL_MS = 30_000;

// Demande de grille. Chaque relecture crée un nouvel objet, même à contenu égal : comparer les
// objets suffit alors à savoir si la réponse affichée est celle de la dernière demande.
interface PlanningRequest extends PlanningFilters {
  readonly monday: string;
}

// État de l'écran. Les tâches ne vivent qu'en mémoire, dans ce composant : il est démonté dès que
// la session disparaît, et elles avec lui.
interface ScreenState {
  readonly request: PlanningRequest;
  // Dernière demande terminée, réussie ou non.
  readonly settled: PlanningRequest | null;
  // Dernière grille reçue, **avec** sa période : des tâches ne s'affichent jamais sous d'autres
  // dates que les leurs, même pendant le chargement d'une autre semaine.
  readonly shown: { readonly period: Period; readonly entries: readonly PlanningEntry[] } | null;
  readonly error: string | undefined;
}

// Panneau ouvert. `key` change à chaque ouverture : le panneau repart d'un état neuf.
type Selection = OpenedCell & { readonly key: number };

// requires : rien.
// assigns  : rien.
// ensures  : renvoie le jour et l'heure présents, dans le fuseau local de l'utilisateur.
function readNow(): Now {
  const date = new Date();
  return { day: localDay(date), minutes: date.getHours() * 60 + date.getMinutes() };
}

// requires : appelé dans un composant client.
// assigns  : programme une relecture régulière de l'horloge, arrêtée au démontage.
// ensures  : renvoie l'heure courante. Un onglet laissé ouvert change de jour à minuit.
function useNow(): Now {
  const [now, setNow] = useState(readNow);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(readNow());
    }, CLOCK_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

// requires : `grid` vient d'être affichée pour la première fois.
// assigns  : fait défiler son cadre, horizontalement seulement.
// ensures  : un petit écran s'ouvre sur la fin de la nuit ; sans effet si tout tient à l'écran, ou
//            si une tâche de nuit serait cachée par ce défilement.
function skipNight(grid: HTMLTableElement): void {
  const [days, ...hours] = grid.querySelectorAll("th[scope=col]");
  const morning = hours[NIGHT_END];
  if (grid.parentElement !== null && days !== undefined && morning !== undefined) {
    grid.parentElement.scrollLeft =
      morning.getBoundingClientRect().left - days.getBoundingClientRect().right;
  }
}

// requires : `grid` est la grille affichée, dans son cadre défilant.
// assigns  : fait défiler ce cadre, horizontalement seulement.
// ensures  : la case du curseur est visible en entier, à droite de la colonne fixe des jours. La
//            page elle-même ne bouge pas : sur un téléphone, le panneau ouvert reste à l'écran.
function revealCursor(grid: HTMLTableElement): void {
  const frame = grid.parentElement;
  const cell = grid.querySelector('button[tabindex="0"]')?.closest("td");
  const days = grid.querySelector("th");
  if (frame === null || cell === null || cell === undefined || days === null) {
    return;
  }
  const outer = frame.getBoundingClientRect();
  const inner = cell.getBoundingClientRect();
  const hiddenLeft = outer.left + days.offsetWidth - inner.left;
  const hiddenRight = inner.right - outer.right;
  if (hiddenLeft > 0) {
    frame.scrollLeft -= hiddenLeft;
  } else if (hiddenRight > 0) {
    frame.scrollLeft += hiddenRight;
  }
}

// requires : rendu dans le navigateur, avec une session active.
// assigns  : charge la grille depuis l'API à chaque demande ; modifie les jours via les panneaux.
// ensures  : affiche une semaine, sa navigation, ses filtres et le panneau de la case ouverte. La
//            grille affichée est toujours une réponse de l'API, jamais une supposition locale.
export function PlanningScreen(): ReactNode {
  const now = useNow();
  const today = now.day;
  const [state, setState] = useState<ScreenState>(() => ({
    request: { monday: mondayOf(today), statuses: [], priorities: [] },
    settled: null,
    shown: null,
    error: undefined,
  }));
  const [cursor, setCursor] = useState<Cursor>({ day: today, lane: 0, hour: INITIAL_HOUR });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [notice, setNotice] = useState("");
  const [goto, setGoto] = useState(today);
  const [gotoError, setGotoError] = useState<string | undefined>(undefined);

  const nextKey = useRef(0);
  const grid = useRef<HTMLTableElement>(null);
  // Vrai quand le focus doit aller sur la case du curseur au prochain rendu.
  const wantsFocus = useRef(false);

  const { request, settled, shown, error } = state;
  const loading = settled !== request;

  useEffect(() => {
    // Une nouvelle demande annule la précédente : une réponse lente ne remplace jamais une
    // semaine demandée après elle.
    const controller = new AbortController();
    const period = weekPeriod(request.monday);
    loadPlanning(getBrowserSessionManager(), period, request, controller.signal).then(
      (entries) => {
        if (controller.signal.aborted) {
          return;
        }
        // La case qui a le focus peut disparaître avec la nouvelle grille : il est alors rendu à
        // la case du curseur, au lieu d'être perdu en haut de la page.
        if (grid.current?.contains(document.activeElement) === true) {
          wantsFocus.current = true;
        }
        setState((current) => ({
          ...current,
          settled: request,
          shown: { period, entries },
          error: undefined,
        }));
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) {
          setState((current) => ({
            ...current,
            settled: request,
            error: planningErrorMessage(failure),
          }));
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [request]);

  // Sans liste de dépendances : le focus est posé après le rendu qui a déplacé le curseur.
  useEffect(() => {
    if (wantsFocus.current && grid.current !== null) {
      wantsFocus.current = false;
      grid.current.querySelector<HTMLElement>('button[tabindex="0"]')?.focus();
    }
  });

  const ready = shown !== null;
  useEffect(() => {
    if (ready && grid.current?.classList.contains(NIGHT_OPEN_CLASS) === false) {
      skipNight(grid.current);
    }
  }, [ready]);

  // La case ouverte reste visible quand le panneau rétrécit la grille.
  useEffect(() => {
    if (selection !== null && grid.current !== null) {
      revealCursor(grid.current);
    }
  }, [selection]);

  const rows = useMemo(
    () => (shown === null ? [] : buildRows(daysOf(shown.period), shown.entries)),
    [shown],
  );

  // requires : `change` contient les paramètres modifiés ; aucun pour une simple relecture.
  // assigns  : remplace la demande, ce qui relance le chargement.
  // ensures  : la grille affichée reste en place jusqu'à la réponse.
  const ask = useCallback((change: Partial<PlanningRequest> = {}): void => {
    setState((current) => ({ ...current, request: { ...current.request, ...change } }));
  }, []);

  // requires : rien.
  // assigns  : ferme le panneau ; rend le focus à la case qui l'a ouvert.
  // ensures  : la position au clavier est conservée.
  const closePanel = useCallback((): void => {
    wantsFocus.current = true;
    setSelection(null);
  }, []);

  // requires : `offset` vaut -1 ou 1.
  // assigns  : demande la semaine voisine ; décale le curseur d'autant.
  // ensures  : ne fait rien au-delà des jours admis par l'API.
  const changeWeek = (offset: -1 | 1): void => {
    const monday = neighbourWeek(request.monday, offset);
    if (monday !== undefined) {
      setNotice("");
      setCursor({ ...cursor, day: addDays(cursor.day, offset * DAYS_PER_WEEK) });
      ask({ monday });
    }
  };

  // requires : `day` est un jour admis par l'API.
  // assigns  : demande la semaine de `day` et y place le curseur.
  // ensures  : la semaine affichée contiendra `day`.
  const showDay = (day: string): void => {
    setNotice("");
    setCursor({ day, lane: 0, hour: cursor.hour });
    ask({ monday: mondayOf(day) });
  };

  // requires : `cell` est la case à ouvrir ; `position` sa place dans la grille.
  // assigns  : ouvre le panneau de la case et y amène le curseur.
  // ensures  : le panneau repart d'un état neuf, même si la case était déjà ouverte.
  const openCell = (cell: OpenedCell, position: Cursor): void => {
    nextKey.current += 1;
    setCursor(position);
    setNotice("");
    setSelection({ ...cell, key: nextKey.current });
  };

  // requires : une grille est affichée.
  // assigns  : ouvre le panneau de création.
  // ensures  : propose la prochaine heure libre à partir de maintenant ; à défaut (semaine passée
  //            ou pleine), la case du curseur. Le créneau reste modifiable dans le panneau.
  const openNew = (): void => {
    const slot = firstFreeSlot(rows, { day: today, hour: Math.floor(now.minutes / 60) }) ?? cursor;
    openCell({ kind: "empty", day: slot.day, hour: slot.hour, duration: 1 }, slot);
  };

  // requires : `result` est la réussite d'une action.
  // assigns  : ferme le panneau, annonce le résultat, relit la semaine du jour concerné.
  // ensures  : le focus arrive sur la case du résultat, même si elle est dans une autre semaine.
  const handleDone = (result: DayActionDone): void => {
    const filtered = request.statuses.length > 0 || request.priorities.length > 0;
    setNotice(filtered ? `${result.message} ${PLANNING_HIDDEN_MESSAGE}` : result.message);
    setCursor({ day: result.day, lane: 0, hour: result.hour });
    closePanel();
    ask({ monday: mondayOf(result.day) });
  };

  const previous = neighbourWeek(request.monday, -1);
  const next = neighbourWeek(request.monday, 1);
  return (
    <div className="planning-screen">
      <div className="planning-bar">
        {shown === null ? null : (
          <h2 id="grille-periode" aria-live="polite">
            {formatPeriod(shown.period)}
          </h2>
        )}
        <div className="planning-nav">
          <button
            type="button"
            className="secondary"
            aria-label="Semaine précédente"
            title="Semaine précédente"
            disabled={previous === undefined}
            onClick={() => {
              changeWeek(-1);
            }}
          >
            ←
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              showDay(today);
            }}
          >
            Aujourd’hui
          </button>
          <button
            type="button"
            className="secondary"
            aria-label="Semaine suivante"
            title="Semaine suivante"
            disabled={next === undefined}
            onClick={() => {
              changeWeek(1);
            }}
          >
            →
          </button>
          <Menu label="Aller à">
            {(close) => (
              <form
                noValidate
                aria-label="Aller à une date"
                onSubmit={(event) => {
                  event.preventDefault();
                  // Une date incomplète, impossible ou hors bornes ne provoque aucune requête.
                  if (isAllowedDay(goto)) {
                    setGotoError(undefined);
                    showDay(goto);
                    // Le menu disparaît avec le bouton : le focus va à la semaine demandée.
                    wantsFocus.current = true;
                    close();
                  } else {
                    setGotoError(TASK_MESSAGES.dayInvalid);
                  }
                }}
              >
                <div className="field">
                  <label htmlFor="grille-date">Semaine du</label>
                  <input
                    id="grille-date"
                    type="date"
                    min={FIRST_ALLOWED_DAY}
                    max={LAST_ALLOWED_DAY}
                    value={goto}
                    onChange={(event) => {
                      setGoto(event.target.value);
                    }}
                    aria-invalid={gotoError !== undefined}
                    aria-describedby={gotoError === undefined ? undefined : "grille-date-erreur"}
                  />
                  {gotoError === undefined ? null : (
                    <p id="grille-date-erreur" role="alert" className="field-error">
                      {gotoError}
                    </p>
                  )}
                </div>
                <button type="submit">Afficher</button>
              </form>
            )}
          </Menu>
        </div>
        <PlanningFilterFields
          filters={request}
          onChange={(filters) => {
            setNotice("");
            ask({ statuses: filters.statuses, priorities: filters.priorities });
          }}
        />
        {shown === null ? null : (
          <button type="button" className="planning-new" onClick={openNew}>
            Nouvelle tâche
          </button>
        )}
      </div>
      {error === undefined ? null : (
        <div role="alert" className="message error">
          <p>
            {error}
            {shown === null ? "" : ` ${PLANNING_STALE_MESSAGE}`}
          </p>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              ask();
            }}
          >
            Réessayer
          </button>
        </div>
      )}
      <div className="planning-info">
        {shown === null ? null : (
          <p id="grille-aide" className="hint">
            Cliquez une heure libre, ou glissez sur plusieurs. Au clavier : flèches, Entrée pour
            ouvrir, Page précédente et suivante pour changer de semaine.
          </p>
        )}
        {/* Zone d'annonce toujours présente : un lecteur d'écran n'annonce de façon fiable que les
            changements d'une zone qui existait déjà. */}
        <p role="status" className="message success">
          {loading && shown === null ? "Chargement de la semaine…" : notice}
        </p>
      </div>
      <div className={selection === null ? "planning-work" : "planning-work with-panel"}>
        {shown === null ? null : (
          <PlanningGrid
            gridRef={grid}
            rows={rows}
            cursor={cursor}
            now={now}
            opened={selection}
            busy={loading}
            labelledBy="grille-periode"
            onMove={(target) => {
              wantsFocus.current = true;
              setCursor(target);
            }}
            onOpen={openCell}
            onChangeWeek={changeWeek}
          />
        )}
        {selection?.kind === "empty" ? (
          <PlacePanel
            key={selection.key}
            slot={selection}
            onDone={handleDone}
            onStale={ask}
            onClose={closePanel}
          />
        ) : null}
        {selection?.kind === "entry" ? (
          <EntryPanel
            key={selection.key}
            entry={selection.entry}
            onDone={handleDone}
            onStale={ask}
            onClose={closePanel}
          />
        ) : null}
      </div>
    </div>
  );
}
