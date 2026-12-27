#!/bin/sh
# Run from the repository root. Preserve all four exit codes in CI.
set -eu
node wirewitness.cjs "$1" "$2" --direction request --json
node wirewitness.cjs "$1" "$2" --direction response --json
