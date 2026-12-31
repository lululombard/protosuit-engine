#!/usr/bin/env bash
# Runs every shader maker test. Needs Node. Python 3 for the server and the
# comparisons, glslangValidator to check the generated GLSL.
cd "$(dirname "$0")" || exit 1

failed=0
for t in test_*.js; do
    echo "== $t"
    node "$t" || failed=1
done
for t in test_*.py; do
    echo "== $t"
    python3 "$t" || failed=1
done

if [ "$failed" -ne 0 ]; then
    echo "Something failed, see above."
    exit 1
fi
echo "All good."
