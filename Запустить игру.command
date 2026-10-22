#!/bin/bash
# Двойной клик — и игра запустится. Не закрывай это окно, пока идёт игра.
cd "$(dirname "$0")"
clear
echo ""
echo "  Life is Beautiful — запускаем игру…"
echo ""
if ! python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 7) else 1)' >/dev/null 2>&1; then
  echo "  Не нашёлся python3."
  echo "  macOS сейчас предложит установить «инструменты командной строки» — нажми «Установить»."
  echo "  Это займёт минут 5–10. Потом снова дважды кликни этот файл."
  xcode-select --install >/dev/null 2>&1
  echo ""
  read -n1 -p "  Нажми любую клавишу, чтобы закрыть это окно"
  exit 1
fi
# не даём макбуку уснуть, пока идёт игра
caffeinate -dimsu -w $$ >/dev/null 2>&1 &
exec python3 server.py "$@"
