#!/usr/bin/env bash
# Lance Primeo Link (connecteur sortant Termux ↔ Command Center) en production locale.
# À exécuter depuis la racine du dépôt ou depuis n'importe où (le script se replace tout seul).
# Prérequis : .env à la racine (ou variables d'environnement), OpenCode local sur la boucle locale.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source ./.env
  set +a
fi

if [[ -z "${PRIMEO_CONNECTOR_TOKEN:-}" ]]; then
  echo "✘ PRIMEO_CONNECTOR_TOKEN manquant : générez un jeton dans /team puis placez-le dans .env." >&2
  exit 1
fi

if ! command -v opencode >/dev/null 2>&1; then
  echo "⚠ La commande opencode est introuvable : définissez OPENCODE_SERVER_URL (loopback uniquement)." >&2
fi

if [[ ! -f apps/connector/dist/main.js ]]; then
  echo "▶ Construction du connecteur…"
  corepack pnpm --filter @primeo/connector build
fi

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi

exec node apps/connector/dist/main.js "$@"
