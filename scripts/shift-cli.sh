#!/usr/bin/env bash
# shift — capture text into shiftshift from the command line.
#
#   shift "fix the login bug"           # note
#   shift -t "review PR #42"            # todo
#   git log -1 --format=%B | shift      # read from stdin
#
# Requires the shiftshift app to be running (it is — it's a resident utility).
set -euo pipefail

kind="note"
if [[ "${1:-}" == "-t" || "${1:-}" == "--todo" ]]; then
	kind="todo"
	shift
fi

if [ $# -gt 0 ]; then
	text="$*"
else
	text="$(cat)"
fi

if [ -z "$text" ]; then
	echo "shift: nothing to capture (pass text or pipe stdin)" >&2
	exit 1
fi

encoded=$(python3 -c 'import urllib.parse,sys;print(urllib.parse.quote(sys.stdin.read(), safe=""))' <<< "$text")
open "shiftshift://capture?text=${encoded}&kind=${kind}"
