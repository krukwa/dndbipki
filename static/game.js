let socket = null;
let currentRoom = null;
let currentPlayer = null;
let currentPlayerId = null;
let currentRole = "player";
let currentDmSecret = null;
let ownedCharacterId = null;
let selectedCharacter = null;
let gameCanvas = null;
let gameContext = null;
let mapImage = null;
let loadedTemplates = [];
let drawModeEnabled = false;
let avatarCache = {};
let isPainting = false;
let mapVersion = Date.now();

let savedCharacters = [];
let activeSavedCharacterId = null;
let savedCharacterModalConnectMode = false;
let savedCharacterAvatarPath = null;
let campaignLocations = [];
let activeCampaignLocation = null;
let activeMapDisplayMode = "battle";

const SESSION_STORAGE_KEY = "dnd_active_session";

let gameState = {
    characters: [],
    players: [],
    map: null,
    mapOverlay: {},
    gridWidth: 12,
    gridHeight: 12,
    activeLocation: null,
    campaignLocations: []
};

const DRAW_COLORS = {
    floor: "rgba(218, 206, 176, 0.55)",
    wall: "rgba(70, 70, 76, 0.85)",
    water: "rgba(59, 128, 189, 0.6)",
    grass: "rgba(91, 153, 84, 0.58)",
    lava: "rgba(209, 90, 35, 0.62)"
};

document.addEventListener("DOMContentLoaded", function() {
    gameCanvas = document.getElementById("gameCanvas");
    gameContext = gameCanvas.getContext("2d");
    socket = io();
    currentPlayerId = getOrCreatePlayerId();

    setupSocketListeners();
    setupCanvasInteractions();
    setupAvatarPreviews();
    loadTemplates();
    loadSavedCharacters();
    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);
    restoreSessionFromStorage();
});

function setupAvatarPreviews() {
    const avatarInput = document.getElementById("avatarFile");
    if (avatarInput) {
        avatarInput.addEventListener("change", previewRoomCharacterAvatar);
    }

    const savedAvatarInput = document.getElementById("savedAvatarFile");
    if (savedAvatarInput) {
        savedAvatarInput.addEventListener("change", previewSavedCharacterAvatar);
    }
}

function getOrCreatePlayerId() {
    let playerId = localStorage.getItem("dnd_player_id");
    if (!playerId) {
        playerId = "player_" + Math.random().toString(36).slice(2, 12);
        localStorage.setItem("dnd_player_id", playerId);
    }
    return playerId;
}

function getEmptySavedCharacter() {
    return {
        id: null,
        name: "",
        race_name: "",
        class_name: "",
        background_name: "",
        level: 1,
        hp: 10,
        max_hp: 10,
        ac: 10,
        speed: 30,
        avatar: null,
        stats: {
            strength: 10,
            dexterity: 10,
            constitution: 10,
            intelligence: 10,
            wisdom: 10,
            charisma: 10
        },
        notes: "",
        equipment: "",
        spells: ""
    };
}

function saveSessionToStorage() {
    if (!currentRoom || !currentPlayer) {
        return;
    }

    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
        roomId: currentRoom,
        playerName: currentPlayer,
        role: currentRole,
        dmSecret: currentRole === "dm" ? currentDmSecret : null
    }));
}

function clearSessionStorage() {
    localStorage.removeItem(SESSION_STORAGE_KEY);
}

function restoreSessionFromStorage() {
    try {
        const raw = localStorage.getItem(SESSION_STORAGE_KEY);
        if (!raw) {
            return;
        }

        const session = JSON.parse(raw);
        if (!session || !session.roomId || !session.playerName) {
            clearSessionStorage();
            return;
        }

        currentRoom = session.roomId;
        currentPlayer = session.playerName;
        currentRole = session.role || "player";
        currentDmSecret = currentRole === "dm" ? session.dmSecret : null;
        enterGame();
    } catch (error) {
        clearSessionStorage();
    }
}

function reconnectToSavedSession() {
    if (!currentRoom || !currentPlayer) {
        return;
    }

    socket.emit("join_game", {
        room_id: currentRoom,
        player_id: currentPlayerId,
        player_name: currentPlayer,
        dm_secret: currentRole === "dm" ? currentDmSecret : null
    });
}

function setupSocketListeners() {
    socket.on("connect", function() {
        reconnectToSavedSession();
    });

    socket.on("error", function(data) {
        showNotification(data.message, "error");
    });

    socket.on("player_joined", function(data) {
        if (data.players) {
            gameState.players = data.players;
            renderPlayersList();
        }
        showNotification(data.message, "info");
    });

    socket.on("player_left", function(data) {
        if (data.players) {
            gameState.players = data.players;
            renderPlayersList();
        }
        showNotification(data.message, "info");
    });

    socket.on("game_state", function(data) {
        gameState.characters = data.characters || [];
        gameState.players = data.players || [];
        gameState.map = data.map || null;
        gameState.mapOverlay = data.map_overlay || {};
        gameState.gridWidth = data.grid_width || 12;
        gameState.gridHeight = data.grid_height || 12;
        gameState.campaignLocations = data.campaign_locations || [];
        gameState.activeLocation = data.active_location || null;
        campaignLocations = gameState.campaignLocations;
        activeCampaignLocation = gameState.activeLocation;
        currentRoom = data.room_id;
        currentRole = data.role || currentRole;
        ownedCharacterId = data.owned_character_id || ownedCharacterId;
        saveSessionToStorage();

        document.getElementById("gridWidth").value = gameState.gridWidth;
        document.getElementById("gridHeight").value = gameState.gridHeight;
        updateRoleUi();
        renderPlayersList();
        updateCharactersList();
        renderCampaignLocationsList();
        updateActiveLocationView();

        if (gameState.map) {
            mapVersion = Date.now();
            loadMapImage(`/uploads/maps/${gameState.map}?v=${mapVersion}`);
        } else {
            mapImage = null;
            drawGame();
        }

        if (data.message) {
            showNotification(data.message, "info");
        }
    });

    socket.on("map_changed", function(data) {
        gameState.map = data.map || null;
        gameState.gridWidth = data.grid_width || gameState.gridWidth;
        gameState.gridHeight = data.grid_height || gameState.gridHeight;
        gameState.mapOverlay = data.map_overlay || {};

        document.getElementById("gridWidth").value = gameState.gridWidth;
        document.getElementById("gridHeight").value = gameState.gridHeight;

        if (data.map_url) {
            mapVersion = Date.now();
            loadMapImage(`${data.map_url}?v=${mapVersion}`);
        } else {
            mapImage = null;
            drawGame();
        }
    });

    socket.on("character_created", function(character) {
        const existingIndex = gameState.characters.findIndex(item => item.id === character.id);
        if (existingIndex >= 0) {
            gameState.characters[existingIndex] = character;
        } else {
            gameState.characters.push(character);
        }

        if (character.owner_id === currentPlayerId) {
            ownedCharacterId = character.id;
            selectedCharacter = character;
        }

        renderPlayersList();
        updateCharactersList();
        updateCharacterInfo();
        drawGame();
    });

    socket.on("character_moved", function(data) {
        const character = gameState.characters.find(item => item.id === data.character_id);
        if (!character) {
            return;
        }
        character.x = data.x;
        character.y = data.y;
        if (selectedCharacter && selectedCharacter.id === character.id) {
            selectedCharacter = character;
        }
        drawGame();
    });

    socket.on("character_hp_updated", function(data) {
        const character = gameState.characters.find(item => item.id === data.character_id);
        if (!character) {
            return;
        }
        character.hp = data.hp;
        character.max_hp = data.max_hp;
        updateCharactersList();
        updateCharacterInfo();
        drawGame();
    });

    socket.on("map_overlay_updated", function(data) {
        const key = `${data.x},${data.y}`;
        if (data.tile_type === "erase") {
            delete gameState.mapOverlay[key];
        } else {
            gameState.mapOverlay[key] = data.tile_type;
        }
        drawGame();
    });
}

function setupCanvasInteractions() {
    gameCanvas.addEventListener("click", handleCanvasClick);
    gameCanvas.addEventListener("mousedown", function(event) {
        if (!drawModeEnabled || currentRole !== "dm") {
            return;
        }
        isPainting = true;
        paintCellFromEvent(event);
    });
    gameCanvas.addEventListener("mousemove", function(event) {
        if (!isPainting || !drawModeEnabled || currentRole !== "dm") {
            return;
        }
        paintCellFromEvent(event);
    });
    window.addEventListener("mouseup", function() {
        isPainting = false;
    });
}

function loadTemplates() {
    fetch("/room_templates")
        .then(response => response.json())
        .then(data => {
            if (!data.success) {
                return;
            }
            loadedTemplates = data.templates || [];
            fillTemplateSelect("roomTemplate", "tavern");
            fillTemplateSelect("mapTemplate", "tavern");
        });
}

function fillTemplateSelect(id, selectedId) {
    const select = document.getElementById(id);
    if (!select) {
        return;
    }
    select.innerHTML = "";
    loadedTemplates.forEach(template => {
        const option = document.createElement("option");
        option.value = template.id;
        option.textContent = template.name;
        if (template.id === selectedId) {
            option.selected = true;
        }
        select.appendChild(option);
    });
}

function loadSavedCharacters() {
    fetch(`/saved_characters?player_id=${encodeURIComponent(currentPlayerId)}`)
        .then(response => response.json())
        .then(data => {
            if (!data.success) {
                return;
            }
            savedCharacters = data.characters || [];

            if (activeSavedCharacterId) {
                const existing = savedCharacters.find(character => character.id === activeSavedCharacterId);
                if (!existing) {
                    activeSavedCharacterId = null;
                }
            }

            if (!activeSavedCharacterId && savedCharacters.length) {
                activeSavedCharacterId = savedCharacters[0].id;
            }

            renderSavedCharactersList();
            renderSavedCharacterSelect();

            if (activeSavedCharacterId) {
                selectSavedCharacter(activeSavedCharacterId, false);
            } else {
                populateSavedCharacterForm(getEmptySavedCharacter());
            }
        });
}

function renderSavedCharactersList() {
    const list = document.getElementById("savedCharactersList");
    if (!list) {
        return;
    }

    if (!savedCharacters.length) {
        list.innerHTML = "<div class='muted'>Пока нет сохранённых листов.</div>";
        return;
    }

    list.innerHTML = savedCharacters.map(character => {
        const subtitle = [character.race_name, character.class_name].filter(Boolean).join(" • ") || "Без класса и расы";
        return `
            <div class="saved-character-item ${character.id === activeSavedCharacterId ? "selected" : ""}" onclick="selectSavedCharacter('${character.id}')">
                <div class="saved-character-name">${character.name}</div>
                <div class="saved-character-meta">${subtitle}</div>
                <div class="saved-character-meta">Уровень ${character.level} • HP ${character.hp}/${character.max_hp} • AC ${character.ac}</div>
            </div>
        `;
    }).join("");
}

function renderSavedCharacterSelect() {
    const select = document.getElementById("joinSavedCharacter");
    if (!select) {
        return;
    }

    const selectedValue = select.value;
    select.innerHTML = `<option value="">Подключиться без готового персонажа</option>`;

    savedCharacters.forEach(character => {
        const option = document.createElement("option");
        option.value = character.id;
        option.textContent = `${character.name} (${character.class_name || "без класса"})`;
        select.appendChild(option);
    });

    if (savedCharacters.some(character => character.id === selectedValue)) {
        select.value = selectedValue;
    } else if (savedCharacters.some(character => character.id === activeSavedCharacterId)) {
        select.value = activeSavedCharacterId;
    }
}

function openSavedCharacterModal(connectMode) {
    savedCharacterModalConnectMode = Boolean(connectMode);
    document.getElementById("savedCharacterModal").classList.add("active");
    document.getElementById("savedCharacterModal").scrollTop = 0;
    renderSavedCharactersList();
    renderSavedCharacterSelect();
    if (activeSavedCharacterId) {
        selectSavedCharacter(activeSavedCharacterId, false);
    } else {
        startNewSavedCharacter();
    }
}

function closeSavedCharacterModal() {
    document.getElementById("savedCharacterModal").classList.remove("active");
}

function startNewSavedCharacter() {
    activeSavedCharacterId = null;
    savedCharacterAvatarPath = null;
    document.getElementById("savedAvatarFile").value = "";
    populateSavedCharacterForm(getEmptySavedCharacter());
    renderSavedCharactersList();
}

function selectSavedCharacter(characterId, renderList = true) {
    const character = savedCharacters.find(item => item.id === characterId);
    if (!character) {
        return;
    }

    activeSavedCharacterId = character.id;
    savedCharacterAvatarPath = character.avatar || null;
    populateSavedCharacterForm(character);

    if (renderList) {
        renderSavedCharactersList();
    }
}

function populateSavedCharacterForm(character) {
    const safeCharacter = character || getEmptySavedCharacter();

    document.getElementById("savedName").value = safeCharacter.name || "";
    document.getElementById("savedRace").value = safeCharacter.race_name || "";
    document.getElementById("savedClass").value = safeCharacter.class_name || "";
    document.getElementById("savedBackground").value = safeCharacter.background_name || "";
    document.getElementById("savedLevel").value = safeCharacter.level || 1;
    document.getElementById("savedAC").value = safeCharacter.ac || 10;
    document.getElementById("savedSpeed").value = safeCharacter.speed || 30;
    document.getElementById("savedHP").value = safeCharacter.hp || 10;
    document.getElementById("savedMaxHP").value = safeCharacter.max_hp || 10;
    document.getElementById("savedEquipment").value = safeCharacter.equipment || "";
    document.getElementById("savedSpells").value = safeCharacter.spells || "";
    document.getElementById("savedNotes").value = safeCharacter.notes || "";
    document.getElementById("savedStatStr").value = safeCharacter.stats?.strength || 10;
    document.getElementById("savedStatDex").value = safeCharacter.stats?.dexterity || 10;
    document.getElementById("savedStatCon").value = safeCharacter.stats?.constitution || 10;
    document.getElementById("savedStatInt").value = safeCharacter.stats?.intelligence || 10;
    document.getElementById("savedStatWis").value = safeCharacter.stats?.wisdom || 10;
    document.getElementById("savedStatCha").value = safeCharacter.stats?.charisma || 10;
    renderSavedAvatarPreview(safeCharacter.avatar || null, null);
}

function collectSavedCharacterForm() {
    return {
        id: activeSavedCharacterId,
        name: document.getElementById("savedName").value.trim(),
        race_name: document.getElementById("savedRace").value.trim(),
        class_name: document.getElementById("savedClass").value.trim(),
        background_name: document.getElementById("savedBackground").value.trim(),
        level: parseInt(document.getElementById("savedLevel").value, 10) || 1,
        ac: parseInt(document.getElementById("savedAC").value, 10) || 10,
        speed: parseInt(document.getElementById("savedSpeed").value, 10) || 30,
        hp: parseInt(document.getElementById("savedHP").value, 10) || 10,
        max_hp: parseInt(document.getElementById("savedMaxHP").value, 10) || 10,
        equipment: document.getElementById("savedEquipment").value.trim(),
        spells: document.getElementById("savedSpells").value.trim(),
        notes: document.getElementById("savedNotes").value.trim(),
        avatar: savedCharacterAvatarPath,
        stats: {
            strength: parseInt(document.getElementById("savedStatStr").value, 10) || 10,
            dexterity: parseInt(document.getElementById("savedStatDex").value, 10) || 10,
            constitution: parseInt(document.getElementById("savedStatCon").value, 10) || 10,
            intelligence: parseInt(document.getElementById("savedStatInt").value, 10) || 10,
            wisdom: parseInt(document.getElementById("savedStatWis").value, 10) || 10,
            charisma: parseInt(document.getElementById("savedStatCha").value, 10) || 10
        }
    };
}

function saveCurrentSavedCharacter() {
    const payload = collectSavedCharacterForm();
    if (!payload.name) {
        showNotification("Введите имя персонажа", "error");
        return;
    }

    const avatarFile = document.getElementById("savedAvatarFile").files[0];
    if (avatarFile) {
        uploadAvatarForSavedCharacter(avatarFile, payload);
        return;
    }

    persistSavedCharacter(payload);
}

function uploadAvatarForSavedCharacter(file, payload) {
    const formData = new FormData();
    formData.append("file", file);

    fetch("/upload_avatar", {
        method: "POST",
        body: formData
    })
        .then(response => response.json())
        .then(data => {
            if (!data.success) {
                showNotification(data.message || "Не удалось загрузить аватар", "error");
                return;
            }

            payload.avatar = data.avatar_path;
            savedCharacterAvatarPath = data.avatar_path;
            persistSavedCharacter(payload);
        });
}

function persistSavedCharacter(payload) {
    fetch("/saved_characters", {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            ...payload,
            player_id: currentPlayerId
        })
    })
        .then(response => response.json())
        .then(data => {
            if (!data.success) {
                showNotification(data.message || "Не удалось сохранить лист", "error");
                return;
            }

            activeSavedCharacterId = data.character.id;
            savedCharacterAvatarPath = data.character.avatar || null;
            document.getElementById("savedAvatarFile").value = "";
            loadSavedCharacters();
            showNotification("Лист персонажа сохранён", "success");
        });
}

function deleteCurrentSavedCharacter() {
    if (!activeSavedCharacterId) {
        showNotification("Сначала выберите сохранённый лист", "info");
        return;
    }

    fetch(`/saved_characters/${activeSavedCharacterId}?player_id=${encodeURIComponent(currentPlayerId)}`, {
        method: "DELETE"
    })
        .then(response => response.json())
        .then(data => {
            if (!data.success) {
                showNotification(data.message || "Не удалось удалить лист", "error");
                return;
            }

            activeSavedCharacterId = null;
            savedCharacterAvatarPath = null;
            document.getElementById("savedAvatarFile").value = "";
            loadSavedCharacters();
            startNewSavedCharacter();
            showNotification("Лист удалён", "success");
        });
}

function connectSelectedSavedCharacterToGame() {
    if (!activeSavedCharacterId) {
        showNotification("Выберите сохранённого персонажа", "info");
        return;
    }

    document.getElementById("joinSavedCharacter").value = activeSavedCharacterId;

    if (!currentRoom) {
        showNotification("Лист выбран. Теперь можно войти в комнату с этим персонажем.", "success");
        closeSavedCharacterModal();
        return;
    }

    if (currentRole !== "player") {
        showNotification("Готовые листы подключаются как персонажи игроков", "info");
        return;
    }

    if (ownedCharacterId) {
        showNotification("У вас уже есть персонаж в этой комнате", "info");
        return;
    }

    socket.emit("create_character", {
        room_id: currentRoom,
        player_name: currentPlayer,
        saved_character_id: activeSavedCharacterId
    });
    closeSavedCharacterModal();
}

function setDndReference(url) {
    document.getElementById("dndReferenceFrame").src = url;
}

function createRoom() {
    const campaignName = document.getElementById("campaignName").value.trim();
    const dmName = document.getElementById("dmName").value.trim();
    const template = document.getElementById("roomTemplate").value || "tavern";
    const gridWidth = parseInt(document.getElementById("roomGridWidth").value, 10) || 12;
    const gridHeight = parseInt(document.getElementById("roomGridHeight").value, 10) || 12;

    if (!campaignName || !dmName) {
        showNotification("Заполните название кампании и имя мастера", "error");
        return;
    }

    fetch("/create_room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            name: campaignName,
            template: template,
            grid_width: gridWidth,
            grid_height: gridHeight
        })
    })
        .then(response => response.json())
        .then(data => {
            if (!data.success) {
                showNotification("Не удалось создать комнату", "error");
                return;
            }

            currentRoom = data.room_id;
            currentPlayer = dmName;
            currentRole = "dm";
            currentDmSecret = data.dm_secret;
            gameState.gridWidth = data.grid_width || 12;
            gameState.gridHeight = data.grid_height || 12;

            enterGame();
            saveSessionToStorage();
            socket.emit("join_game", {
                room_id: currentRoom,
                player_id: currentPlayerId,
                player_name: currentPlayer,
                dm_secret: currentDmSecret
            });

            showNotification(`Комната создана. Код: ${data.room_code}`, "success");
        })
        .catch(() => {
            showNotification("Ошибка при создании комнаты", "error");
        });
}

function joinRoom() {
    const roomCode = document.getElementById("roomCode").value.trim().toLowerCase();
    const playerName = document.getElementById("playerName").value.trim();
    const savedCharacterId = document.getElementById("joinSavedCharacter").value || null;

    if (!roomCode || !playerName) {
        showNotification("Введите код комнаты и имя игрока", "error");
        return;
    }

    fetch(`/join_room/${roomCode}`)
        .then(response => response.json())
        .then(data => {
            if (!data.success) {
                showNotification(data.message || "Комната не найдена", "error");
                return;
            }

            currentRoom = data.room_id;
            currentPlayer = playerName;
            currentDmSecret = null;
            currentRole = "player";
            enterGame();
            saveSessionToStorage();

            socket.emit("join_game", {
                room_id: currentRoom,
                player_id: currentPlayerId,
                player_name: currentPlayer,
                dm_secret: null,
                saved_character_id: savedCharacterId
            });
        })
        .catch(() => {
            showNotification("Ошибка при подключении к комнате", "error");
        });
}

function enterGame() {
    document.getElementById("mainMenu").style.display = "none";
    document.getElementById("gameView").classList.add("active");
    document.getElementById("roomCodeDisplay").textContent = currentRoom ? currentRoom.toUpperCase() : "-";
    document.getElementById("serverAddress").textContent = window.location.origin;
    updateRoleUi();
}

function updateRoleUi() {
    const isDm = currentRole === "dm";
    const dmPanel = document.getElementById("dmControlsPanel");
    const playerPanel = document.getElementById("playerPanel");
    const createCharacterButton = document.getElementById("createCharacterButton");
    const charactersHeader = document.getElementById("charactersHeader");
    const roleBadge = document.getElementById("roleBadge");

    if (dmPanel) {
        dmPanel.style.display = isDm ? "block" : "none";
    }
    if (playerPanel) {
        playerPanel.style.display = isDm ? "none" : "block";
    }
    if (createCharacterButton) {
        createCharacterButton.textContent = isDm ? "+ Новый персонаж / монстр" : "+ Мой лист / персонаж";
    }
    if (charactersHeader) {
        charactersHeader.textContent = isDm ? "Персонажи и NPC" : "Мой персонаж";
    }
    if (roleBadge) {
        roleBadge.textContent = isDm ? "Роль: мастер" : "Роль: игрок";
    }

    const locationButton = document.getElementById("locationDisplayButton");
    if (locationButton) {
        locationButton.style.display = activeCampaignLocation ? "inline-block" : "none";
    }

    if (!isDm) {
        drawModeEnabled = false;
        const drawToggle = document.getElementById("drawModeToggle");
        if (drawToggle) {
            drawToggle.textContent = "Рисование: выкл";
        }
    }

    updateCharacterInfo();
}

function switchMapDisplay(mode) {
    activeMapDisplayMode = mode;
    const battleDisplay = document.getElementById("battleMapDisplay");
    const locationDisplay = document.getElementById("campaignLocationDisplay");
    const battleButton = document.getElementById("battleDisplayButton");
    const locationButton = document.getElementById("locationDisplayButton");

    if (battleDisplay) {
        battleDisplay.classList.toggle("active", mode === "battle");
    }
    if (locationDisplay) {
        locationDisplay.classList.toggle("active", mode === "location");
    }
    if (battleButton) {
        battleButton.classList.toggle("active", mode === "battle");
    }
    if (locationButton) {
        locationButton.classList.toggle("active", mode === "location");
    }
}

function updateActiveLocationView() {
    const title = document.getElementById("activeLocationTitle");
    const meta = document.getElementById("activeLocationMeta");
    const frame = document.getElementById("campaignLocationFrame");
    const locationButton = document.getElementById("locationDisplayButton");
    const openButton = document.getElementById("openActiveLocationButton");

    if (!activeCampaignLocation) {
        if (title) {
            title.textContent = "Активная локация не выбрана";
        }
        if (meta) {
            meta.textContent = "Мастер может сохранить URL генератора Watabou как локацию кампании.";
        }
        if (frame) {
            frame.src = "about:blank";
        }
        if (locationButton) {
            locationButton.style.display = "none";
        }
        if (openButton) {
            openButton.disabled = true;
        }
        if (activeMapDisplayMode === "location") {
            switchMapDisplay("battle");
        }
        return;
    }

    if (title) {
        title.textContent = activeCampaignLocation.name;
    }
    if (meta) {
        const kindLabel = activeCampaignLocation.kind === "village" ? "Деревня" : "Город";
        meta.textContent = `${kindLabel}${activeCampaignLocation.notes ? " • " + activeCampaignLocation.notes : ""}`;
    }
    if (frame) {
        frame.src = activeCampaignLocation.external_url;
    }
    if (locationButton) {
        locationButton.style.display = "inline-block";
    }
    if (openButton) {
        openButton.disabled = false;
    }
}

function openActiveLocationInNewTab() {
    if (!activeCampaignLocation?.external_url) {
        showNotification("Активная локация не выбрана", "info");
        return;
    }
    window.open(activeCampaignLocation.external_url, "_blank");
}

function renderCampaignLocationsList() {
    const list = document.getElementById("campaignLocationsList");
    if (!list) {
        return;
    }

    if (!campaignLocations.length) {
        list.innerHTML = "<div class='muted'>Пока нет сохранённых городов или деревень.</div>";
        return;
    }

    list.innerHTML = campaignLocations.map(location => {
        const isActive = activeCampaignLocation && activeCampaignLocation.id === location.id;
        const kindLabel = location.kind === "village" ? "Деревня" : "Город";
        return `
            <div class="saved-character-item ${isActive ? "selected" : ""}">
                <div class="saved-character-name">${location.name}</div>
                <div class="saved-character-meta">${kindLabel}</div>
                <div class="saved-character-meta">${location.notes || "Без заметок"}</div>
                ${currentRole === "dm" ? `
                    <div class="button-group" style="margin-top: 10px;">
                        <button type="button" onclick="fillCampaignLocationForm('${location.id}')">Заполнить</button>
                        <button type="button" class="ghost-button" onclick="activateCampaignLocation('${location.id}')">Сделать активной</button>
                        <button type="button" class="ghost-button" onclick="deleteCampaignLocation('${location.id}')">Удалить</button>
                    </div>
                ` : ""}
            </div>
        `;
    }).join("");
}

function openWatabouGenerator(kind) {
    const url = kind === "village"
        ? "https://watabou.github.io/village-generator/"
        : "https://watabou.github.io/city-generator/";
    const kindSelect = document.getElementById("campaignLocationKind");
    if (kindSelect) {
        kindSelect.value = kind;
    }
    window.open(url, "_blank");
}

function clearCampaignLocationForm() {
    document.getElementById("campaignLocationName").value = "";
    document.getElementById("campaignLocationKind").value = "city";
    document.getElementById("campaignLocationUrl").value = "";
    document.getElementById("campaignLocationNotes").value = "";
    document.getElementById("campaignLocationMakeActive").value = "yes";
    document.getElementById("campaignLocationName").dataset.editingId = "";
}

function fillCampaignLocationForm(locationId) {
    const location = campaignLocations.find(item => item.id === locationId);
    if (!location) {
        return;
    }
    document.getElementById("campaignLocationName").value = location.name;
    document.getElementById("campaignLocationKind").value = location.kind;
    document.getElementById("campaignLocationUrl").value = location.external_url;
    document.getElementById("campaignLocationNotes").value = location.notes || "";
    document.getElementById("campaignLocationMakeActive").value = activeCampaignLocation && activeCampaignLocation.id === location.id ? "yes" : "no";
    document.getElementById("campaignLocationName").dataset.editingId = location.id;
}

function saveCampaignLocation() {
    if (currentRole !== "dm") {
        showNotification("Локации кампании сохраняет только мастер", "error");
        return;
    }

    const editingId = document.getElementById("campaignLocationName").dataset.editingId || null;
    const payload = {
        id: editingId,
        room_id: currentRoom,
        dm_secret: currentDmSecret,
        name: document.getElementById("campaignLocationName").value.trim(),
        kind: document.getElementById("campaignLocationKind").value,
        external_url: document.getElementById("campaignLocationUrl").value.trim(),
        notes: document.getElementById("campaignLocationNotes").value.trim(),
        make_active: document.getElementById("campaignLocationMakeActive").value === "yes"
    };

    if (!payload.name || !payload.external_url) {
        showNotification("Нужно указать название и URL Watabou", "error");
        return;
    }

    fetch("/campaign_locations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
    })
        .then(response => response.json())
        .then(data => {
            if (!data.success) {
                showNotification(data.message || "Не удалось сохранить локацию", "error");
                return;
            }
            clearCampaignLocationForm();
            showNotification("Локация кампании сохранена", "success");
        });
}

function activateCampaignLocation(locationId) {
    if (currentRole !== "dm") {
        return;
    }
    fetch(`/campaign_locations/${locationId}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            room_id: currentRoom,
            dm_secret: currentDmSecret
        })
    })
        .then(response => response.json())
        .then(data => {
            if (!data.success) {
                showNotification(data.message || "Не удалось активировать локацию", "error");
                return;
            }
            activeCampaignLocation = data.active_location;
            updateActiveLocationView();
            switchMapDisplay("location");
            showNotification("Локация активирована", "success");
        });
}

function deleteCampaignLocation(locationId) {
    if (currentRole !== "dm") {
        return;
    }
    fetch(`/campaign_locations/${locationId}?room_id=${encodeURIComponent(currentRoom)}&dm_secret=${encodeURIComponent(currentDmSecret)}`, {
        method: "DELETE"
    })
        .then(response => response.json())
        .then(data => {
            if (!data.success) {
                showNotification(data.message || "Не удалось удалить локацию", "error");
                return;
            }
            clearCampaignLocationForm();
            showNotification("Локация удалена", "success");
        });
}

function renderPlayersList() {
    const list = document.getElementById("playersList");
    if (!list) {
        return;
    }

    if (!gameState.players.length) {
        list.innerHTML = "<div class='muted'>Пока никто не подключился.</div>";
        return;
    }

    list.innerHTML = gameState.players.map(player => {
        const roomCharacter = gameState.characters.find(character => !character.is_npc && character.owner_id === player.player_id);
        const roleLabel = player.role === "dm" ? "Мастер" : "Игрок";
        const description = roomCharacter
            ? `Персонаж: ${roomCharacter.name}`
            : "Персонаж ещё не подключён";

        return `
            <div class="player-item">
                <div class="player-name">${player.player_name}</div>
                <div class="player-meta">${roleLabel}</div>
                <div class="player-meta">${description}</div>
            </div>
        `;
    }).join("");
}

function openCharacterCreator() {
    if (currentRole === "dm") {
        document.getElementById("characterModal").classList.add("active");
        document.getElementById("charOwnerHint").textContent = "Быстрое создание персонажа или NPC прямо в комнате.";
        document.getElementById("isNpcRow").style.display = "block";
        return;
    }

    openSavedCharacterModal(true);
}

function closeCharacterModal() {
    document.getElementById("characterModal").classList.remove("active");
    document.getElementById("charName").value = "";
    document.getElementById("charLevel").value = 1;
    document.getElementById("charHP").value = 10;
    document.getElementById("charAC").value = 10;
    document.getElementById("charSpeed").value = 30;
    document.getElementById("charRace").value = "";
    document.getElementById("charClass").value = "";
    document.getElementById("charBackground").value = "";
    document.getElementById("avatarFile").value = "";
    document.getElementById("avatarPreview").innerHTML = "";
    document.getElementById("isNpc").checked = false;
}

function collectRoomCharacterPayload() {
    return {
        name: document.getElementById("charName").value.trim(),
        level: parseInt(document.getElementById("charLevel").value, 10) || 1,
        hp: parseInt(document.getElementById("charHP").value, 10) || 10,
        max_hp: parseInt(document.getElementById("charHP").value, 10) || 10,
        ac: parseInt(document.getElementById("charAC").value, 10) || 10,
        speed: parseInt(document.getElementById("charSpeed").value, 10) || 30,
        race_name: document.getElementById("charRace").value.trim(),
        class_name: document.getElementById("charClass").value.trim(),
        background_name: document.getElementById("charBackground").value.trim(),
        stats: {
            strength: parseInt(document.getElementById("statStr").value, 10) || 10,
            dexterity: parseInt(document.getElementById("statDex").value, 10) || 10,
            constitution: parseInt(document.getElementById("statCon").value, 10) || 10,
            intelligence: parseInt(document.getElementById("statInt").value, 10) || 10,
            wisdom: parseInt(document.getElementById("statWis").value, 10) || 10,
            charisma: parseInt(document.getElementById("statCha").value, 10) || 10
        },
        is_npc: document.getElementById("isNpc").checked
    };
}

function createCharacter() {
    const payload = collectRoomCharacterPayload();
    if (!payload.name) {
        showNotification("Введите имя персонажа", "error");
        return;
    }

    const avatarFile = document.getElementById("avatarFile").files[0];
    if (avatarFile) {
        uploadAvatarForRoomCharacter(avatarFile, payload);
        return;
    }

    submitRoomCharacter(payload);
}

function uploadAvatarForRoomCharacter(file, payload) {
    const formData = new FormData();
    formData.append("file", file);

    fetch("/upload_avatar", {
        method: "POST",
        body: formData
    })
        .then(response => response.json())
        .then(data => {
            if (!data.success) {
                showNotification(data.message || "Не удалось загрузить аватар", "error");
                return;
            }

            payload.avatar = data.avatar_path;
            submitRoomCharacter(payload);
        });
}

function submitRoomCharacter(payload) {
    socket.emit("create_character", {
        room_id: currentRoom,
        player_name: currentPlayer,
        ...payload
    });
    closeCharacterModal();
}

function updateCharactersList() {
    const list = document.getElementById("charactersList");
    list.innerHTML = "";

    const visibleCharacters = currentRole === "dm"
        ? gameState.characters
        : gameState.characters.filter(character => character.owner_id === currentPlayerId);

    if (!visibleCharacters.length) {
        list.innerHTML = `<div class="muted">${currentRole === "dm" ? "Пока нет персонажей." : "Персонаж ещё не подключён."}</div>`;
        return;
    }

    visibleCharacters.forEach(character => {
        const div = document.createElement("div");
        div.className = "character-item";

        if (selectedCharacter && selectedCharacter.id === character.id) {
            div.classList.add("selected");
        }
        if (ownedCharacterId && ownedCharacterId === character.id) {
            div.classList.add("owned");
        }

        const avatar = character.avatar
            ? `/uploads/avatars/${character.avatar}`
            : "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ccircle cx='50' cy='50' r='50' fill='%23666'/%3E%3Ccircle cx='50' cy='35' r='15' fill='%23999'/%3E%3Cellipse cx='50' cy='65' rx='20' ry='15' fill='%23999'/%3E%3C/svg%3E";

        div.innerHTML = `
            <img src="${avatar}" class="avatar-preview" alt="${character.name}">
            <div class="character-name">${character.name}</div>
            <div class="character-stats">${character.race_name || "Раса не указана"} • ${character.class_name || "Класс не указан"}</div>
            <div class="character-stats">HP ${character.hp}/${character.max_hp} • AC ${character.ac} • Уровень ${character.level}</div>
        `;

        div.onclick = () => selectCharacter(character);
        list.appendChild(div);
    });
}

function selectCharacter(character) {
    if (currentRole !== "dm" && character.owner_id !== currentPlayerId) {
        showNotification("Игрок может выбирать только своего персонажа", "info");
        return;
    }

    selectedCharacter = character;
    updateCharactersList();
    updateCharacterInfo();
}

function updateCharacterInfo() {
    const info = document.getElementById("characterInfo");
    if (!selectedCharacter) {
        info.innerHTML = "Выберите персонажа для просмотра информации.";
        return;
    }

    const canEditHp = currentRole === "dm";
    const canMove = currentRole === "dm" || selectedCharacter.owner_id === currentPlayerId;
    const metaParts = [
        selectedCharacter.race_name,
        selectedCharacter.class_name,
        selectedCharacter.background_name
    ].filter(Boolean);

    info.innerHTML = `
        <div style="margin-bottom: 12px;">
            <strong style="color:#ff8ca4;">${selectedCharacter.name}</strong>
            <div class="muted" style="margin-top:6px;">${metaParts.join(" • ") || "Базовый лист"}</div>
            <div class="muted" style="margin-top:6px;">Игрок: ${selectedCharacter.player_name}</div>
            <div class="muted" style="margin-top:6px;">${canMove ? "Можно перемещать" : "Только просмотр"}</div>
        </div>
        <div style="margin-bottom: 12px;">
            <label>HP</label>
            <div style="display:flex; gap:10px; margin-top:6px;">
                <input type="number" id="hpInput" value="${selectedCharacter.hp}" min="0" max="${selectedCharacter.max_hp}" ${canEditHp ? "" : "disabled"}>
                <button onclick="updateHP()" ${canEditHp ? "" : "disabled"}>OK</button>
            </div>
        </div>
        <div class="muted" style="margin-bottom:8px;">Скорость: ${selectedCharacter.speed || 30}</div>
        <div class="muted" style="margin-bottom:8px;">STR ${selectedCharacter.stats?.strength || 10} • DEX ${selectedCharacter.stats?.dexterity || 10} • CON ${selectedCharacter.stats?.constitution || 10}</div>
        <div class="muted" style="margin-bottom:8px;">INT ${selectedCharacter.stats?.intelligence || 10} • WIS ${selectedCharacter.stats?.wisdom || 10} • CHA ${selectedCharacter.stats?.charisma || 10}</div>
        ${selectedCharacter.equipment ? `<div class="muted" style="margin-top:10px;"><strong>Инвентарь:</strong><br>${escapeHtml(selectedCharacter.equipment).replace(/\n/g, "<br>")}</div>` : ""}
        ${selectedCharacter.spells ? `<div class="muted" style="margin-top:10px;"><strong>Заклинания:</strong><br>${escapeHtml(selectedCharacter.spells).replace(/\n/g, "<br>")}</div>` : ""}
        ${selectedCharacter.notes ? `<div class="muted" style="margin-top:10px;"><strong>Заметки:</strong><br>${escapeHtml(selectedCharacter.notes).replace(/\n/g, "<br>")}</div>` : ""}
    `;
}

function updateHP() {
    if (!selectedCharacter || currentRole !== "dm") {
        showNotification("HP может менять только мастер", "error");
        return;
    }

    socket.emit("update_character_hp", {
        room_id: currentRoom,
        character_id: selectedCharacter.id,
        hp: parseInt(document.getElementById("hpInput").value, 10) || selectedCharacter.hp
    });
}

function resizeCanvas() {
    if (!gameCanvas) {
        return;
    }
    const parent = gameCanvas.parentElement;
    gameCanvas.width = parent.clientWidth;
    gameCanvas.height = Math.max(parent.clientHeight, 660);
    drawGame();
}

function loadMapImage(url) {
    const image = new Image();
    image.onload = function() {
        mapImage = image;
        drawGame();
    };
    image.onerror = function() {
        mapImage = null;
        drawGame();
        showNotification("Не удалось загрузить карту", "error");
    };
    image.src = url;
}

function drawGame() {
    if (!gameContext || !gameCanvas) {
        return;
    }

    gameContext.clearRect(0, 0, gameCanvas.width, gameCanvas.height);

    if (mapImage) {
        gameContext.drawImage(mapImage, 0, 0, gameCanvas.width, gameCanvas.height);
    } else {
        gameContext.fillStyle = "#f0f0f0";
        gameContext.fillRect(0, 0, gameCanvas.width, gameCanvas.height);
    }

    drawOverlayTiles();
    drawGrid();
    gameState.characters.forEach(drawCharacterToken);
}

function getCellSize() {
    const widthSize = gameCanvas.width / gameState.gridWidth;
    const heightSize = gameCanvas.height / gameState.gridHeight;
    return Math.min(widthSize, heightSize);
}

function drawGrid() {
    const cellSize = getCellSize();
    const gridPixelWidth = cellSize * gameState.gridWidth;
    const gridPixelHeight = cellSize * gameState.gridHeight;
    gameContext.strokeStyle = "rgba(0,0,0,0.28)";
    gameContext.lineWidth = 1;

    for (let x = 0; x <= gameState.gridWidth; x++) {
        const px = x * cellSize;
        gameContext.beginPath();
        gameContext.moveTo(px, 0);
        gameContext.lineTo(px, gridPixelHeight);
        gameContext.stroke();
    }

    for (let y = 0; y <= gameState.gridHeight; y++) {
        const py = y * cellSize;
        gameContext.beginPath();
        gameContext.moveTo(0, py);
        gameContext.lineTo(gridPixelWidth, py);
        gameContext.stroke();
    }
}

function drawOverlayTiles() {
    const cellSize = getCellSize();
    Object.entries(gameState.mapOverlay || {}).forEach(([key, tileType]) => {
        const color = DRAW_COLORS[tileType];
        if (!color) {
            return;
        }
        const [x, y] = key.split(",").map(Number);
        gameContext.fillStyle = color;
        gameContext.fillRect(x * cellSize + 2, y * cellSize + 2, cellSize - 4, cellSize - 4);
    });
}

function drawCharacterToken(character) {
    const cellSize = getCellSize();
    const x = character.x * cellSize + cellSize / 2;
    const y = character.y * cellSize + cellSize / 2;
    const radius = cellSize * 0.34;

    if (character.avatar) {
        const src = `/uploads/avatars/${character.avatar}`;
        const cached = avatarCache[src];
        if (cached && cached.complete) {
            paintAvatar(cached, x, y, radius);
        } else if (!cached) {
            const image = new Image();
            image.onload = drawGame;
            image.src = src;
            avatarCache[src] = image;
        }
    } else {
        gameContext.fillStyle = character.owner_id === currentPlayerId ? "#ffb347" : "#e94560";
        gameContext.beginPath();
        gameContext.arc(x, y, radius, 0, Math.PI * 2);
        gameContext.fill();
    }

    gameContext.strokeStyle = selectedCharacter && selectedCharacter.id === character.id ? "#fff" : "#e94560";
    gameContext.lineWidth = 3;
    gameContext.beginPath();
    gameContext.arc(x, y, radius, 0, Math.PI * 2);
    gameContext.stroke();

    gameContext.fillStyle = "rgba(0,0,0,0.7)";
    gameContext.fillRect(x - radius, y + radius + 5, radius * 2, 6);
    const hpPercent = Math.max(0, Math.min(character.hp / character.max_hp, 1));
    gameContext.fillStyle = hpPercent > 0.5 ? "#4caf50" : hpPercent > 0.25 ? "#ff9800" : "#f44336";
    gameContext.fillRect(x - radius, y + radius + 5, radius * 2 * hpPercent, 6);
}

function paintAvatar(image, x, y, radius) {
    gameContext.save();
    gameContext.beginPath();
    gameContext.arc(x, y, radius, 0, Math.PI * 2);
    gameContext.clip();
    gameContext.drawImage(image, x - radius, y - radius, radius * 2, radius * 2);
    gameContext.restore();
}

function canvasCoordsFromEvent(event) {
    const rect = gameCanvas.getBoundingClientRect();
    const cellSize = getCellSize();
    return {
        gridX: Math.max(0, Math.min(Math.floor((event.clientX - rect.left) / cellSize), gameState.gridWidth - 1)),
        gridY: Math.max(0, Math.min(Math.floor((event.clientY - rect.top) / cellSize), gameState.gridHeight - 1))
    };
}

function handleCanvasClick(event) {
    if (drawModeEnabled && currentRole === "dm") {
        paintCellFromEvent(event);
        return;
    }

    if (!selectedCharacter) {
        showNotification("Сначала выберите персонажа", "info");
        return;
    }

    const canMove = currentRole === "dm" || selectedCharacter.owner_id === currentPlayerId;
    if (!canMove) {
        showNotification("Игрок может двигать только своего персонажа", "error");
        return;
    }

    const { gridX, gridY } = canvasCoordsFromEvent(event);
    socket.emit("move_character", {
        room_id: currentRoom,
        character_id: selectedCharacter.id,
        x: gridX,
        y: gridY
    });
}

function paintCellFromEvent(event) {
    const brush = document.getElementById("drawBrush").value;
    const { gridX, gridY } = canvasCoordsFromEvent(event);
    socket.emit("update_map_overlay", {
        room_id: currentRoom,
        x: gridX,
        y: gridY,
        tile_type: brush
    });
}

function uploadMap() {
    if (currentRole !== "dm") {
        showNotification("Карту может загружать только мастер", "error");
        return;
    }

    const file = document.getElementById("mapFile").files[0];
    if (!file) {
        showNotification("Выберите файл карты", "error");
        return;
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("room_id", currentRoom);
    formData.append("dm_secret", currentDmSecret || "");
    formData.append("grid_width", document.getElementById("gridWidth").value);
    formData.append("grid_height", document.getElementById("gridHeight").value);

    fetch("/upload_map", {
        method: "POST",
        body: formData
    })
        .then(response => response.json())
        .then(data => {
            if (!data.success) {
                showNotification(data.message || "Не удалось загрузить карту", "error");
                return;
            }
            gameState.gridWidth = data.grid_width;
            gameState.gridHeight = data.grid_height;
            gameState.mapOverlay = {};
            mapVersion = Date.now();
            loadMapImage(`${data.map_url}?v=${mapVersion}`);
            showNotification("Карта загружена", "success");
        });
}

function generateRandomMap() {
    if (currentRole !== "dm") {
        showNotification("Карту может менять только мастер", "error");
        return;
    }

    const width = parseInt(document.getElementById("gridWidth").value, 10) || 12;
    const height = parseInt(document.getElementById("gridHeight").value, 10) || 12;
    const template = document.getElementById("mapTemplate").value || "tavern";

    fetch("/generate_map", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            room_id: currentRoom,
            dm_secret: currentDmSecret,
            width: width,
            height: height,
            template: template
        })
    })
        .then(response => response.json())
        .then(data => {
            if (!data.success) {
                showNotification(data.message || "Не удалось сгенерировать карту", "error");
                return;
            }
            gameState.gridWidth = data.grid_width;
            gameState.gridHeight = data.grid_height;
            gameState.mapOverlay = {};
            mapVersion = Date.now();
            loadMapImage(`${data.map_url}?v=${mapVersion}`);
            showNotification("Карта обновлена", "success");
        });
}

function applyGridSize() {
    if (currentRole !== "dm") {
        showNotification("Размер сетки меняет только мастер", "error");
        return;
    }

    socket.emit("set_grid_size", {
        room_id: currentRoom,
        width: parseInt(document.getElementById("gridWidth").value, 10) || 12,
        height: parseInt(document.getElementById("gridHeight").value, 10) || 12
    });
}

function toggleDrawMode() {
    if (currentRole !== "dm") {
        showNotification("Рисование доступно только мастеру", "error");
        return;
    }
    drawModeEnabled = !drawModeEnabled;
    document.getElementById("drawModeToggle").textContent = drawModeEnabled ? "Рисование: вкл" : "Рисование: выкл";
}

function switchTab(tab, button) {
    document.querySelectorAll(".tab-content").forEach(element => element.classList.remove("active"));
    document.querySelectorAll(".tab-button").forEach(element => element.classList.remove("active"));
    document.getElementById(`${tab}Tab`).classList.add("active");
    if (button) {
        button.classList.add("active");
    }
}

function leaveGame() {
    document.getElementById("gameView").classList.remove("active");
    document.getElementById("mainMenu").style.display = "block";
    currentRoom = null;
    currentPlayer = null;
    currentRole = "player";
    currentDmSecret = null;
    ownedCharacterId = null;
    selectedCharacter = null;
    campaignLocations = [];
    activeCampaignLocation = null;
    activeMapDisplayMode = "battle";
    mapImage = null;
    drawModeEnabled = false;
    gameState = {
        characters: [],
        players: [],
        map: null,
        mapOverlay: {},
        gridWidth: 12,
        gridHeight: 12,
        activeLocation: null,
        campaignLocations: []
    };
    renderPlayersList();
    updateCharactersList();
    renderCampaignLocationsList();
    updateActiveLocationView();
    switchMapDisplay("battle");
    updateCharacterInfo();
    drawGame();
    clearSessionStorage();
}

function previewRoomCharacterAvatar() {
    const file = this.files && this.files[0];
    if (!file) {
        return;
    }
    const reader = new FileReader();
    reader.onload = function(event) {
        document.getElementById("avatarPreview").innerHTML = `<img src="${event.target.result}" class="avatar-preview" alt="avatar">`;
    };
    reader.readAsDataURL(file);
}

function previewSavedCharacterAvatar() {
    const file = this.files && this.files[0];
    if (!file) {
        return;
    }
    renderSavedAvatarPreview(null, file);
}

function renderSavedAvatarPreview(existingAvatarPath, file) {
    const preview = document.getElementById("savedAvatarPreview");
    if (file) {
        const reader = new FileReader();
        reader.onload = function(event) {
            preview.innerHTML = `<img src="${event.target.result}" class="library-avatar" alt="avatar">`;
        };
        reader.readAsDataURL(file);
        return;
    }

    if (existingAvatarPath) {
        preview.innerHTML = `<img src="/uploads/avatars/${existingAvatarPath}" class="library-avatar" alt="avatar">`;
    } else {
        preview.innerHTML = `<div class="muted">Аватар пока не выбран.</div>`;
    }
}

function showNotification(message, type = "info") {
    const notification = document.createElement("div");
    notification.className = `status-message ${type}`;
    notification.textContent = message;
    notification.style.position = "fixed";
    notification.style.top = "20px";
    notification.style.right = "20px";
    notification.style.zIndex = "2000";
    notification.style.minWidth = "300px";
    document.body.appendChild(notification);

    setTimeout(() => {
        notification.style.opacity = "0";
        notification.style.transition = "opacity 0.3s ease";
        setTimeout(() => notification.remove(), 300);
    }, 3000);
}

function escapeHtml(value) {
    return (value || "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}
