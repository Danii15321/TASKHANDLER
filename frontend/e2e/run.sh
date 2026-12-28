#!/usr/bin/env bash
# Tests de bout en bout : build de production, vraie API, vrai PostgreSQL, vrai navigateur.
# Usage : pnpm run e2e [options de Playwright]
#
# Prérequis : les conteneurs de développement du backend démarrés et les migrations appliquées.
# Ne pas lancer pendant `next dev` : les deux partagent le dossier `.next`.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Dossier jetable, lisible par son seul propriétaire, supprimé à la fin quoi qu'il arrive : la
# clé privée ne touche jamais le dépôt.
umask 077
work_dir="$(mktemp -d)"
trap 'rm -rf "${work_dir}"' EXIT

# Certificat propre à cette exécution. Le build de production n'accepte qu'une API en HTTPS, et le
# cookie `SameSite=Strict` exige que le site et l'API partagent le même schéma.
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 \
    -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" \
    -keyout "${work_dir}/tls.key" -out "${work_dir}/tls.crt" 2>/dev/null

export E2E_WORK_DIR="${work_dir}"
export E2E_TLS_KEY="${work_dir}/tls.key"
export E2E_TLS_CERT="${work_dir}/tls.crt"
# Empreinte de la clé publique : Chromium n'accepte que ce certificat-là. Désactiver toute
# vérification cacherait une vraie erreur TLS.
E2E_TLS_SPKI="$(openssl x509 -in "${work_dir}/tls.crt" -pubkey -noout \
    | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64)"
export E2E_TLS_SPKI
# Même confiance ciblée pour les requêtes faites depuis Node.js.
export NODE_EXTRA_CA_CERTS="${work_dir}/tls.crt"

# Identifiant de l'exécution : adresses et compteurs de limitation de débit ne se mélangent pas
# avec ceux d'une exécution précédente. Mot de passe aléatoire, jamais affiché.
E2E_RUN_ID="$(openssl rand -hex 6)"
E2E_PASSWORD="$(openssl rand -hex 16)"
export E2E_RUN_ID E2E_PASSWORD

export NEXT_PUBLIC_API_BASE_URL="https://localhost:8100"
pnpm run build
# Le même build sert à la recherche de secrets, d'adresses internes et de source maps.
pnpm run check:bundle
pnpm exec playwright test "$@"
