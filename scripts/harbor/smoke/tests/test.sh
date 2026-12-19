#!/bin/sh
set -eu
echo 0 > /logs/verifier/reward.txt
[ "$(cat /tmp/result)" = 42 ]
echo 1 > /logs/verifier/reward.txt
