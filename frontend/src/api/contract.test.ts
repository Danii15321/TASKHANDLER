// Vérifie que les schémas zod du frontend correspondent au contrat OpenAPI de l'API.
//
// `openapi.json` est exporté par le backend, qui vérifie lui-même que cette copie est à jour. Ce
// test ferme la boucle : un champ ajouté, retiré, renommé ou retypé d'un côté fait échouer la CI.
import { describe, expect, test } from "vitest";
import { z } from "zod";

import contract from "@/api/openapi.json";
import {
  AcceptedResponseSchema,
  AccountDeletionRequestSchema,
  AccountExportSchema,
  ForgotPasswordRequestSchema,
  LoginRequestSchema,
  PasswordChangeRequestSchema,
  PlanningEntrySchema,
  PlanningResponseSchema,
  ProblemSchema,
  RegisterRequestSchema,
  ResetPasswordRequestSchema,
  TaskCreateSchema,
  TaskDayCreateSchema,
  TaskDayReadSchema,
  TaskDaySlotSchema,
  TaskDayStatusUpdateSchema,
  TaskPageSchema,
  TaskReadSchema,
  TaskSummarySchema,
  TaskUpdateSchema,
  TokenResponseSchema,
  UserReadSchema,
  VerifyEmailRequestSchema,
} from "@/api/schemas";

// Fragment de JSON Schema, tel que l'écrivent Pydantic et zod.
interface JsonSchema {
  readonly type?: string | readonly string[];
  readonly const?: unknown;
  readonly enum?: readonly unknown[];
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly required?: readonly string[];
  readonly items?: JsonSchema;
  readonly anyOf?: readonly JsonSchema[];
  readonly additionalProperties?: boolean | JsonSchema;
  readonly $ref?: string;
}

const components = contract.components.schemas as unknown as Readonly<Record<string, JsonSchema>>;

// Préfixe des références internes du contrat (`$ref`).
const COMPONENT_REF_PREFIX = "#/components/schemas/";

// requires : `schema` est un fragment du contrat.
// assigns  : rien.
// ensures  : renvoie le composant désigné si `schema` n'est qu'une référence (`$ref`), `schema`
//            lui-même sinon. Échoue sur une référence vers un composant absent du contrat.
function resolve(schema: JsonSchema): JsonSchema {
  if (schema.$ref === undefined) {
    return schema;
  }
  const target = schema.$ref.startsWith(COMPONENT_REF_PREFIX)
    ? components[schema.$ref.slice(COMPONENT_REF_PREFIX.length)]
    : undefined;
  expect(target, `référence ${schema.$ref} introuvable`).toBeDefined();
  return target ?? {};
}

// requires : `schema` est un fragment de JSON Schema.
// assigns  : rien.
// ensures  : renvoie les types JSON acceptés, triés (`anyOf` et listes de types aplatis).
function typesOf(schema: JsonSchema): string[] {
  const own = schema.type === undefined ? [] : [schema.type].flat();
  const nested = (schema.anyOf ?? []).flatMap((option) => typesOf(option));
  return [...new Set([...own, ...nested])].sort();
}

// requires : `frontend` vient de `z.toJSONSchema`, `api` du contrat ; `path` situe la comparaison.
// assigns  : rien.
// ensures  : échoue si les deux schémas diffèrent par leurs champs, leurs champs obligatoires,
//            leurs types, leurs constantes ou leur refus des champs inconnus, à toute profondeur.
//            Les bornes (longueurs, intervalles) peuvent être plus strictes côté frontend. Les
//            références `$ref` du contrat sont suivies.
function expectCompatible(frontend: JsonSchema, apiFragment: JsonSchema, path: string): void {
  // Le contrat décrit les objets imbriqués par référence ; zod les écrit en ligne.
  const api = resolve(apiFragment);
  expect(typesOf(frontend), `${path} : type`).toEqual(typesOf(api));
  expect(frontend.const, `${path} : constante`).toEqual(api.const);
  if (api.enum !== undefined) {
    // Une liste fermée de l'API (priorité, statut) doit être reprise à l'identique.
    expect([...(frontend.enum ?? [])].sort(), `${path} : valeurs admises`).toEqual(
      [...api.enum].sort(),
    );
  }
  if (api.properties !== undefined || frontend.properties !== undefined) {
    const frontendProperties = frontend.properties ?? {};
    const apiProperties = api.properties ?? {};
    expect(Object.keys(frontendProperties).sort(), `${path} : champs`).toEqual(
      Object.keys(apiProperties).sort(),
    );
    expect([...(frontend.required ?? [])].sort(), `${path} : champs obligatoires`).toEqual(
      [...(api.required ?? [])].sort(),
    );
    expect(frontend.additionalProperties === false, `${path} : champs inconnus refusés`).toBe(
      api.additionalProperties === false,
    );
    for (const [name, apiProperty] of Object.entries(apiProperties)) {
      const frontendProperty = frontendProperties[name];
      if (frontendProperty !== undefined) {
        expectCompatible(frontendProperty, apiProperty, `${path}.${name}`);
      }
    }
  }
  if (api.items !== undefined) {
    expect(frontend.items, `${path} : éléments`).toBeDefined();
    expectCompatible(frontend.items ?? {}, api.items, `${path}[]`);
  }
}

// requires : `schema` est un schéma zod.
// assigns  : rien.
// ensures  : renvoie son JSON Schema, côté valeur reçue (`input`) ou produite (`output`).
function jsonSchemaOf(schema: z.ZodType, io: "input" | "output"): JsonSchema {
  return z.toJSONSchema(schema, { io, unrepresentable: "any" }) as JsonSchema;
}

describe("contrat OpenAPI", () => {
  // requires : rien.
  // assigns  : rien.
  // ensures  : chaque schéma du frontend correspond au composant du même nom dans le contrat.
  test.each([
    ["LoginRequest", LoginRequestSchema, "input"],
    ["RegisterRequest", RegisterRequestSchema, "input"],
    ["VerifyEmailRequest", VerifyEmailRequestSchema, "input"],
    ["ForgotPasswordRequest", ForgotPasswordRequestSchema, "input"],
    ["ResetPasswordRequest", ResetPasswordRequestSchema, "input"],
    ["AcceptedResponse", AcceptedResponseSchema, "output"],
    ["TokenResponse", TokenResponseSchema, "output"],
    ["Problem", ProblemSchema, "output"],
    ["TaskCreate", TaskCreateSchema, "input"],
    ["TaskDayCreate", TaskDayCreateSchema, "input"],
    ["TaskUpdate", TaskUpdateSchema, "input"],
    ["TaskDayRead", TaskDayReadSchema, "output"],
    ["TaskRead", TaskReadSchema, "output"],
    ["TaskSummary", TaskSummarySchema, "output"],
    ["TaskPage", TaskPageSchema, "output"],
    ["PasswordChangeRequest", PasswordChangeRequestSchema, "input"],
    ["AccountDeletionRequest", AccountDeletionRequestSchema, "input"],
    ["UserRead", UserReadSchema, "output"],
    ["AccountExport", AccountExportSchema, "output"],
    ["TaskDaySlot", TaskDaySlotSchema, "input"],
    ["TaskDayStatusUpdate", TaskDayStatusUpdateSchema, "input"],
    ["PlanningEntry", PlanningEntrySchema, "output"],
    ["PlanningResponse", PlanningResponseSchema, "output"],
  ] as const)("%s correspond au contrat", (name, schema, io) => {
    const api = components[name];

    expect(api, `composant ${name} absent du contrat`).toBeDefined();
    expectCompatible(jsonSchemaOf(schema, io), api ?? {}, name);
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : le jeton de renouvellement n'apparaît dans aucun schéma du contrat.
  test("aucun schéma ne transporte le jeton de renouvellement", () => {
    expect(JSON.stringify(components)).not.toContain("refresh_token");
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : le comparateur détecte bien un écart : sans cela, le test ci-dessus ne prouverait
  //            rien.
  test("le comparateur détecte un champ manquant", () => {
    const truncated = TokenResponseSchema.omit({ expires_in: true });
    const api = components["TokenResponse"] ?? {};

    expect(() => {
      expectCompatible(jsonSchemaOf(truncated, "output"), api, "TokenResponse");
    }).toThrow();
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : un écart dans un objet imbriqué, décrit par référence dans le contrat, est détecté.
  test("le comparateur détecte un écart dans un objet imbriqué", () => {
    const nested = TaskReadSchema.extend({
      days: z.array(TaskDayReadSchema.omit({ status: true })),
    });
    const api = components["TaskRead"] ?? {};

    expect(() => {
      expectCompatible(jsonSchemaOf(nested, "output"), api, "TaskRead");
    }).toThrow();
  });

  // requires : rien.
  // assigns  : rien.
  // ensures  : une liste fermée qui diffère de celle de l'API est détectée.
  test("le comparateur détecte une valeur admise en trop", () => {
    const widened = TaskCreateSchema.extend({ priority: z.enum(["low", "medium", "high", "x"]) });
    const api = components["TaskCreate"] ?? {};

    expect(() => {
      expectCompatible(jsonSchemaOf(widened, "input"), api, "TaskCreate");
    }).toThrow();
  });
});
