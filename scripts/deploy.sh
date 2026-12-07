#!/usr/bin/env bash
# Déploiement Primeo : contrôles locaux → migrations (manuel, voir docs/deployment/deploy.md) → push → sondes.
# Usage : scripts/deploy.sh            (contrôles + push vers main + attente des sondes)
#         scripts/deploy.sh --check    (contrôles seulement, ne pousse rien)
# Variables : API_URL, WEB_URL (défauts : services Render de production), TEST_DATABASE_URL (tests DB).
set -euo pipefail
cd "$(dirname "$0")/.."

API_URL="${API_URL:-https://api-primeo-ai-center.onrender.com}"
WEB_URL="${WEB_URL:-https://primeo-command-center.onrender.com}"
CHECK_ONLY=0
[[ "${1:-}" == "--check" ]] && CHECK_ONLY=1

step() { printf '\n\033[1m▶ %s\033[0m\n' "$*"; }
fail() { printf '\033[31m✘ %s\033[0m\n' "$*" >&2; exit 1; }

step "Arbre de travail propre"
[[ -z "$(git status --porcelain)" ]] || fail "Modifications non commitées : commitez d'abord."

step "Contrôles : typecheck, lint, format, tests"
pnpm run typecheck
pnpm run lint
pnpm run format:check
[[ -n "${TEST_DATABASE_URL:-}" ]] || echo "⚠ TEST_DATABASE_URL absent : les tests de base de données sont ignorés."
pnpm run test

step "Build de production"
pnpm run build

step "Migrations non appliquées ?"
echo "Vérifiez que chaque fichier de database/migrations/ est appliqué sur Supabase AVANT le push :"
echo "  dernier fichier local : $(ls database/migrations | tail -1)"
if [[ $CHECK_ONLY -eq 1 ]]; then echo "Contrôles OK (--check)."; exit 0; fi
read -r -p "Migrations à jour sur Supabase ? [oui/N] " ok
[[ "$ok" == "oui" ]] || fail "Appliquez les migrations puis relancez."

step "Push vers main (déclenche le déploiement automatique Render)"
git push origin HEAD:main

step "Attente des sondes (jusqu'à ~6 min)"
probe() { # $1 = url
  for _ in $(seq 1 36); do
    code=$(curl -s -o /dev/null -w '%{http_code}' "$1" || true)
    [[ "$code" == "200" ]] && { echo "✔ $1"; return 0; }
    sleep 10
  done
  return 1
}
probe "$API_URL/health/ready" || fail "API non prête : voir les logs Render."
probe "$WEB_URL/login" || fail "Web non prêt : voir les logs Render."
echo "Déploiement terminé."
