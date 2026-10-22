@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo   Life is Beautiful - запускаем игру... Не закрывай это окно, пока идёт игра.
echo.
where py >nul 2>nul && (py server.py & goto :end)
where python >nul 2>nul && (python server.py & goto :end)
echo   Не нашёлся Python. Установи его с python.org (галочка "Add Python to PATH") и запусти этот файл снова.
:end
pause
