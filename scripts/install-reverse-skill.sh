#!/usr/bin/env bash
set -euo pipefail
# Run manually after reviewing the upstream repository and its license/dependencies.
# No scripts from the downloaded repository are executed automatically.
TARGET="${1:-./vendor/reverse-skill}"
if [ -e "$TARGET" ]; then echo "Target already exists: $TARGET" >&2; exit 1; fi
git clone https://github.com/zhaoxuya520/reverse-skill.git "$TARGET"
echo "Review $TARGET/README_AI.md and $TARGET/RULES.md before choosing a client adapter."
echo "For Linux/macOS, optional tool inventory: bash $TARGET/skills/scripts/refresh-tool-index.sh"
