from datetime import datetime
import json
import os
import secrets

from flask import Flask, jsonify, render_template, request, send_file
from flask_socketio import SocketIO, emit, join_room
from flask_sqlalchemy import SQLAlchemy
from PIL import Image, ImageDraw
from sqlalchemy import inspect, text

app = Flask(__name__)
app.config["SECRET_KEY"] = "dnd_secret_key_2024"
app.config["SQLALCHEMY_DATABASE_URI"] = "sqlite:///dnd_game.db"
app.config["UPLOAD_FOLDER"] = os.path.join(app.root_path, "uploads")
app.config["MAX_CONTENT_LENGTH"] = 50 * 1024 * 1024

db = SQLAlchemy(app)
socketio = SocketIO(app, cors_allowed_origins="*")

os.makedirs(app.config["UPLOAD_FOLDER"], exist_ok=True)
os.makedirs(os.path.join(app.config["UPLOAD_FOLDER"], "maps"), exist_ok=True)
os.makedirs(os.path.join(app.config["UPLOAD_FOLDER"], "avatars"), exist_ok=True)

DEFAULT_GRID_WIDTH = 12
DEFAULT_GRID_HEIGHT = 12
CELL_SIZE = 64
MAX_GRID_SIZE = 40
MAX_NAME_LENGTH = 100

connected_players = {}

TEMPLATE_THEMES = {
    "tavern": {
        "name": "Таверна",
        "background": (191, 155, 96),
        "grid": (95, 64, 34),
        "features": [
            {"kind": "rect", "x": 1, "y": 1, "w": 3, "h": 2, "fill": (108, 72, 41)},
            {"kind": "rect", "x": 6, "y": 1, "w": 4, "h": 1, "fill": (108, 72, 41)},
            {"kind": "rect", "x": 5, "y": 5, "w": 2, "h": 4, "fill": (140, 88, 44)},
            {"kind": "rect", "x": 8, "y": 7, "w": 2, "h": 2, "fill": (108, 72, 41)},
        ],
    },
    "forest": {
        "name": "Лесная поляна",
        "background": (135, 176, 98),
        "grid": (64, 111, 52),
        "features": [
            {"kind": "circle", "x": 2, "y": 2, "r": 1, "fill": (49, 92, 43)},
            {"kind": "circle", "x": 8, "y": 3, "r": 1, "fill": (49, 92, 43)},
            {"kind": "circle", "x": 4, "y": 7, "r": 1, "fill": (49, 92, 43)},
            {"kind": "rect", "x": 6, "y": 8, "w": 3, "h": 1, "fill": (96, 136, 74)},
        ],
    },
    "dungeon": {
        "name": "Подземелье",
        "background": (92, 93, 98),
        "grid": (48, 49, 52),
        "features": [
            {"kind": "rect", "x": 1, "y": 1, "w": 9, "h": 1, "fill": (58, 59, 64)},
            {"kind": "rect", "x": 1, "y": 9, "w": 9, "h": 1, "fill": (58, 59, 64)},
            {"kind": "rect", "x": 1, "y": 2, "w": 1, "h": 7, "fill": (58, 59, 64)},
            {"kind": "rect", "x": 9, "y": 2, "w": 1, "h": 7, "fill": (58, 59, 64)},
            {"kind": "rect", "x": 4, "y": 4, "w": 2, "h": 2, "fill": (120, 72, 40)},
        ],
    },
}

DRAW_TILE_TYPES = {
    "floor": {"fill": (218, 206, 176, 180)},
    "wall": {"fill": (70, 70, 76, 220)},
    "water": {"fill": (59, 128, 189, 180)},
    "grass": {"fill": (91, 153, 84, 180)},
    "lava": {"fill": (209, 90, 35, 185)},
    "erase": None,
}


class GameRoom(db.Model):
    id = db.Column(db.String(6), primary_key=True)
    name = db.Column(db.String(MAX_NAME_LENGTH), nullable=False)
    dm_id = db.Column(db.String(50), nullable=False)
    map_data = db.Column(db.String(500))
    grid_width = db.Column(db.Integer, default=DEFAULT_GRID_WIDTH)
    grid_height = db.Column(db.Integer, default=DEFAULT_GRID_HEIGHT)
    map_overlay = db.Column(db.Text, default="{}")
    active_location_id = db.Column(db.String(50))
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    characters = db.relationship("Character", backref="room", lazy=True, cascade="all, delete-orphan")


class Character(db.Model):
    id = db.Column(db.String(50), primary_key=True)
    room_id = db.Column(db.String(6), db.ForeignKey("game_room.id"), nullable=False)
    owner_id = db.Column(db.String(80))
    source_saved_character_id = db.Column(db.String(50))
    name = db.Column(db.String(MAX_NAME_LENGTH), nullable=False)
    player_name = db.Column(db.String(MAX_NAME_LENGTH), nullable=False)
    race_name = db.Column(db.String(MAX_NAME_LENGTH))
    class_name = db.Column(db.String(MAX_NAME_LENGTH))
    background_name = db.Column(db.String(MAX_NAME_LENGTH))
    level = db.Column(db.Integer, default=1)
    hp = db.Column(db.Integer, default=10)
    max_hp = db.Column(db.Integer, default=10)
    ac = db.Column(db.Integer, default=10)
    speed = db.Column(db.Integer, default=30)
    avatar = db.Column(db.String(200))
    x = db.Column(db.Integer, default=0)
    y = db.Column(db.Integer, default=0)
    stats = db.Column(db.JSON, default={})
    notes = db.Column(db.Text)
    equipment = db.Column(db.Text)
    spells = db.Column(db.Text)
    is_npc = db.Column(db.Boolean, default=False)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)


class SavedCharacter(db.Model):
    id = db.Column(db.String(50), primary_key=True)
    owner_id = db.Column(db.String(80), nullable=False, index=True)
    name = db.Column(db.String(MAX_NAME_LENGTH), nullable=False)
    race_name = db.Column(db.String(MAX_NAME_LENGTH))
    class_name = db.Column(db.String(MAX_NAME_LENGTH))
    background_name = db.Column(db.String(MAX_NAME_LENGTH))
    level = db.Column(db.Integer, default=1)
    hp = db.Column(db.Integer, default=10)
    max_hp = db.Column(db.Integer, default=10)
    ac = db.Column(db.Integer, default=10)
    speed = db.Column(db.Integer, default=30)
    avatar = db.Column(db.String(200))
    stats = db.Column(db.JSON, default={})
    notes = db.Column(db.Text)
    equipment = db.Column(db.Text)
    spells = db.Column(db.Text)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    updated_at = db.Column(db.DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class CampaignLocation(db.Model):
    id = db.Column(db.String(50), primary_key=True)
    room_id = db.Column(db.String(6), db.ForeignKey("game_room.id"), nullable=False, index=True)
    name = db.Column(db.String(MAX_NAME_LENGTH), nullable=False)
    kind = db.Column(db.String(20), nullable=False, default="city")
    external_url = db.Column(db.Text, nullable=False)
    notes = db.Column(db.Text)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    updated_at = db.Column(db.DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


def default_stats():
    return {
        "strength": 10,
        "dexterity": 10,
        "constitution": 10,
        "intelligence": 10,
        "wisdom": 10,
        "charisma": 10,
    }


def safe_int(value, default, min_value=None, max_value=None):
    try:
        result = int(value)
    except (TypeError, ValueError):
        result = default
    if min_value is not None:
        result = max(min_value, result)
    if max_value is not None:
        result = min(max_value, result)
    return result


def clamp_grid_value(value, fallback):
    return safe_int(value, fallback, 5, MAX_GRID_SIZE)


def clean_text(value, fallback="", max_length=MAX_NAME_LENGTH):
    value = (value or fallback or "").strip()
    return value[:max_length]


def clean_long_text(value):
    return (value or "").strip()[:6000]


def normalize_overlay(raw_overlay):
    if not raw_overlay:
        return {}
    if isinstance(raw_overlay, dict):
        return raw_overlay
    try:
        overlay = json.loads(raw_overlay)
    except (TypeError, ValueError):
        return {}
    return overlay if isinstance(overlay, dict) else {}


def normalize_stats(raw_stats):
    base = default_stats()
    if not isinstance(raw_stats, dict):
        return base
    for key in base:
        base[key] = safe_int(raw_stats.get(key), base[key], 1, 30)
    return base


def get_room_players(room_id):
    return connected_players.setdefault(room_id, {})


def get_current_membership(room_id=None):
    for current_room_id, players in connected_players.items():
        if request.sid in players and (room_id is None or current_room_id == room_id):
            return current_room_id, players[request.sid]
    return None, None


def serialize_character(character):
    return {
        "id": character.id,
        "owner_id": character.owner_id,
        "source_saved_character_id": character.source_saved_character_id,
        "name": character.name,
        "player_name": character.player_name,
        "race_name": character.race_name,
        "class_name": character.class_name,
        "background_name": character.background_name,
        "avatar": character.avatar,
        "hp": character.hp,
        "max_hp": character.max_hp,
        "ac": character.ac,
        "speed": character.speed,
        "x": character.x,
        "y": character.y,
        "level": character.level,
        "stats": character.stats or default_stats(),
        "notes": character.notes or "",
        "equipment": character.equipment or "",
        "spells": character.spells or "",
        "is_npc": bool(character.is_npc),
    }


def serialize_saved_character(character):
    return {
        "id": character.id,
        "owner_id": character.owner_id,
        "name": character.name,
        "race_name": character.race_name or "",
        "class_name": character.class_name or "",
        "background_name": character.background_name or "",
        "level": character.level,
        "hp": character.hp,
        "max_hp": character.max_hp,
        "ac": character.ac,
        "speed": character.speed,
        "avatar": character.avatar,
        "stats": character.stats or default_stats(),
        "notes": character.notes or "",
        "equipment": character.equipment or "",
        "spells": character.spells or "",
        "updated_at": character.updated_at.isoformat() if character.updated_at else None,
    }


def serialize_players(room_id):
    players = get_room_players(room_id)
    return [
        {
            "player_id": info["player_id"],
            "player_name": info["player_name"],
            "role": info["role"],
            "character_id": info.get("character_id"),
        }
        for info in players.values()
    ]


def serialize_campaign_location(location):
    return {
        "id": location.id,
        "room_id": location.room_id,
        "name": location.name,
        "kind": location.kind,
        "external_url": location.external_url,
        "notes": location.notes or "",
        "updated_at": location.updated_at.isoformat() if location.updated_at else None,
    }


def build_room_state(room_id):
    room = GameRoom.query.get(room_id)
    if not room:
        return None
    locations = CampaignLocation.query.filter_by(room_id=room_id).order_by(CampaignLocation.updated_at.desc()).all()
    active_location = CampaignLocation.query.get(room.active_location_id) if room.active_location_id else None
    return {
        "room_id": room.id,
        "room_name": room.name,
        "map": room.map_data,
        "grid_width": room.grid_width or DEFAULT_GRID_WIDTH,
        "grid_height": room.grid_height or DEFAULT_GRID_HEIGHT,
        "map_overlay": normalize_overlay(room.map_overlay),
        "characters": [serialize_character(character) for character in Character.query.filter_by(room_id=room_id).all()],
        "players": serialize_players(room_id),
        "campaign_locations": [serialize_campaign_location(location) for location in locations],
        "active_location": serialize_campaign_location(active_location) if active_location else None,
    }


def broadcast_room_state(room_id, include_message=None):
    payload = build_room_state(room_id)
    if not payload:
        return
    if include_message:
        payload["message"] = include_message
    socketio.emit("game_state", payload, room=room_id)


def create_template_map(room_id, template_name, width, height):
    width = clamp_grid_value(width, DEFAULT_GRID_WIDTH)
    height = clamp_grid_value(height, DEFAULT_GRID_HEIGHT)
    theme = TEMPLATE_THEMES.get(template_name, TEMPLATE_THEMES["tavern"])

    img = Image.new("RGB", (width * CELL_SIZE, height * CELL_SIZE), theme["background"])
    draw = ImageDraw.Draw(img)

    for feature in theme["features"]:
        fill = tuple(feature["fill"])
        if feature["kind"] == "rect":
            x0 = feature["x"] * CELL_SIZE
            y0 = feature["y"] * CELL_SIZE
            x1 = x0 + feature["w"] * CELL_SIZE
            y1 = y0 + feature["h"] * CELL_SIZE
            draw.rounded_rectangle([x0, y0, x1, y1], radius=12, fill=fill)
        elif feature["kind"] == "circle":
            x0 = (feature["x"] - feature["r"] + 0.15) * CELL_SIZE
            y0 = (feature["y"] - feature["r"] + 0.15) * CELL_SIZE
            x1 = (feature["x"] + feature["r"] + 0.85) * CELL_SIZE
            y1 = (feature["y"] + feature["r"] + 0.85) * CELL_SIZE
            draw.ellipse([x0, y0, x1, y1], fill=fill)

    for x in range(width + 1):
        px = x * CELL_SIZE
        draw.line([(px, 0), (px, height * CELL_SIZE)], fill=theme["grid"], width=1)
    for y in range(height + 1):
        py = y * CELL_SIZE
        draw.line([(0, py), (width * CELL_SIZE, py)], fill=theme["grid"], width=1)

    filename = f"map_{room_id}_{template_name}.png"
    filepath = os.path.join(app.config["UPLOAD_FOLDER"], "maps", filename)
    img.save(filepath)
    return filename


def build_character_from_payload(room_id, owner_id, player_name, payload, is_npc=False, source_saved_character_id=None):
    room = GameRoom.query.get(room_id)
    width = room.grid_width or DEFAULT_GRID_WIDTH
    height = room.grid_height or DEFAULT_GRID_HEIGHT
    character = Character(
        id=secrets.token_hex(8),
        room_id=room_id,
        owner_id=owner_id,
        source_saved_character_id=source_saved_character_id,
        name=clean_text(payload.get("name"), "Безымянный"),
        player_name=clean_text(player_name, "Игрок"),
        race_name=clean_text(payload.get("race_name")),
        class_name=clean_text(payload.get("class_name")),
        background_name=clean_text(payload.get("background_name")),
        level=safe_int(payload.get("level"), 1, 1, 20),
        hp=safe_int(payload.get("hp"), 10, 1, 999),
        max_hp=safe_int(payload.get("max_hp", payload.get("hp")), 10, 1, 999),
        ac=safe_int(payload.get("ac"), 10, 1, 50),
        speed=safe_int(payload.get("speed"), 30, 0, 120),
        avatar=payload.get("avatar"),
        x=safe_int(payload.get("x"), 0, 0, width - 1),
        y=safe_int(payload.get("y"), 0, 0, height - 1),
        stats=normalize_stats(payload.get("stats")),
        notes=clean_long_text(payload.get("notes")),
        equipment=clean_long_text(payload.get("equipment")),
        spells=clean_long_text(payload.get("spells")),
        is_npc=bool(is_npc),
    )
    character.hp = min(character.hp, character.max_hp)
    return character


def clone_saved_character_to_room(saved_character, room_id, player_name, owner_id):
    payload = serialize_saved_character(saved_character)
    return build_character_from_payload(
        room_id=room_id,
        owner_id=owner_id,
        player_name=player_name,
        payload=payload,
        is_npc=False,
        source_saved_character_id=saved_character.id,
    )


def emit_map_changed(room_id, filename, width, height):
    socketio.emit(
        "map_changed",
        {
            "map": filename,
            "map_url": f"/uploads/maps/{filename}",
            "grid_width": width,
            "grid_height": height,
            "map_overlay": {},
        },
        room=room_id,
    )


def save_avatar_file(file_storage):
    filename = secrets.token_hex(8) + "_" + file_storage.filename
    filepath = os.path.join(app.config["UPLOAD_FOLDER"], "avatars", filename)

    img = Image.open(file_storage.stream).convert("RGBA")
    img.thumbnail((200, 200), Image.Resampling.LANCZOS)

    size = img.size
    mask = Image.new("L", size, 0)
    mask_draw = ImageDraw.Draw(mask)
    mask_draw.ellipse([0, 0, size[0], size[1]], fill=255)
    img.putalpha(mask)
    img.save(filepath)
    return filename


def ensure_schema():
    inspector = inspect(db.engine)

    if "game_room" in inspector.get_table_names():
        room_columns = {column["name"] for column in inspector.get_columns("game_room")}
        if "grid_width" not in room_columns:
            db.session.execute(text(f"ALTER TABLE game_room ADD COLUMN grid_width INTEGER DEFAULT {DEFAULT_GRID_WIDTH}"))
        if "grid_height" not in room_columns:
            db.session.execute(text(f"ALTER TABLE game_room ADD COLUMN grid_height INTEGER DEFAULT {DEFAULT_GRID_HEIGHT}"))
        if "map_overlay" not in room_columns:
            db.session.execute(text("ALTER TABLE game_room ADD COLUMN map_overlay TEXT DEFAULT '{}'"))
        if "active_location_id" not in room_columns:
            db.session.execute(text("ALTER TABLE game_room ADD COLUMN active_location_id VARCHAR(50)"))

    if "character" in inspector.get_table_names():
        character_columns = {column["name"] for column in inspector.get_columns("character")}
        migrations = {
            "owner_id": "ALTER TABLE character ADD COLUMN owner_id VARCHAR(80)",
            "source_saved_character_id": "ALTER TABLE character ADD COLUMN source_saved_character_id VARCHAR(50)",
            "race_name": "ALTER TABLE character ADD COLUMN race_name VARCHAR(100)",
            "class_name": "ALTER TABLE character ADD COLUMN class_name VARCHAR(100)",
            "background_name": "ALTER TABLE character ADD COLUMN background_name VARCHAR(100)",
            "speed": "ALTER TABLE character ADD COLUMN speed INTEGER DEFAULT 30",
            "notes": "ALTER TABLE character ADD COLUMN notes TEXT",
            "equipment": "ALTER TABLE character ADD COLUMN equipment TEXT",
            "spells": "ALTER TABLE character ADD COLUMN spells TEXT",
            "is_npc": "ALTER TABLE character ADD COLUMN is_npc BOOLEAN DEFAULT 0",
        }
        for name, sql in migrations.items():
            if name not in character_columns:
                db.session.execute(text(sql))

    if "saved_character" in inspector.get_table_names():
        saved_columns = {column["name"] for column in inspector.get_columns("saved_character")}
        saved_migrations = {
            "race_name": "ALTER TABLE saved_character ADD COLUMN race_name VARCHAR(100)",
            "class_name": "ALTER TABLE saved_character ADD COLUMN class_name VARCHAR(100)",
            "background_name": "ALTER TABLE saved_character ADD COLUMN background_name VARCHAR(100)",
            "speed": "ALTER TABLE saved_character ADD COLUMN speed INTEGER DEFAULT 30",
            "notes": "ALTER TABLE saved_character ADD COLUMN notes TEXT",
            "equipment": "ALTER TABLE saved_character ADD COLUMN equipment TEXT",
            "spells": "ALTER TABLE saved_character ADD COLUMN spells TEXT",
            "updated_at": "ALTER TABLE saved_character ADD COLUMN updated_at DATETIME",
        }
        for name, sql in saved_migrations.items():
            if name not in saved_columns:
                db.session.execute(text(sql))

    if "campaign_location" in inspector.get_table_names():
        location_columns = {column["name"] for column in inspector.get_columns("campaign_location")}
        location_migrations = {
            "notes": "ALTER TABLE campaign_location ADD COLUMN notes TEXT",
            "updated_at": "ALTER TABLE campaign_location ADD COLUMN updated_at DATETIME",
        }
        for name, sql in location_migrations.items():
            if name not in location_columns:
                db.session.execute(text(sql))

    db.session.commit()


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/create_room", methods=["POST"])
def create_room():
    data = request.json or {}
    room_id = secrets.token_hex(3)
    width = clamp_grid_value(data.get("grid_width"), DEFAULT_GRID_WIDTH)
    height = clamp_grid_value(data.get("grid_height"), DEFAULT_GRID_HEIGHT)
    template_name = data.get("template", "tavern")
    dm_secret = "dm_" + secrets.token_hex(12)

    room = GameRoom(
        id=room_id,
        name=clean_text(data.get("name"), f"DnD Game {room_id}"),
        dm_id=dm_secret,
        grid_width=width,
        grid_height=height,
        map_overlay="{}",
    )
    db.session.add(room)
    db.session.commit()

    room.map_data = create_template_map(room.id, template_name, width, height)
    db.session.commit()

    return jsonify(
        {
            "success": True,
            "room_id": room_id,
            "room_code": room_id.upper(),
            "dm_secret": dm_secret,
            "map_url": f"/uploads/maps/{room.map_data}",
            "template": template_name,
            "grid_width": width,
            "grid_height": height,
        }
    )


@app.route("/join_room/<room_id>", methods=["GET"])
def join_room_page(room_id):
    room = GameRoom.query.filter_by(id=room_id.lower()).first()
    if not room:
        return jsonify({"success": False, "message": "Комната не найдена"}), 404
    return jsonify(
        {
            "success": True,
            "room_id": room.id,
            "room_name": room.name,
            "grid_width": room.grid_width or DEFAULT_GRID_WIDTH,
            "grid_height": room.grid_height or DEFAULT_GRID_HEIGHT,
        }
    )


@app.route("/room_templates", methods=["GET"])
def room_templates():
    return jsonify(
        {
            "success": True,
            "templates": [{"id": template_id, "name": template["name"]} for template_id, template in TEMPLATE_THEMES.items()],
        }
    )


@app.route("/saved_characters", methods=["GET"])
def saved_characters():
    player_id = clean_text(request.args.get("player_id"), max_length=80)
    if not player_id:
        return jsonify({"success": False, "message": "Не указан player_id"}), 400
    characters = SavedCharacter.query.filter_by(owner_id=player_id).order_by(SavedCharacter.updated_at.desc()).all()
    return jsonify({"success": True, "characters": [serialize_saved_character(character) for character in characters]})


@app.route("/saved_characters", methods=["POST"])
def save_saved_character():
    data = request.json or {}
    player_id = clean_text(data.get("player_id"), max_length=80)
    if not player_id:
        return jsonify({"success": False, "message": "Не указан player_id"}), 400

    character_id = clean_text(data.get("id"), max_length=50)
    character = None
    if character_id:
        character = SavedCharacter.query.get(character_id)
        if not character or character.owner_id != player_id:
            return jsonify({"success": False, "message": "Персонаж не найден"}), 404

    payload = {
        "name": clean_text(data.get("name"), "Безымянный"),
        "race_name": clean_text(data.get("race_name")),
        "class_name": clean_text(data.get("class_name")),
        "background_name": clean_text(data.get("background_name")),
        "level": safe_int(data.get("level"), 1, 1, 20),
        "hp": safe_int(data.get("hp"), 10, 1, 999),
        "max_hp": safe_int(data.get("max_hp", data.get("hp")), 10, 1, 999),
        "ac": safe_int(data.get("ac"), 10, 1, 50),
        "speed": safe_int(data.get("speed"), 30, 0, 120),
        "avatar": data.get("avatar"),
        "stats": normalize_stats(data.get("stats")),
        "notes": clean_long_text(data.get("notes")),
        "equipment": clean_long_text(data.get("equipment")),
        "spells": clean_long_text(data.get("spells")),
    }
    payload["hp"] = min(payload["hp"], payload["max_hp"])

    if not character:
        character = SavedCharacter(id=secrets.token_hex(8), owner_id=player_id)
        db.session.add(character)

    character.name = payload["name"]
    character.race_name = payload["race_name"]
    character.class_name = payload["class_name"]
    character.background_name = payload["background_name"]
    character.level = payload["level"]
    character.hp = payload["hp"]
    character.max_hp = payload["max_hp"]
    character.ac = payload["ac"]
    character.speed = payload["speed"]
    character.avatar = payload["avatar"]
    character.stats = payload["stats"]
    character.notes = payload["notes"]
    character.equipment = payload["equipment"]
    character.spells = payload["spells"]
    character.updated_at = datetime.utcnow()
    db.session.commit()

    return jsonify({"success": True, "character": serialize_saved_character(character)})


@app.route("/saved_characters/<character_id>", methods=["DELETE"])
def delete_saved_character(character_id):
    player_id = clean_text(request.args.get("player_id"), max_length=80)
    character = SavedCharacter.query.get(character_id)
    if not character or character.owner_id != player_id:
        return jsonify({"success": False, "message": "Персонаж не найден"}), 404
    db.session.delete(character)
    db.session.commit()
    return jsonify({"success": True})


@app.route("/campaign_locations/<room_id>", methods=["GET"])
def campaign_locations(room_id):
    room = GameRoom.query.get((room_id or "").lower())
    if not room:
        return jsonify({"success": False, "message": "Комната не найдена"}), 404
    locations = CampaignLocation.query.filter_by(room_id=room.id).order_by(CampaignLocation.updated_at.desc()).all()
    active_location = CampaignLocation.query.get(room.active_location_id) if room.active_location_id else None
    return jsonify(
        {
            "success": True,
            "locations": [serialize_campaign_location(location) for location in locations],
            "active_location": serialize_campaign_location(active_location) if active_location else None,
        }
    )


@app.route("/campaign_locations", methods=["POST"])
def save_campaign_location():
    data = request.json or {}
    room_id = (data.get("room_id") or "").lower()
    dm_secret = data.get("dm_secret")
    room = GameRoom.query.get(room_id)
    if not room:
        return jsonify({"success": False, "message": "Комната не найдена"}), 404
    if dm_secret != room.dm_id:
        return jsonify({"success": False, "message": "Только мастер может сохранять городские карты"}), 403

    location_id = clean_text(data.get("id"), max_length=50)
    location = CampaignLocation.query.get(location_id) if location_id else None
    if location and location.room_id != room_id:
        return jsonify({"success": False, "message": "Локация не найдена"}), 404

    kind = clean_text(data.get("kind"), "city", max_length=20).lower()
    if kind not in {"city", "village"}:
        kind = "city"

    external_url = clean_text(data.get("external_url"), max_length=3000)
    if not external_url.startswith("https://watabou.github.io/"):
        return jsonify({"success": False, "message": "Нужна ссылка на watabou.github.io"}), 400

    if not location:
        location = CampaignLocation(id=secrets.token_hex(8), room_id=room_id)
        db.session.add(location)

    location.name = clean_text(data.get("name"), "Локация")
    location.kind = kind
    location.external_url = external_url
    location.notes = clean_long_text(data.get("notes"))
    location.updated_at = datetime.utcnow()
    db.session.commit()

    if data.get("make_active") or not room.active_location_id:
        room.active_location_id = location.id
        db.session.commit()

    broadcast_room_state(room_id, include_message=f"Сохранена локация кампании: {location.name}")
    return jsonify({"success": True, "location": serialize_campaign_location(location), "active_location_id": room.active_location_id})


@app.route("/campaign_locations/<location_id>/activate", methods=["POST"])
def activate_campaign_location(location_id):
    data = request.json or {}
    room_id = (data.get("room_id") or "").lower()
    dm_secret = data.get("dm_secret")
    room = GameRoom.query.get(room_id)
    location = CampaignLocation.query.get(location_id)
    if not room or not location or location.room_id != room_id:
        return jsonify({"success": False, "message": "Локация не найдена"}), 404
    if dm_secret != room.dm_id:
        return jsonify({"success": False, "message": "Только мастер может переключать локации"}), 403

    room.active_location_id = location.id
    db.session.commit()
    broadcast_room_state(room_id, include_message=f"Активная локация: {location.name}")
    return jsonify({"success": True, "active_location": serialize_campaign_location(location)})


@app.route("/campaign_locations/<location_id>", methods=["DELETE"])
def delete_campaign_location(location_id):
    room_id = (request.args.get("room_id") or "").lower()
    dm_secret = request.args.get("dm_secret")
    room = GameRoom.query.get(room_id)
    location = CampaignLocation.query.get(location_id)
    if not room or not location or location.room_id != room_id:
        return jsonify({"success": False, "message": "Локация не найдена"}), 404
    if dm_secret != room.dm_id:
        return jsonify({"success": False, "message": "Только мастер может удалять локации"}), 403

    was_active = room.active_location_id == location.id
    db.session.delete(location)
    db.session.commit()

    if was_active:
        next_location = CampaignLocation.query.filter_by(room_id=room_id).order_by(CampaignLocation.updated_at.desc()).first()
        room.active_location_id = next_location.id if next_location else None
        db.session.commit()

    broadcast_room_state(room_id, include_message="Локация кампании удалена")
    return jsonify({"success": True, "active_location_id": room.active_location_id})


@app.route("/upload_avatar", methods=["POST"])
def upload_avatar():
    if "file" not in request.files:
        return jsonify({"success": False, "message": "Файл не найден"}), 400
    file = request.files["file"]
    if file.filename == "":
        return jsonify({"success": False, "message": "Файл не выбран"}), 400
    if not file.filename.lower().endswith(("png", "jpg", "jpeg", "gif", "webp")):
        return jsonify({"success": False, "message": "Поддерживаются PNG, JPG, GIF, WEBP"}), 400
    filename = save_avatar_file(file)
    return jsonify({"success": True, "avatar_path": filename, "avatar_url": f"/uploads/avatars/{filename}"})


@app.route("/upload_map", methods=["POST"])
def upload_map():
    if "file" not in request.files:
        return jsonify({"success": False, "message": "Файл не найден"}), 400
    room_id = (request.form.get("room_id") or "").lower()
    dm_secret = request.form.get("dm_secret")
    room = GameRoom.query.get(room_id)
    if not room:
        return jsonify({"success": False, "message": "Комната не найдена"}), 400
    if dm_secret != room.dm_id:
        return jsonify({"success": False, "message": "Только мастер может менять карту"}), 403

    width = clamp_grid_value(request.form.get("grid_width"), room.grid_width or DEFAULT_GRID_WIDTH)
    height = clamp_grid_value(request.form.get("grid_height"), room.grid_height or DEFAULT_GRID_HEIGHT)
    file = request.files["file"]
    filename = f"map_{room_id}_{secrets.token_hex(4)}.png"
    filepath = os.path.join(app.config["UPLOAD_FOLDER"], "maps", filename)
    file.save(filepath)

    room.map_data = filename
    room.grid_width = width
    room.grid_height = height
    room.map_overlay = "{}"
    db.session.commit()

    emit_map_changed(room_id, filename, width, height)
    broadcast_room_state(room_id, include_message="Мастер загрузил новую карту")
    return jsonify({"success": True, "map_url": f"/uploads/maps/{filename}", "grid_width": width, "grid_height": height})


@app.route("/generate_map", methods=["POST"])
def generate_map():
    data = request.json or {}
    room_id = (data.get("room_id") or "").lower()
    dm_secret = data.get("dm_secret")
    template_name = data.get("template", "tavern")
    room = GameRoom.query.get(room_id)
    if not room:
        return jsonify({"success": False, "message": "Комната не найдена"}), 404
    if dm_secret != room.dm_id:
        return jsonify({"success": False, "message": "Только мастер может менять карту"}), 403

    width = clamp_grid_value(data.get("width"), room.grid_width or DEFAULT_GRID_WIDTH)
    height = clamp_grid_value(data.get("height"), room.grid_height or DEFAULT_GRID_HEIGHT)
    filename = create_template_map(room_id, template_name, width, height)
    room.map_data = filename
    room.grid_width = width
    room.grid_height = height
    room.map_overlay = "{}"
    db.session.commit()

    emit_map_changed(room_id, filename, width, height)
    template_label = TEMPLATE_THEMES.get(template_name, TEMPLATE_THEMES["tavern"])["name"]
    broadcast_room_state(room_id, include_message=f"Мастер выбрал шаблон карты: {template_label}")
    return jsonify({"success": True, "map_url": f"/uploads/maps/{filename}", "grid_width": width, "grid_height": height})


@app.route("/uploads/<category>/<filename>")
def serve_file(category, filename):
    try:
        return send_file(os.path.join(app.config["UPLOAD_FOLDER"], category, filename))
    except Exception:
        return jsonify({"error": "File not found"}), 404


@socketio.on("connect")
def handle_connect():
    print(f"Клиент подключился: {request.sid}")


@socketio.on("join_game")
def on_join_game(data):
    data = data or {}
    room_id = (data.get("room_id") or "").lower()
    player_id = clean_text(data.get("player_id"), max_length=80)
    player_name = clean_text(data.get("player_name"), "Игрок")
    dm_secret = data.get("dm_secret")
    saved_character_id = clean_text(data.get("saved_character_id"), max_length=50)

    room = GameRoom.query.get(room_id)
    if not room:
        emit("error", {"message": "Комната не найдена"})
        return
    if not player_id:
        emit("error", {"message": "Не удалось определить игрока"})
        return

    role = "dm" if dm_secret == room.dm_id else "player"
    join_room(room_id)
    players = get_room_players(room_id)
    players[request.sid] = {"player_id": player_id, "player_name": player_name, "role": role, "character_id": None}

    existing_character = Character.query.filter_by(room_id=room_id, owner_id=player_id).first()
    if existing_character:
        players[request.sid]["character_id"] = existing_character.id
    elif role != "dm" and saved_character_id:
        saved_character = SavedCharacter.query.get(saved_character_id)
        if saved_character and saved_character.owner_id == player_id:
            new_character = clone_saved_character_to_room(saved_character, room_id, player_name, player_id)
            db.session.add(new_character)
            db.session.commit()
            players[request.sid]["character_id"] = new_character.id

    emit(
        "player_joined",
        {
            "message": f"{player_name} присоединился к игре",
            "players_count": len(players),
            "players": serialize_players(room_id),
        },
        room=room_id,
    )

    payload = build_room_state(room_id)
    payload["current_player_id"] = player_id
    payload["role"] = role
    payload["owned_character_id"] = players[request.sid].get("character_id")
    emit("game_state", payload)
    broadcast_room_state(room_id)


@socketio.on("create_character")
def on_create_character(data):
    data = data or {}
    room_id = (data.get("room_id") or "").lower()
    room = GameRoom.query.get(room_id)
    _, member = get_current_membership(room_id)
    if not room or not member:
        emit("error", {"message": "Сначала подключитесь к комнате"})
        return

    role = member["role"]
    player_name = clean_text(data.get("player_name"), member["player_name"])
    owner_id = None if role == "dm" else member["player_id"]
    is_npc = bool(data.get("is_npc")) and role == "dm"
    saved_character_id = clean_text(data.get("saved_character_id"), max_length=50)

    if role != "dm":
        existing_character = Character.query.filter_by(room_id=room_id, owner_id=member["player_id"]).first()
        if existing_character:
            emit("error", {"message": "У игрока уже есть персонаж в этой комнате"})
            return

    if saved_character_id and role != "dm":
        saved_character = SavedCharacter.query.get(saved_character_id)
        if not saved_character or saved_character.owner_id != member["player_id"]:
            emit("error", {"message": "Сохраненный персонаж не найден"})
            return
        character = clone_saved_character_to_room(saved_character, room_id, player_name, member["player_id"])
    else:
        character = build_character_from_payload(
            room_id=room_id,
            owner_id=owner_id,
            player_name=player_name,
            payload=data,
            is_npc=is_npc,
            source_saved_character_id=None,
        )

    db.session.add(character)
    db.session.commit()

    if role != "dm":
        member["character_id"] = character.id

    emit("character_created", serialize_character(character), room=room_id)
    broadcast_room_state(room_id)


@socketio.on("move_character")
def on_move_character(data):
    data = data or {}
    room_id = (data.get("room_id") or "").lower()
    room = GameRoom.query.get(room_id)
    _, member = get_current_membership(room_id)
    if not room or not member:
        emit("error", {"message": "Комната не найдена"})
        return

    character = Character.query.get(data.get("character_id"))
    if not character or character.room_id != room_id:
        emit("error", {"message": "Персонаж не найден"})
        return

    is_owner = character.owner_id and character.owner_id == member["player_id"]
    if not is_owner and member["role"] != "dm":
        emit("error", {"message": "Можно двигать только своего персонажа"})
        return

    character.x = safe_int(data.get("x"), character.x, 0, (room.grid_width or DEFAULT_GRID_WIDTH) - 1)
    character.y = safe_int(data.get("y"), character.y, 0, (room.grid_height or DEFAULT_GRID_HEIGHT) - 1)
    db.session.commit()
    emit("character_moved", {"character_id": character.id, "x": character.x, "y": character.y}, room=room_id)


@socketio.on("update_character_hp")
def on_update_hp(data):
    data = data or {}
    room_id = (data.get("room_id") or "").lower()
    _, member = get_current_membership(room_id)
    if not member or member["role"] != "dm":
        emit("error", {"message": "Только мастер может менять HP"})
        return

    character = Character.query.get(data.get("character_id"))
    if not character or character.room_id != room_id:
        emit("error", {"message": "Персонаж не найден"})
        return

    character.hp = safe_int(data.get("hp"), character.hp, 0, character.max_hp)
    db.session.commit()
    emit("character_hp_updated", {"character_id": character.id, "hp": character.hp, "max_hp": character.max_hp}, room=room_id)


@socketio.on("update_map_overlay")
def on_update_map_overlay(data):
    data = data or {}
    room_id = (data.get("room_id") or "").lower()
    room = GameRoom.query.get(room_id)
    _, member = get_current_membership(room_id)
    if not room or not member:
        emit("error", {"message": "Комната не найдена"})
        return
    if member["role"] != "dm":
        emit("error", {"message": "Только мастер может рисовать карту"})
        return

    x = safe_int(data.get("x"), 0, 0, (room.grid_width or DEFAULT_GRID_WIDTH) - 1)
    y = safe_int(data.get("y"), 0, 0, (room.grid_height or DEFAULT_GRID_HEIGHT) - 1)
    tile_type = data.get("tile_type", "floor")
    if tile_type not in DRAW_TILE_TYPES:
        emit("error", {"message": "Неизвестный тип клетки"})
        return

    overlay = normalize_overlay(room.map_overlay)
    key = f"{x},{y}"
    if tile_type == "erase":
        overlay.pop(key, None)
    else:
        overlay[key] = tile_type
    room.map_overlay = json.dumps(overlay, ensure_ascii=False)
    db.session.commit()

    emit("map_overlay_updated", {"x": x, "y": y, "tile_type": tile_type}, room=room_id)


@socketio.on("set_grid_size")
def on_set_grid_size(data):
    data = data or {}
    room_id = (data.get("room_id") or "").lower()
    room = GameRoom.query.get(room_id)
    _, member = get_current_membership(room_id)
    if not room or not member:
        emit("error", {"message": "Комната не найдена"})
        return
    if member["role"] != "dm":
        emit("error", {"message": "Только мастер может менять размер сетки"})
        return

    room.grid_width = clamp_grid_value(data.get("width"), room.grid_width or DEFAULT_GRID_WIDTH)
    room.grid_height = clamp_grid_value(data.get("height"), room.grid_height or DEFAULT_GRID_HEIGHT)
    db.session.commit()
    broadcast_room_state(room_id, include_message="Размер сетки обновлен")


@socketio.on("disconnect")
def handle_disconnect():
    for room_id, players in list(connected_players.items()):
        if request.sid in players:
            player_info = players.pop(request.sid)
            emit("player_left", {"message": f"{player_info['player_name']} покинул игру", "players": serialize_players(room_id)}, room=room_id)
            broadcast_room_state(room_id)
            if not players:
                connected_players.pop(room_id, None)
            break


if __name__ == "__main__":
    with app.app_context():
        db.create_all()
        ensure_schema()

    socketio.run(app, host="0.0.0.0", port=5001, debug=True)
