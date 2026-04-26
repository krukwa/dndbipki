# 🗂️ Структура проекта D&D Online

```
dnd_app/
├── 📄 app.py                    # Основное Flask приложение
│   ├── Модели БД (GameRoom, Character)
│   ├── REST API endpoints
│   └── WebSocket события
│
├── 📄 config.py                 # Конфигурация приложения
│   ├── Параметры сервера
│   ├── Настройки БД
│   ├── Параметры игры
│   └── UI стили
│
├── 📁 templates/                # HTML шаблоны
│   └── 📄 index.html            # Главная страница приложения
│       ├── Главное меню
│       ├── Игровое поле
│       ├── Панель персонажей
│       ├── Управление картой
│       └── Модальные окна
│
├── 📁 static/                   # Статические файлы
│   └── 📄 game.js               # Клиентская логика
│       ├── WebSocket слушатели
│       ├── Управление UI
│       ├── Рисование поля
│       ├── Canvas логика
│       └── REST запросы
│
├── 📁 uploads/                  # Загруженные файлы (создается автоматически)
│   ├── 📁 avatars/              # Аватарки персонажей
│   │   └── 📄 *.png             # Обрезанные в круг изображения
│   │
│   └── 📁 maps/                 # Карты поля
│       ├── 📄 map_*.png         # Загруженные карты
│       └── 📄 map_*_generated.png  # Сгенерированные карты
│
├── 📁 instance/                 # Flask конфиг
│   └── 📄 dnd_game.db           # SQLite база данных
│
├── 📄 requirements.txt          # Python зависимости
├── 📄 run.sh                    # Скрипт быстрого запуска
├── 📄 README.md                 # Основная документация
├── 📄 EXAMPLES.md               # Примеры использования
└── 📄 PROJECT_STRUCTURE.md      # Эта файл
```

## 📊 Поток данных

```
┌─────────────────────────────────────────────────────────────┐
│                    БРАУЗЕР (Клиент)                         │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ index.html                                          │   │
│  │ - Главное меню (создание/присоединение)            │   │
│  │ - Игровое поле (Canvas)                            │   │
│  │ - Список персонажей                                │   │
│  │ - Управление картой и параметрами                 │   │
│  └─────────────────────────────────────────────────────┘   │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ game.js                                             │   │
│  │ - WebSocket коммуникация (Socket.IO)               │   │
│  │ - Canvas рисование                                 │   │
│  │ - Управление событиями мыши                        │   │
│  │ - REST запросы (загрузка файлов)                   │   │
│  └─────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
                            ↓↑
                    ┌───────────────────┐
                    │  WebSocket (5001) │
                    │  Flask-SocketIO   │
                    └───────────────────┘
                            ↓↑
┌─────────────────────────────────────────────────────────────┐
│                    СЕРВЕР (Flask)                           │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ app.py                                              │   │
│  │ - REST API                                          │   │
│  │ - WebSocket обработчики                            │   │
│  │ - Логика синхронизации                             │   │
│  │ - Управление загрузками файлов                     │   │
│  └─────────────────────────────────────────────────────┘   │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ SQLAlchemy                                          │   │
│  │ - GameRoom (комнаты)                               │   │
│  │ - Character (персонажи)                            │   │
│  └─────────────────────────────────────────────────────┘   │
│  ┌─────────────────────────────────────────────────────┐   │
│  │ Pillow                                              │   │
│  │ - Обработка изображений                            │   │
│  │ - Создание круглых аватарок                        │   │
│  │ - Генерация карт                                   │   │
│  └─────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
                            ↓↑
                    ┌───────────────────┐
                    │  SQLite (dnd.db)  │
                    └───────────────────┘
```

## 🔄 Основные события WebSocket

### Client → Server

```
1. connect                  # Подключение клиента
2. join_game               # Присоединение к комнате
   ├─ room_id
   ├─ player_id
   └─ character_name

3. create_character        # Создание персонажа
   ├─ room_id
   ├─ name
   ├─ player_name
   ├─ level
   ├─ hp, max_hp
   ├─ ac
   ├─ avatar
   └─ stats {}

4. move_character          # Перемещение персонажа
   ├─ character_id
   ├─ room_id
   ├─ x, y
   └─ (координаты в клетках)

5. update_character_hp     # Обновление здоровья
   ├─ character_id
   ├─ room_id
   └─ hp

6. disconnect              # Отключение
```

### Server → Client

```
1. game_state              # Начальное состояние игры
   ├─ room_id
   ├─ room_name
   ├─ map
   └─ characters []

2. character_created       # Персонаж создан
   ├─ id, name
   ├─ avatar
   ├─ hp, max_hp
   ├─ level, ac
   └─ x, y

3. character_moved         # Персонаж переместился
   ├─ character_id
   ├─ x, y
   └─ (все видят в реал-тайм)

4. character_hp_updated    # Здоровье обновлено
   ├─ character_id
   ├─ hp, max_hp
   └─ (обновляется в реал-тайм)

5. player_joined           # Игрок присоединился
   ├─ message
   └─ players_count

6. player_left             # Игрок покинул
   └─ message

7. error                   # Ошибка
   └─ message
```

## 🌐 REST API Endpoints

```
POST   /create_room                  Создание новой комнаты
       → { room_id, room_code }

GET    /join_room/<room_id>          Проверка существования комнаты
       → { success, room_id, room_name }

POST   /upload_avatar                Загрузка аватарки
       → { success, avatar_path, avatar_url }

POST   /upload_map                   Загрузка карты
       → { success, map_path, map_url }

POST   /generate_map                 Генерирование карты
       → { success, map_path, map_url, grid_width, grid_height }

GET    /uploads/<category>/<file>    Скачивание загруженного файла
       → (файл или 404)
```

## 💾 Модели базы данных

### GameRoom
```python
id          : String(6)      # Уникальный код комнаты
name        : String(100)    # Имя кампании
dm_id       : String(50)     # ID мастера
map_data    : String(500)    # Путь к карте
created_at  : DateTime       # Время создания
characters  : [Character]    # Список персонажей
```

### Character
```python
id          : String(50)     # Уникальный ID персонажа
room_id     : String(6) FK   # Комната
name        : String(100)    # Имя персонажа
player_name : String(100)    # Имя игрока
level       : Integer        # Уровень (1-20)
hp          : Integer        # Текущее здоровье
max_hp      : Integer        # Максимальное здоровье
ac          : Integer        # Класс доспехов
avatar      : String(200)    # Путь к аватарке
x           : Integer        # X координата
y           : Integer        # Y координата
stats       : JSON           # Характеристики {STR, DEX, CON, INT, WIS, CHA}
created_at  : DateTime       # Время создания
```

## 🔐 Безопасность

- ✅ CORS включен для WebSocket
- ✅ Валидация размера файлов (50MB максимум)
- ✅ Валидация формата изображений
- ✅ Уникальные коды комнат
- ✅ SQLAlchemy защита от SQL инъекций
- ⚠️ Для production нужна аутентификация и HTTPS

## 📈 Масштабируемость

Текущие ограничения:

```
- Одна комната: ~20 персонажей максимум
- Одновременно: ~100 соединений на сервер
- Файлы: 50MB максимум
- Сетка: 5x5 до 30x30 клеток
```

Для увеличения:
- Используйте Redis для session management
- Используйте Gunicorn вместо встроенного сервера
- Кэшируйте изображения (CloudFlare/CDN)
- Распределите на несколько серверов

## 🚀 Развертывание

### Production

```bash
# 1. Установите gunicorn
pip install gunicorn

# 2. Запустите с gunicorn
gunicorn --worker-class eventlet -w 1 --bind 0.0.0.0:5001 app:app

# 3. Используйте Nginx как reverse proxy
# 4. Настройте SSL сертификаты
# 5. Измените SECRET_KEY в config.py
```

### Docker (опционально)

```dockerfile
FROM python:3.9
WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY . .
CMD ["python", "app.py"]
```

---

**Проект готов к использованию! 🎲**
