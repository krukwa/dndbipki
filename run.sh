#!/bin/bash
# Скрипт для быстрого запуска D&D приложения

cd "$(dirname "$0")"

# Активируем виртуальное окружение
if [ -d "../.venv" ]; then
    source ../.venv/bin/activate
else
    echo "⚠️  Виртуальное окружение не найдено!"
    echo "Установите зависимости вручную или создайте .venv"
    exit 1
fi

# Запускаем приложение
echo "🎲 Запуск D&D Online приложения..."
echo "🌐 Откройте браузер: http://localhost:5001"
echo ""
python app.py
