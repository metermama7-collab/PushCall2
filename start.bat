@echo off
title PushCall Server
color 0A

echo ╔═══════════════════════════════════════════╗
echo ║          📞 PUSHCALL SERVER              ║
echo ╚═══════════════════════════════════════════╝
echo.

echo 📦 Проверка зависимостей...
if not exist "node_modules" (
    echo 📥 Установка зависимостей...
    call npm install
    echo ✅ Зависимости установлены
) else (
    echo ✅ Зависимости уже установлены
)

echo.
echo 🚀 Запуск сервера...
echo 📁 index.html находится в корневой папке
echo.
echo 🌐 Откройте: http://localhost:3000
echo.
echo ═════════════════════════════════════════════

call npm start

pause