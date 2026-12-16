#!/usr/bin/env bash
#
# Полная проверка перед закрытием milestone: линтер, типы, сборка установщика
# и самопроверка на собранном приложении.
#
# Зачем отдельный файл. Составные команды в оболочке легко отдают код возврата
# не того шага, который проверяли: `команда > лог; echo $?` вернёт код echo, а
# не команды. Здесь код каждого шага берётся сразу после него, и на первой же
# неудаче прогон останавливается с показом хвоста журнала.
set -u

cd "$(dirname "$0")/.." || exit 1
logs="${TMPDIR:-/tmp}"

for step in lint test:dates typecheck pack:dir smoke:db; do
  echo "=================== npm run $step"
  log="$logs/solostudio-verify-${step//:/-}.log"
  npm run "$step" > "$log" 2>&1
  code=$?
  echo "код возврата ($step) = $code"
  if [ "$code" -ne 0 ]; then
    echo "--- последние строки журнала:"
    tail -40 "$log"
    exit "$code"
  fi
done

tail -40 "$logs/solostudio-verify-smoke-db.log"
echo
echo "Все шаги прошли."
