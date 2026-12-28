// Logique de la page du compte, séparée des écrans pour être testée seule.
//
// Règles communes :
// - Changer le mot de passe et supprimer le compte exigent le mot de passe actuel : un jeton
//   d'accès volé, ou un poste laissé ouvert, n'y suffit pas (OWASP API2).
// - Aucun mot de passe n'est jamais placé dans l'état d'un formulaire.
// - Le jeton d'accès reste dans l'en-tête `Authorization` : l'export ne passe pas par un lien, qui
//   obligerait à le mettre dans l'adresse.
import { commonMessage, isKind, MESSAGES, newPasswordError, text } from "@/account/actions";
import {
  AccountExportSchema,
  API_PREFIX,
  PASSWORD_MAX_LENGTH,
  UserReadSchema,
  type AccountExport,
  type UserRead,
} from "@/api/schemas";
import type { SessionManager } from "@/session/session-manager";

// Messages affichés.
export const ACCOUNT_MESSAGES = {
  wrongPassword: "Mot de passe actuel incorrect.",
  samePassword: "Choisissez un mot de passe différent de l’actuel.",
  passwordChanged:
    "Votre mot de passe a été changé. Vos autres appareils ont été déconnectés ; celui-ci reste " +
    "connecté.",
  confirmDeletion: "Cochez la case pour confirmer la suppression.",
  exported: "Le fichier contenant vos données a été téléchargé.",
} as const;

// Limites propres à l'export : il contient toutes les tâches, description comprise.
export const EXPORT_MAX_CHARS = 50_000_000;
export const EXPORT_TIMEOUT_MS = 60_000;

// État d'un formulaire du compte après envoi. `K` est l'ensemble de ses champs.
export type AccountFormState<K extends string> =
  | { readonly status: "idle" }
  | { readonly status: "success"; readonly message: string }
  | {
      readonly status: "error";
      readonly message: string;
      readonly fields: Readonly<Partial<Record<K, string>>>;
    };

export type PasswordFormState = AccountFormState<"current" | "new">;
export type DeletionFormState = AccountFormState<"password" | "confirmation">;

// requires : `password` est la saisie brute du mot de passe actuel.
// assigns  : rien.
// ensures  : renvoie l'erreur du champ, ou `undefined`. Seul un champ vide ou trop long est refusé
//            ici : les autres règles ne valent que pour un nouveau mot de passe.
function currentPasswordError(password: string): string | undefined {
  if (password === "") {
    return MESSAGES.passwordRequired;
  }
  return Array.from(password).length > PASSWORD_MAX_LENGTH ? MESSAGES.passwordTooLong : undefined;
}

// requires : `session` est le gestionnaire de l'onglet.
// assigns  : envoie `GET /users/me`.
// ensures  : renvoie le profil validé ; lève `ApiError` en cas d'échec.
export function loadProfile(
  session: Pick<SessionManager, "request">,
  signal?: AbortSignal,
): Promise<UserRead> {
  return session.request({
    method: "GET",
    path: `${API_PREFIX}/users/me`,
    schema: UserReadSchema,
    ...(signal === undefined ? {} : { signal }),
  });
}

// requires : `session` est le gestionnaire de l'onglet.
// assigns  : envoie `GET /users/me/export` (cinq par heure au plus côté API).
// ensures  : renvoie l'export validé ; lève `ApiError` en cas d'échec.
export function loadExport(session: Pick<SessionManager, "request">): Promise<AccountExport> {
  return session.request({
    method: "GET",
    path: `${API_PREFIX}/users/me/export`,
    schema: AccountExportSchema,
    maxResponseChars: EXPORT_MAX_CHARS,
    timeoutMs: EXPORT_TIMEOUT_MS,
  });
}

// requires : `email` est l'adresse du profil affiché ; `formData` vient du formulaire.
// assigns  : change le mot de passe, puis rouvre une session sur cet appareil.
// ensures  : renvoie `success`, ou l'erreur rattachée au bon champ. Ici, dire que le mot de passe
//            actuel est faux ne révèle rien : l'utilisateur est déjà connecté.
export async function submitPasswordChange(
  session: Pick<SessionManager, "changePassword">,
  email: string,
  formData: FormData,
): Promise<PasswordFormState> {
  const currentPassword = text(formData, "current_password");
  const newPassword = text(formData, "new_password");
  const currentError = currentPasswordError(currentPassword);
  const newError =
    newPasswordError(newPassword) ??
    (newPassword === currentPassword ? ACCOUNT_MESSAGES.samePassword : undefined);
  if (currentError !== undefined || newError !== undefined) {
    return {
      status: "error",
      message: MESSAGES.fixFields,
      fields: {
        ...(currentError === undefined ? {} : { current: currentError }),
        ...(newError === undefined ? {} : { new: newError }),
      },
    };
  }
  try {
    await session.changePassword({ email, currentPassword, newPassword });
    return { status: "success", message: ACCOUNT_MESSAGES.passwordChanged };
  } catch (error) {
    if (isKind(error, "forbidden")) {
      return {
        status: "error",
        message: MESSAGES.fixFields,
        fields: { current: ACCOUNT_MESSAGES.wrongPassword },
      };
    }
    if (isKind(error, "validation")) {
      return {
        status: "error",
        message: MESSAGES.fixFields,
        fields: { new: MESSAGES.passwordRefused },
      };
    }
    return { status: "error", message: commonMessage(error), fields: {} };
  }
}

// requires : `formData` vient du formulaire de suppression.
// assigns  : supprime le compte et toutes ses données, si la case est cochée et le mot de passe bon.
// ensures  : renvoie `success` (la page est alors déjà quittée), ou une erreur, compte intact. Un
//            mot de passe rempli par le navigateur ne suffit pas : la case doit être cochée.
export async function submitAccountDeletion(
  session: Pick<SessionManager, "deleteAccount">,
  formData: FormData,
): Promise<DeletionFormState> {
  const password = text(formData, "password");
  const passwordError = currentPasswordError(password);
  const confirmed = formData.get("confirmation") === "on";
  if (passwordError !== undefined || !confirmed) {
    return {
      status: "error",
      message: MESSAGES.fixFields,
      fields: {
        ...(passwordError === undefined ? {} : { password: passwordError }),
        ...(confirmed ? {} : { confirmation: ACCOUNT_MESSAGES.confirmDeletion }),
      },
    };
  }
  try {
    await session.deleteAccount(password);
    return { status: "success", message: "" };
  } catch (error) {
    if (isKind(error, "forbidden")) {
      return {
        status: "error",
        message: MESSAGES.fixFields,
        fields: { password: ACCOUNT_MESSAGES.wrongPassword },
      };
    }
    return { status: "error", message: commonMessage(error), fields: {} };
  }
}
