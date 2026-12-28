// @vitest-environment jsdom
// Tests de la page du compte : profil, mot de passe, export et suppression, dans un DOM simulé.
import {
  cleanup,
  queries,
  render,
  screen,
  waitFor,
  within,
  type BoundFunctions,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { AccountScreen } from "@/account/account-screen";
import { MESSAGES } from "@/account/actions";
import {
  ACCOUNT_MESSAGES,
  EXPORT_MAX_CHARS,
  submitAccountDeletion,
  submitPasswordChange,
} from "@/account/profile-actions";
import { SESSION_END_MESSAGES, SessionEndNotice } from "@/account/session-end-notice";
import { ApiError } from "@/api/errors";
import type { AccountExport, UserRead } from "@/api/schemas";
import type { SessionSnapshot } from "@/session/session-manager";

const { manager, session } = vi.hoisted(() => {
  const initial: SessionSnapshot = { status: "anonymous" };
  return {
    manager: { request: vi.fn(), changePassword: vi.fn(), deleteAccount: vi.fn() },
    session: { snapshot: initial },
  };
});

vi.mock("@/session/browser-session", () => ({ getBrowserSessionManager: () => manager }));
vi.mock("@/session/use-session", () => ({ useSession: () => session.snapshot }));

const PASSWORD = "violet ruisseau lanterne 2026";
const NEW_PASSWORD = "falaise orange tambour 2027";
const PROFILE: UserRead = {
  id: "0b6f1c2e-8d4a-4f6b-9a1e-3c5d7e9f1a2b",
  email: "alice@exemple.org",
  email_verified_at: "2026-12-01T10:00:00Z",
  created_at: "2026-12-01T09:00:00Z",
};
const EXPORT: AccountExport = {
  exported_at: "2026-12-28T10:00:00Z",
  account: PROFILE,
  tasks: [],
  sessions: [],
};

// Fichiers « téléchargés » pendant le test : nom et contenu.
const downloads: { name: string; href: string; blob: Blob }[] = [];
const revoked: string[] = [];

// requires : `fields` associe un nom de champ à sa valeur.
// assigns  : rien.
// ensures  : renvoie les données du formulaire correspondant.
function form(fields: Readonly<Record<string, string>>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }
  return data;
}

// requires : rien.
// assigns  : monte la page du compte dans le DOM simulé.
// ensures  : renvoie l'utilisateur simulé, une fois le profil affiché.
async function openAccount(): Promise<ReturnType<typeof userEvent.setup>> {
  render(
    <StrictMode>
      <AccountScreen />
    </StrictMode>,
  );
  await screen.findByRole("form", { name: "Changer mon mot de passe" });
  return userEvent.setup();
}

beforeEach(() => {
  manager.request.mockImplementation((request: { path: string }) =>
    Promise.resolve(request.path.endsWith("/export") ? EXPORT : PROFILE),
  );
  const blobs = new Map<string, Blob>();
  // jsdom ne connaît ni `blob:` ni le téléchargement : on observe ce que la page demande.
  URL.createObjectURL = (blob: Blob): string => {
    const url = `blob:test/${String(blobs.size)}`;
    blobs.set(url, blob);
    return url;
  };
  URL.revokeObjectURL = (url: string): void => {
    revoked.push(url);
  };
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    const blob = blobs.get(this.href);
    if (blob !== undefined) {
      downloads.push({ name: this.download, href: this.href, blob });
    }
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  downloads.length = 0;
  revoked.length = 0;
  session.snapshot = { status: "anonymous" };
});

describe("profil", () => {
  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : le profil vient de `GET /users/me` ; une adresse piégée s'affiche comme du texte.
  test("affiche l'adresse comme du texte brut", async () => {
    const email = '"<img src=x onerror=alert(1)>"@exemple.org';
    manager.request.mockResolvedValue({ ...PROFILE, email, email_verified_at: null });
    await openAccount();

    expect(screen.getByText(email)).toBeDefined();
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("Pas encore vérifiée")).toBeDefined();
    expect(manager.request).toHaveBeenCalledWith(
      expect.objectContaining({ method: "GET", path: "/api/v1/users/me" }),
    );
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : si le profil ne se charge pas, l'export et la suppression restent accessibles.
  test("garde les droits de l'utilisateur quand le profil échoue", async () => {
    manager.request.mockRejectedValue(new ApiError("unavailable"));
    render(<AccountScreen />);

    expect(await screen.findByRole("alert")).toBeDefined();
    expect(screen.getByRole("button", { name: "Télécharger mes données" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Supprimer mon compte" })).toBeDefined();
    expect(screen.queryByRole("form", { name: "Changer mon mot de passe" })).toBeNull();
  });
});

describe("changement de mot de passe", () => {
  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : les deux mots de passe partent vers le gestionnaire avec l'adresse du profil, puis
  //            les champs sont vidés et la réussite annoncée.
  test("change le mot de passe et vide les champs", async () => {
    manager.changePassword.mockResolvedValue(undefined);
    const user = await openAccount();
    const current = screen.getByLabelText("Mot de passe actuel");
    const next = screen.getByLabelText("Nouveau mot de passe");
    expect(current).toHaveProperty("autocomplete", "current-password");
    expect(next).toHaveProperty("autocomplete", "new-password");

    await user.type(current, PASSWORD);
    await user.type(next, NEW_PASSWORD);
    await user.click(screen.getByRole("button", { name: "Changer mon mot de passe" }));

    expect(await screen.findByText(ACCOUNT_MESSAGES.passwordChanged)).toBeDefined();
    expect(manager.changePassword).toHaveBeenCalledWith({
      email: PROFILE.email,
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(current).toHaveProperty("value", "");
    expect(next).toHaveProperty("value", "");
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : un mot de passe actuel faux est signalé sur son champ.
  test("signale un mot de passe actuel faux sur son champ", async () => {
    manager.changePassword.mockRejectedValue(new ApiError("forbidden"));
    const user = await openAccount();

    await user.type(screen.getByLabelText("Mot de passe actuel"), "mauvais mot de passe");
    await user.type(screen.getByLabelText("Nouveau mot de passe"), NEW_PASSWORD);
    await user.click(screen.getByRole("button", { name: "Changer mon mot de passe" }));

    expect(await screen.findByText(ACCOUNT_MESSAGES.wrongPassword)).toBeDefined();
    expect(screen.getByLabelText("Mot de passe actuel").getAttribute("aria-invalid")).toBe("true");
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : une saisie refusée localement n'atteint jamais l'API.
  test.each([
    ["", NEW_PASSWORD, { current: MESSAGES.passwordRequired }],
    ["x".repeat(129), NEW_PASSWORD, { current: MESSAGES.passwordTooLong }],
    [PASSWORD, "court", { new: MESSAGES.passwordTooShort }],
    [PASSWORD, PASSWORD, { new: ACCOUNT_MESSAGES.samePassword }],
  ])("refuse la saisie %#", async (current, next, fields) => {
    const result = await submitPasswordChange(
      manager,
      PROFILE.email,
      form({ current_password: current, new_password: next }),
    );

    expect(result).toEqual({ status: "error", message: MESSAGES.fixFields, fields });
    expect(manager.changePassword).not.toHaveBeenCalled();
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : un nouveau mot de passe refusé vise son champ ; une limite donne le délai. Aucun
  //            état ne contient de mot de passe.
  test("traduit les refus de l'API", async () => {
    const data = form({ current_password: PASSWORD, new_password: NEW_PASSWORD });
    manager.changePassword.mockRejectedValueOnce(new ApiError("validation"));
    const refused = await submitPasswordChange(manager, PROFILE.email, data);
    manager.changePassword.mockRejectedValueOnce(
      new ApiError("rate_limited", { retryAfterSeconds: 42 }),
    );
    const limited = await submitPasswordChange(manager, PROFILE.email, data);

    expect(refused).toMatchObject({ fields: { new: MESSAGES.passwordRefused } });
    expect(limited).toMatchObject({ message: expect.stringContaining("42 secondes") as string });
    expect(JSON.stringify([refused, limited])).not.toContain(PASSWORD);
  });
});

describe("export", () => {
  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : le fichier contient l'export ; ni l'adresse du lien ni la page ne portent de
  //            donnée ou de jeton ; l'adresse `blob:` est libérée et le lien retiré.
  test("télécharge les données sans rien laisser dans la page", async () => {
    const user = await openAccount();

    await user.click(screen.getByRole("button", { name: "Télécharger mes données" }));

    expect(await screen.findByText(ACCOUNT_MESSAGES.exported)).toBeDefined();
    expect(downloads).toHaveLength(1);
    const [file] = downloads;
    expect(file?.name).toMatch(/^taskhandler-export-\d{4}-\d{2}-\d{2}\.json$/);
    expect(file?.href).toMatch(/^blob:/);
    expect(JSON.parse((await file?.blob.text()) ?? "null")).toEqual(EXPORT);
    expect(document.querySelector("a[download]")).toBeNull();
    await waitFor(() => {
      expect(revoked).toEqual([file?.href]);
    });
    expect(manager.request).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "/api/v1/users/me/export",
        maxResponseChars: EXPORT_MAX_CHARS,
      }),
    );
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : la limite de cinq exports par heure est annoncée, et aucun fichier n'est créé ; un
  //            second clic pendant la préparation ne relance rien.
  test("annonce la limite atteinte et ignore un double clic", async () => {
    const user = await openAccount();
    manager.request.mockClear();
    let fail: (error: Error) => void = () => undefined;
    manager.request.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );

    await user.click(screen.getByRole("button", { name: "Télécharger mes données" }));
    await user.click(screen.getByRole("button", { name: "Préparation…" }));
    fail(new ApiError("rate_limited", { retryAfterSeconds: 1800 }));

    expect((await screen.findByRole("alert")).textContent).toContain("1800 secondes");
    expect(manager.request).toHaveBeenCalledTimes(1);
    expect(downloads).toHaveLength(0);
  });
});

describe("suppression", () => {
  // requires : l'écran du compte est affiché.
  // assigns  : ouvre la confirmation.
  // ensures  : renvoie les requêtes limitées au formulaire de confirmation.
  async function openConfirmation(
    user: ReturnType<typeof userEvent.setup>,
  ): Promise<BoundFunctions<typeof queries>> {
    await user.click(screen.getByRole("button", { name: "Supprimer mon compte" }));
    return within(screen.getByRole("form", { name: "Confirmer la suppression du compte" }));
  }

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : le premier bouton ne supprime rien, le focus va sur « Annuler » et revient ensuite
  //            sur le bouton d'ouverture.
  test("demande confirmation et peut être annulée", async () => {
    const user = await openAccount();
    const confirmation = await openConfirmation(user);
    const cancel = confirmation.getByRole("button", { name: "Annuler" });
    expect(document.activeElement).toBe(cancel);

    await user.click(cancel);

    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Supprimer mon compte" }),
    );
    expect(manager.deleteAccount).not.toHaveBeenCalled();
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : le mot de passe seul ne suffit pas ; avec la case cochée, la suppression part.
  test("exige le mot de passe et la case cochée", async () => {
    manager.deleteAccount.mockResolvedValue(undefined);
    const user = await openAccount();
    const confirmation = await openConfirmation(user);
    const submit = { name: "Supprimer définitivement mon compte" };

    await user.type(confirmation.getByLabelText("Mot de passe"), PASSWORD);
    await user.click(confirmation.getByRole("button", submit));
    expect(await confirmation.findByText(ACCOUNT_MESSAGES.confirmDeletion)).toBeDefined();
    expect(manager.deleteAccount).not.toHaveBeenCalled();

    // Chaque envoi vide le mot de passe, même refusé.
    await waitFor(() => {
      expect(confirmation.getByLabelText("Mot de passe")).toHaveProperty("value", "");
    });
    // `user-event` garde sa propre copie de la valeur après la remise à zéro d'un formulaire.
    await user.clear(confirmation.getByLabelText("Mot de passe"));
    await user.type(confirmation.getByLabelText("Mot de passe"), PASSWORD);
    await user.click(confirmation.getByRole("checkbox"));
    await user.click(confirmation.getByRole("button", submit));
    await waitFor(() => {
      expect(manager.deleteAccount).toHaveBeenCalledWith(PASSWORD);
    });
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : chaque refus est expliqué, sans supprimer ni répéter le mot de passe.
  test("explique un refus", async () => {
    const data = form({ password: PASSWORD, confirmation: "on" });
    manager.deleteAccount.mockRejectedValueOnce(new ApiError("forbidden"));
    const wrong = await submitAccountDeletion(manager, data);
    manager.deleteAccount.mockRejectedValueOnce(new ApiError("network"));
    const offline = await submitAccountDeletion(manager, data);
    const empty = await submitAccountDeletion(manager, form({}));

    expect(wrong).toMatchObject({ fields: { password: ACCOUNT_MESSAGES.wrongPassword } });
    expect(offline).toMatchObject({ status: "error", fields: {} });
    expect(empty).toMatchObject({
      fields: {
        password: MESSAGES.passwordRequired,
        confirmation: ACCOUNT_MESSAGES.confirmDeletion,
      },
    });
    expect(JSON.stringify([wrong, offline])).not.toContain(PASSWORD);
  });

  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : un échec s'affiche dans la confirmation, qui reste ouverte.
  test("affiche l'échec dans la confirmation", async () => {
    manager.deleteAccount.mockRejectedValue(new ApiError("forbidden"));
    const user = await openAccount();
    const confirmation = await openConfirmation(user);

    await user.type(confirmation.getByLabelText("Mot de passe"), "mauvais mot de passe");
    await user.click(confirmation.getByRole("checkbox"));
    await user.click(
      confirmation.getByRole("button", { name: "Supprimer définitivement mon compte" }),
    );

    expect(await confirmation.findByText(ACCOUNT_MESSAGES.wrongPassword)).toBeDefined();
  });
});

describe("fin de session", () => {
  // requires : rien.
  // assigns  : rien hors du DOM simulé.
  // ensures  : la page de connexion confirme la raison, ou n'affiche rien.
  test("confirme la raison sur la page de connexion", () => {
    const { container } = render(<SessionEndNotice />);
    expect(container.textContent).toBe("");
    cleanup();

    session.snapshot = { status: "anonymous", endReason: "account_deleted" };
    render(<SessionEndNotice />);
    expect(screen.getByRole("status").textContent).toBe(SESSION_END_MESSAGES.account_deleted);
  });
});
