#!/usr/bin/env bash
# IAEVA — Pre-action isolation check
#
# Purpose: refuse to push / deploy / migrate when this working copy is pointed at an
# out-of-scope project instead of at IAEVA.
#
# IAEVA was forked from Domicita. This script came across with the fork and, until T02,
# still used Domicita's point of view: it treated the string "iaeva" as the FOREIGN
# project. That inverted the gate — it failed on the correct IAEVA remote and would have
# stayed silent on a real Domicita one. The two directions are now explicit:
#
#   IAEVA_PATTERN   → this project. Expected. Must NOT trip the gate.
#   FOREIGN_PATTERN → out of scope (Domicita/barbershop). Must STOP.
#
# Exits 1 on any failed check. Never prints values from .env.local — key names only.
#
# Covered by tests/unit/isolation-check.test.ts.

set -euo pipefail

FAIL=0
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# This project. Extend if IAEVA gains another legitimate host.
IAEVA_PATTERN="iaeva"
# Out-of-scope projects that must never be touched from this repo.
FOREIGN_PATTERN="domicita|barbershop|barberia"

echo "🔍 IAEVA isolation check..."

# 1. Git remote check
cd "$REPO_ROOT"
if ! git rev-parse --git-dir > /dev/null 2>&1; then
  echo "⚠️  No git repo here (skipping remote check)"
else
  REMOTES=$(git remote -v 2>/dev/null || true)
  if echo "$REMOTES" | grep -iE "$FOREIGN_PATTERN" > /dev/null; then
    echo "❌ Git remote points at an out-of-scope project (Domicita/barbershop) — STOP"
    FAIL=1
  else
    echo "✅ Git remotes OK"
  fi
fi

# 2. .env.local check (only if present)
#    Only real assignments count. Comments are skipped on purpose: the file carries
#    warnings such as "# NEVER paste Domicita credentials here", and matching those
#    would make the gate cry wolf on a correctly configured file.
#    Never print matched lines: they hold credentials. Report key names only.
if [ -f "$REPO_ROOT/.env.local" ]; then
  FOREIGN_KEYS=$(grep -vE "^[[:space:]]*#" "$REPO_ROOT/.env.local" \
    | grep -E "^[[:space:]]*[A-Za-z_][A-Za-z0-9_]*=" \
    | grep -iE "$FOREIGN_PATTERN" \
    | cut -d= -f1 || true)
  if [ -n "$FOREIGN_KEYS" ]; then
    echo "❌ .env.local contains references to Domicita — STOP"
    echo "   Affected keys:"
    echo "$FOREIGN_KEYS" | sed 's/^/     - /'
    FAIL=1
  else
    echo "✅ .env.local clean of Domicita refs"
  fi
else
  echo "ℹ️  No .env.local present (skipping)"
fi

# 3. NEXT_PUBLIC_APP_URL must point at IAEVA, not at an out-of-scope project.
if [ -f "$REPO_ROOT/.env.local" ]; then
  APP_URL=$(grep -E "^NEXT_PUBLIC_APP_URL=" "$REPO_ROOT/.env.local" | cut -d= -f2- || true)
  if [ -n "$APP_URL" ]; then
    if echo "$APP_URL" | grep -iE "$FOREIGN_PATTERN" > /dev/null; then
      echo "❌ NEXT_PUBLIC_APP_URL points at an out-of-scope project — STOP"
      FAIL=1
    elif echo "$APP_URL" | grep -iE "$IAEVA_PATTERN|localhost|127\.0\.0\.1" > /dev/null; then
      echo "✅ NEXT_PUBLIC_APP_URL points at IAEVA or local"
    else
      echo "❌ NEXT_PUBLIC_APP_URL points at an unrecognised host — STOP"
      echo "   Expected an IAEVA host or localhost. Add it to IAEVA_PATTERN if legitimate."
      FAIL=1
    fi
  fi
fi

# 4. Stripe CLI default profile check (warning only — only blocks if iaeva profile missing)
if command -v stripe > /dev/null 2>&1; then
  DEFAULT_NAME=$(stripe config --list 2>/dev/null | grep -E "^display_name" | head -1 | cut -d"'" -f2 || true)
  if echo "$DEFAULT_NAME" | grep -iE "$FOREIGN_PATTERN" > /dev/null; then
    echo "⚠️  Stripe CLI default profile = '$DEFAULT_NAME' (out of scope). When using stripe commands, ALWAYS pass --project-name iaeva."
  fi

  IAEVA_NAME=$(stripe config --list --project-name iaeva 2>/dev/null | grep -E "^display_name" | head -1 | cut -d"'" -f2 || true)
  if [ -z "$IAEVA_NAME" ]; then
    echo "ℹ️  Stripe CLI 'iaeva' profile not configured yet. Run: stripe login --project-name iaeva"
  else
    echo "✅ Stripe CLI 'iaeva' profile present: '$IAEVA_NAME'"
  fi
fi

if [ "$FAIL" -eq 1 ]; then
  echo ""
  echo "🛑 Isolation check FAILED. Do not push/deploy/migrate."
  exit 1
fi

echo ""
echo "✅ Isolation check passed."
