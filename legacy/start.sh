#!/bin/sh
# Запуск SoloStudio на Linux и macOS. Windows-аналог — start.cmd
# Права на исполнение: chmod +x start.sh   (или запускайте как: sh start.sh)

cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "Не найден Node.js."
  echo "Установите его пакетным менеджером системы, например:"
  echo "  Debian/Ubuntu:  sudo apt install nodejs"
  echo "  Fedora:         sudo dnf install nodejs"
  echo "  Arch:           sudo pacman -S nodejs"
  echo "  macOS (brew):   brew install node"
  echo "Или скачайте с https://nodejs.org (нужна версия 18 или новее)."
  exit 1
fi

# Открыть браузер после старта. На машине без графики (сервер, SSH):
#   SOLOSTUDIO_OPEN=0 ./start.sh
SOLOSTUDIO_OPEN="${SOLOSTUDIO_OPEN:-1}"
export SOLOSTUDIO_OPEN

exec node src/server.js
