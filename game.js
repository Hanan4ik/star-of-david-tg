const $ = (id) => document.getElementById(id);
const tau = Math.PI * 2;
const step = tau / 6;
const rpmFactor = 60 / tau;
const format = new Intl.NumberFormat("ru");
const telegram = window.Telegram?.WebApp;
const inTelegram = Boolean(telegram?.initData || (telegram?.platform && telegram.platform !== "unknown"));
const cloud = inTelegram && telegram.isVersionAtLeast("6.9") ? telegram.CloudStorage : null;
const device = inTelegram && telegram.isVersionAtLeast("9.0") ? telegram.DeviceStorage : null;
const storageKey = "star_progress_v1";
const telegramUser = telegram?.initDataUnsafe?.user?.id;
const cacheKey = !inTelegram ? storageKey : Number.isSafeInteger(telegramUser)
  ? `${storageKey}_telegram_${telegramUser}` : null;
const maxLevel = 10;

const catalog = {
  bearing: { category: "upgrade", name: "Подшипник", cost: 55, detail: "На каждом уровне звезда дольше держит скорость." },
  spokes: { category: "upgrade", name: "Лёгкие лучи", cost: 75, detail: "На каждом уровне толчки дают больше ускорения." },
  violet: { category: "skin", name: "Сиреневый лёд", cost: 0, colors: ["#7d62ff", "#e7d9ff"], detail: "Холодное сиреневое свечение." },
  rose: { category: "skin", name: "Розовый неон", cost: 45, colors: ["#de4ca0", "#ffcbde"], detail: "Розовый контур и тёплое свечение." },
  gold: { category: "skin", name: "Янтарь", cost: 90, colors: ["#ec904a", "#ffe4a3"], detail: "Янтарный контур и золотые блики." },
  bare: { category: "accessory", name: "Без аксессуара", cost: 0, detail: "Звезда без украшений." },
  hat: { category: "accessory", name: "Шляпа на резинке", cost: 20, detail: "На малой скорости сидит на луче. На высокой слетает и держится на резинке." },
  ribbons: { category: "accessory", name: "Ленты", cost: 55, detail: "Свисают с луча, а при разгоне вытягиваются в длинный шлейф." },
};

const initialProgress = { balance: 0, record: 0, owned: [], levels: { bearing: 0, spokes: 0 }, skin: "violet", accessory: "bare", updatedAt: 0, startedOffline: false };
let progress = { ...initialProgress };
let loaded = false;
let cloudLoaded = false;
let cloudVerified = false;
let revision = 0;
let savedRevision = 0;
let saving = false;
let savingDevice = false;
let localTimestamp = -1;
let deviceTimestamp = -1;
let saveTimer;

function readProgress(raw) {
  if (!raw) return null;
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object") return null;
  const amount = (value) => Number.isSafeInteger(value) && value >= 0 ? value : 0;
  const owned = Array.isArray(parsed.owned)
    ? [...new Set(parsed.owned.filter((id) => Object.hasOwn(catalog, id)))]
    : [];
  const equipped = (id, category, fallback) =>
    Object.hasOwn(catalog, id) && catalog[id].category === category && (catalog[id].cost === 0 || owned.includes(id))
      ? id : fallback;
  return {
    balance: amount(parsed.balance),
    record: amount(parsed.record),
    owned: owned.filter((id) => catalog[id].category !== "upgrade"),
    levels: Object.fromEntries(Object.keys(initialProgress.levels).map((id) => [
      id, Math.min(maxLevel, Math.max(amount(parsed.levels?.[id]), Number(owned.includes(id)))),
    ])),
    skin: equipped(parsed.skin, "skin", "violet"),
    accessory: equipped(parsed.accessory, "accessory", "bare"),
    updatedAt: amount(parsed.updatedAt),
    startedOffline: parsed.startedOffline === true,
  };
}

function reconcileOfflineStart(remote) {
  if (remote) {
    progress.balance = Math.min(Number.MAX_SAFE_INTEGER, progress.balance + remote.balance);
    progress.record = Math.max(progress.record, remote.record);
    progress.owned = [...new Set([...progress.owned, ...remote.owned])];
    for (const id of Object.keys(initialProgress.levels)) {
      progress.levels[id] = Math.max(progress.levels[id], remote.levels[id]);
    }
    if (progress.skin === initialProgress.skin) progress.skin = remote.skin;
    if (progress.accessory === initialProgress.accessory) progress.accessory = remote.accessory;
  }
  progress.startedOffline = false;
  progress.updatedAt = Math.max(Date.now(), progress.updatedAt + 1, (remote?.updatedAt ?? 0) + 1);
  revision++;
  writeCache(JSON.stringify(progress), progress.updatedAt);
  saveDevice();
  updateStats();
  if ($("shop").open) renderShop();
}

function storageRequest(storage, method, ...args) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Storage timed out")), 4500);
    try {
      storage[method](storageKey, ...args, (error, value) => {
        clearTimeout(timeout);
        if (error) reject(error);
        else resolve(value);
      });
    } catch (error) {
      clearTimeout(timeout);
      reject(error);
    }
  });
}

function writeCache(value, timestamp) {
  if (!cacheKey) return;
  try {
    localStorage.setItem(cacheKey, value);
    localTimestamp = timestamp;
  } catch {
    // DeviceStorage and CloudStorage can still work when the WebView blocks localStorage.
  }
}

function storedOnDevice() {
  return Math.max(localTimestamp, deviceTimestamp) >= progress.updatedAt;
}

function showSaveStatus(message) {
  $("save-status").textContent = message;
}

function showBackupStatus() {
  const reason = cloud ? " · облако Telegram не подтвердило запись" : "";
  const location = inTelegram ? "на устройстве" : "в браузере";
  if (storedOnDevice()) showSaveStatus(`Прогресс сохранён ${location}${reason}`);
  else if (savingDevice) showSaveStatus("Сохраняем на устройстве…");
  else showSaveStatus(cloud ? "Прогресс пока не сохранён. Повторяем…" : "Хранилище недоступно · прогресс не сохранён");
}

async function saveDevice() {
  if (!device || savingDevice || deviceTimestamp >= progress.updatedAt) return;
  const timestamp = progress.updatedAt;
  savingDevice = true;
  try {
    if (await storageRequest(device, "setItem", JSON.stringify(progress)) !== true) return;
    deviceTimestamp = timestamp;
    if (!saving && (!cloud || savedRevision !== revision)) showBackupStatus();
  } catch {
    // The local WebView cache and the cloud retry are independent of DeviceStorage.
  } finally {
    savingDevice = false;
    if (timestamp !== progress.updatedAt) saveDevice();
    else if (!cloud && !storedOnDevice()) showBackupStatus();
  }
}

async function loadProgress() {
  showSaveStatus("Загружаем прогресс…");
  let cached = null;
  try {
    if (cacheKey) cached = readProgress(localStorage.getItem(cacheKey));
    if (cached) localTimestamp = cached.updatedAt;
  } catch {
    // The WebView's localStorage may be blocked.
  }
  const read = async (storage) => storage ? readProgress(await storageRequest(storage, "getItem")) : null;
  const [remoteResult, deviceResult] = await Promise.allSettled([read(cloud), read(device)]);
  cloudLoaded = Boolean(cloud && remoteResult.status === "fulfilled");
  const remote = cloudLoaded ? remoteResult.value : null;
  const backup = deviceResult.status === "fulfilled" ? deviceResult.value : null;
  if (backup) {
    deviceTimestamp = backup.updatedAt;
    if (!cached || backup.updatedAt > cached.updatedAt) cached = backup;
  }
  const pending = Boolean(cloud && cached && (cached.startedOffline || !cloudLoaded || !remote || cached.updatedAt > remote.updatedAt));
  progress = pending ? cached : (remote ?? cached ?? {
    ...initialProgress,
    levels: { ...initialProgress.levels },
    startedOffline: Boolean(cloud && !cloudLoaded),
  });
  if (remote || cached) {
    writeCache(JSON.stringify(progress), progress.updatedAt);
    saveDevice();
  }
  loaded = true;
  updateStats();
  for (const id of ["open-shop", "open-card", "spin-up", "spin-down"]) $(id).disabled = false;
  if (cloudLoaded && remote && !pending) showSaveStatus("Прогресс загружен из Telegram");
  else if (cached) showBackupStatus();
  else if (cloud && !cloudLoaded) showSaveStatus("Облако Telegram недоступно · сохраняем на устройстве");
  else showSaveStatus("Очки сохраняются автоматически после полного оборота");
  if (pending) {
    revision++;
    saveProgress();
  }
}

function markChanged() {
  progress.updatedAt = Math.max(Date.now(), progress.updatedAt + 1);
  revision++;
  writeCache(JSON.stringify(progress), progress.updatedAt);
  saveDevice();
  saveProgress();
}

async function saveProgress() {
  if (!loaded || saving || revision === savedRevision) return;
  if (!cloud) {
    if (storedOnDevice()) savedRevision = revision;
    showBackupStatus();
    return;
  }
  clearTimeout(saveTimer);
  saving = true;
  showSaveStatus("Сохраняем в Telegram…");
  try {
    if (!cloudLoaded || progress.startedOffline) {
      const remote = readProgress(await storageRequest(cloud, "getItem"));
      cloudLoaded = true;
      if (progress.startedOffline) {
        reconcileOfflineStart(remote);
      } else if (remote && remote.updatedAt >= progress.updatedAt) {
        progress = remote;
        savedRevision = revision;
        writeCache(JSON.stringify(progress), progress.updatedAt);
        saveDevice();
        updateStats();
        if ($("shop").open) renderShop();
        showSaveStatus("Прогресс загружен из Telegram");
        return;
      }
    }
    const snapshot = JSON.stringify(progress);
    const version = revision;
    if (await storageRequest(cloud, "setItem", snapshot) !== true) throw new Error("Cloud write rejected");
    if (!cloudVerified) {
      if (await storageRequest(cloud, "getItem") !== snapshot) throw new Error("Cloud read-back mismatch");
      cloudVerified = true;
    }
    savedRevision = version;
    if (savedRevision === revision) showSaveStatus("Прогресс сохранён в Telegram");
  } catch {
    cloudVerified = false;
    showBackupStatus();
  } finally {
    saving = false;
    if (savedRevision !== revision) saveTimer = setTimeout(saveProgress, cloudVerified ? 500 : 3500);
  }
}

const rotor = $("rotor");
const context = rotor.getContext("2d");
let angle = 0;
let velocity = 0;
let travel = 0;
let score = 0;
let stopped = true;
const resonanceWindow = 0.18;
const flashDuration = 0.38;
let combo = 0;
let comboReward = 0;
let lastHitTurn = null;
let lastHitDirection = 0;
let resonance = 0;
let pendingImpulse = 0;
let bearingNotice = 0;
let hatStretch = 0;
let hatSpringSpeed = 0;
let lastFrame = 0;
let gesture;

function phaseDistance() {
  return Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle)));
}

function bearingSpeedLimit(level) {
  return 4 + 2 * level;
}

function bearingAccelerationLimit(level) {
  return 10 + 3 * level;
}

function push(direction, force) {
  if (!loaded) return;
  if (stopped) {
    stopped = false;
    score = 0;
    travel = 0;
    combo = 0;
    comboReward = 0;
    lastHitTurn = null;
    resonance = 0;
    updateCombo();
    updateStats();
  }
  const speed = Math.abs(velocity);
  const turn = Math.round(angle / tau);
  const aligned = speed > 1.5 && direction === Math.sign(velocity) && phaseDistance() < resonanceWindow;
  const hit = aligned && turn !== lastHitTurn;
  if (hit) {
    const consecutive = lastHitTurn === turn - direction && lastHitDirection === direction;
    combo = consecutive ? combo + 1 : 1;
    lastHitTurn = turn;
    lastHitDirection = direction;
    comboReward = Math.max(comboReward, Math.min(20, combo * 2));
    resonance = flashDuration;
    updateCombo();
    telegram?.HapticFeedback?.impactOccurred("light");
  }
  const bonus = hit ? 2.45 + Math.min(combo, 4) * 0.2 : 1;
  const resistance = 1 + (speed / (7 + progress.levels.bearing * 0.55)) ** 2;
  const upgrade = 0.39 + progress.levels.spokes * 0.126;
  const impulse = force * bonus * upgrade / resistance;
  const buffer = bearingAccelerationLimit(progress.levels.bearing) * 0.25;
  pendingImpulse = Math.max(-buffer, Math.min(buffer, pendingImpulse + direction * impulse));
}

function cursorAngle(event) {
  const area = rotor.getBoundingClientRect();
  const x = event.clientX - area.left - area.width / 2;
  const y = event.clientY - area.top - area.height / 2;
  return Math.hypot(x, y) >= area.width * 0.12 ? Math.atan2(y, x) : null;
}

rotor.addEventListener("pointerdown", (event) => {
  const start = cursorAngle(event);
  if (!loaded || gesture || event.button !== 0 || start === null) return;
  rotor.setPointerCapture(event.pointerId);
  gesture = { id: event.pointerId, angle: start, distance: 0, time: event.timeStamp };
});

rotor.addEventListener("pointermove", (event) => {
  if (gesture?.id !== event.pointerId) return;
  const next = cursorAngle(event);
  if (next === null || gesture.angle === null) {
    gesture.angle = next;
    gesture.distance = 0;
    gesture.time = event.timeStamp;
    return;
  }
  const delta = next - gesture.angle;
  gesture.distance += Math.atan2(Math.sin(delta), Math.cos(delta));
  gesture.angle = next;
  if (Math.abs(gesture.distance) < 0.19) return;
  const angularSpeed = Math.abs(gesture.distance) / Math.max(0.018, (event.timeStamp - gesture.time) / 1000);
  push(Math.sign(gesture.distance), Math.min(1.7, angularSpeed * 0.34));
  gesture.distance = 0;
  gesture.time = event.timeStamp;
});

rotor.addEventListener("lostpointercapture", (event) => {
  if (gesture?.id === event.pointerId) gesture = undefined;
});

rotor.addEventListener("keydown", (event) => {
  const direction = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
  if (!direction) return;
  event.preventDefault();
  if (!event.repeat) push(direction, 2.35);
});

$("spin-up").addEventListener("click", () => push(-1, 2.35));
$("spin-down").addEventListener("click", () => push(1, 2.35));

rotor.addEventListener("wheel", (event) => {
  if (!loaded || event.ctrlKey || !event.deltaY) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rotor.clientHeight : 1;
  const force = Math.min(2.35, Math.abs(event.deltaY) * unit / 42);
  push(Math.sign(event.deltaY), force);
}, { passive: false });

document.addEventListener("dragstart", (event) => event.preventDefault());

function updateStats() {
  $("balance").textContent = format.format(progress.balance);
  $("record").textContent = format.format(progress.record);
  $("score").textContent = format.format(score);
}

function updateCombo() {
  $("combo").textContent = combo ? `×${combo}` : "—";
}

function tick(dt) {
  resonance = Math.max(0, resonance - dt);
  bearingNotice = Math.max(0, bearingNotice - dt);
  if (!stopped) {
    const speed = Math.abs(velocity);
    const level = progress.levels.bearing;
    const damping = 0.74 * 0.86 ** level + speed * 0.021 / (1 + level * 0.1);
    const friction = 0.41 * 0.9 ** level;
    const coast = Math.sign(velocity) * Math.max(0, speed * Math.exp(-damping * dt) - friction * dt);
    const thrust = Math.sign(pendingImpulse) * Math.min(Math.abs(pendingImpulse), bearingAccelerationLimit(level) * dt);
    pendingImpulse -= thrust;
    const speedLimit = bearingSpeedLimit(level);
    const nextVelocity = coast + thrust;
    velocity = Math.max(-speedLimit, Math.min(speedLimit, nextVelocity));
    if (velocity !== nextVelocity) {
      bearingNotice = 1.1;
      pendingImpulse = 0;
    }
    const displacement = velocity * dt;
    angle += displacement;
    const nextHitAngle = (lastHitTurn + lastHitDirection) * tau;
    const passedNextHit = (angle - nextHitAngle) * lastHitDirection > resonanceWindow;
    if (combo && (velocity * lastHitDirection < 0 || passedNextHit)) {
      combo = 0;
      updateCombo();
    }
    travel += Math.abs(displacement);
    if (travel >= tau) {
      const points = 4 + Math.floor(speed / 5) + comboReward;
      comboReward = 0;
      travel -= tau;
      score += points;
      progress.balance += points;
      progress.record = Math.max(progress.record, score);
      updateStats();
      markChanged();
      if ($("shop").open) renderShop();
    }
    if (Math.abs(velocity) < 0.18 && !pendingImpulse) {
      velocity = 0;
      stopped = true;
      combo = 0;
      updateCombo();
      saveProgress();
    }
  }

  const target = Math.min(0.56, Math.max(0, (Math.abs(velocity) - 6) * 0.059));
  hatSpringSpeed += ((target - hatStretch) * 64 - hatSpringSpeed * 8) * dt;
  hatStretch = Math.max(0, hatStretch + hatSpringSpeed * dt);
  if (!hatStretch && hatSpringSpeed < 0) hatSpringSpeed = 0;
}

function drawStar(ctx, x, y, radius, rotation, colors, accessory, speed, stretch, flash = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.lineWidth = radius * 0.072;
  ctx.lineJoin = "round";
  ctx.strokeStyle = colors[1];
  ctx.shadowColor = colors[0];
  ctx.shadowBlur = radius * (0.22 + Math.abs(speed) * 0.019);
  ctx.beginPath();
  for (let triangle = 0; triangle < 2; triangle++) {
    for (let point = 0; point < 3; point++) {
      const a = -Math.PI / 2 + triangle * step + point * tau / 3;
      const px = Math.cos(a) * radius;
      const py = Math.sin(a) * radius;
      if (point === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.lineWidth = radius * 0.028;
  ctx.strokeStyle = colors[0];
  ctx.stroke();
  ctx.fillStyle = colors[1];
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.065, 0, tau);
  ctx.fill();
  if (flash > 0) {
    ctx.save();
    ctx.globalAlpha = flash;
    ctx.strokeStyle = "#fff2ac";
    ctx.shadowColor = "#ffb13b";
    ctx.shadowBlur = radius * 0.38;
    ctx.lineWidth = radius * 0.095;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-radius * 0.24, -radius * 0.584);
    ctx.lineTo(0, -radius);
    ctx.lineTo(radius * 0.24, -radius * 0.584);
    ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = "#ffda99";
  ctx.strokeStyle = "#211932";
  ctx.lineWidth = radius * 0.024;
  ctx.beginPath();
  ctx.arc(0, -radius * 0.84, radius * 0.062, 0, tau);
  ctx.fill();
  ctx.stroke();

  if (accessory === "hat") {
    const lift = radius * stretch;
    const lag = -Math.sign(speed) * lift * 0.46;
    ctx.strokeStyle = "#ffcf8c";
    ctx.lineWidth = radius * 0.025;
    ctx.beginPath();
    ctx.moveTo(0, -radius * 0.91);
    ctx.lineTo(lag, -radius - lift);
    ctx.stroke();
    ctx.translate(lag, -radius - lift);
    ctx.rotate(-Math.sign(speed) * stretch * 0.8);
    ctx.fillStyle = "#ffcf8c";
    ctx.fillRect(-radius * 0.23, -radius * 0.02, radius * 0.46, radius * 0.07);
    ctx.fillRect(-radius * 0.14, -radius * 0.22, radius * 0.28, radius * 0.22);
    ctx.fillStyle = "#ad5777";
    ctx.fillRect(-radius * 0.14, -radius * 0.07, radius * 0.28, radius * 0.055);
  }
  if (accessory === "ribbons") {
    ctx.translate(0, -radius);
    const flow = -Math.sign(speed) * Math.min(1, Math.abs(speed) / 11);
    for (const [offset, color] of [[-0.045, "#fb8db3"], [0.045, "#83dcff"]]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = radius * 0.04;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(offset * radius, 0);
      ctx.quadraticCurveTo(radius * flow * 0.42, radius * 0.2, radius * (flow * 0.89 + offset), radius * (0.28 - Math.abs(flow) * 0.42));
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawRotor() {
  const { width } = rotor;
  const center = width / 2;
  const speed = Math.abs(velocity);
  const hot = speed > 1.5 && phaseDistance() < resonanceWindow;
  context.clearRect(0, 0, width, width);
  const glow = context.createRadialGradient(center, center, 16, center, center, center);
  glow.addColorStop(0, "#30234e");
  glow.addColorStop(0.7, "#211932");
  glow.addColorStop(1, "#10101b");
  context.fillStyle = glow;
  context.fillRect(0, 0, width, width);
  for (const radius of [129, 158, 177]) {
    context.strokeStyle = "#51436c";
    context.lineWidth = 1;
    context.beginPath();
    context.arc(center, center, radius, 0, tau);
    context.stroke();
  }
  context.strokeStyle = hot ? "#ffda99" : "#cabbff";
  context.lineWidth = hot ? 6 : 3;
  context.beginPath();
  context.arc(center, center, 177, -Math.PI / 2 - resonanceWindow, -Math.PI / 2 + resonanceWindow);
  context.stroke();
  drawStar(context, center, center, 101, angle % tau, catalog[progress.skin].colors, progress.accessory,
    velocity, hatStretch, resonance / flashDuration);
}

function frame(time) {
  const dt = lastFrame ? Math.min((time - lastFrame) / 1000, 0.05) : 0;
  lastFrame = time;
  tick(dt);
  drawRotor();
  const speed = Math.abs(velocity);
  const speedLimit = bearingSpeedLimit(progress.levels.bearing);
  const rpm = String(Math.round(speed * rpmFactor));
  if ($("rpm").textContent !== rpm) $("rpm").textContent = rpm;
  $("speed").value = speed / speedLimit;
  const hint = resonance > 0 ? "Резонанс!" : bearingNotice
    ? progress.levels.bearing < maxLevel ? "Слабый подшипник · улучши в магазине" : "Предельная скорость подшипника"
    : stopped ? "Проведи по кругу или нажми стрелку" : "Поймай отмеченный луч у метки";
  if ($("rhythm").textContent !== hint) $("rhythm").textContent = hint;
  requestAnimationFrame(frame);
}

let category = "upgrade";

function renderShop() {
  $("shop-balance").textContent = `${format.format(progress.balance)} очков`;
  for (const tab of document.querySelectorAll("[data-category]")) {
    tab.setAttribute("aria-pressed", String(tab.dataset.category === category));
  }
  const focused = document.activeElement?.dataset.item;
  const rows = Object.entries(catalog).filter(([, item]) => item.category === category).map(([id, item]) => {
    const upgrade = item.category === "upgrade";
    const level = upgrade ? progress.levels[id] : 0;
    const cost = upgrade ? Math.ceil(item.cost * 1.55 ** level) : item.cost;
    const owned = item.cost === 0 || progress.owned.includes(id);
    const equipped = !upgrade && progress[category] === id;
    const row = document.createElement("article");
    row.className = "item";
    const description = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = upgrade ? `${item.name} · ${level}/${maxLevel}` : item.name;
    const detail = document.createElement("p");
    detail.textContent = item.detail;
    if (id === "bearing") {
      const currentRpm = Math.round(bearingSpeedLimit(level) * rpmFactor);
      const currentAcceleration = bearingAccelerationLimit(level);
      detail.textContent = `Предел сейчас — ${currentRpm} об/мин и ${currentAcceleration} рад/с².`;
      if (level < maxLevel) {
        const nextRpm = Math.round(bearingSpeedLimit(level + 1) * rpmFactor);
        const nextAcceleration = bearingAccelerationLimit(level + 1);
        detail.textContent += ` На следующем уровне — ${nextRpm} об/мин и ${nextAcceleration} рад/с².`;
      }
    }
    description.append(name, detail);
    const action = document.createElement("button");
    action.type = "button";
    action.dataset.item = id;
    action.disabled = upgrade ? level >= maxLevel || progress.balance < cost
      : equipped || (!owned && progress.balance < cost);
    action.textContent = upgrade ? (level >= maxLevel ? "Максимум" : `Улучшить · ${cost}`)
      : equipped ? "Выбрано" : owned ? "Надеть" : `Купить · ${cost}`;
    action.addEventListener("click", () => {
      if (upgrade ? progress.levels[id] !== level : equipped) return;
      if (upgrade || !owned) {
        if (level >= maxLevel || progress.balance < cost) return;
        progress.balance -= cost;
      }
      if (upgrade) {
        progress.levels[id]++;
      } else {
        if (!owned) progress.owned.push(id);
        progress[category] = id;
      }
      markChanged();
      updateStats();
      renderShop();
    });
    row.append(description, action);
    return row;
  });
  $("items").replaceChildren(...rows);
  if (focused) $("items").querySelector(`[data-item="${focused}"]:enabled`)?.focus();
}

$("open-shop").addEventListener("click", () => {
  renderShop();
  $("shop").showModal();
});
for (const tab of document.querySelectorAll("[data-category]")) {
  tab.addEventListener("click", () => {
    category = tab.dataset.category;
    renderShop();
  });
}

let cardUrl;
let cardRequest = 0;

$("open-card").addEventListener("click", () => {
  const request = ++cardRequest;
  const preview = $("card-image");
  const image = document.createElement("canvas");
  image.width = 1080;
  image.height = 1920;
  const ctx = image.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, 0, image.height);
  gradient.addColorStop(0, "#10101b");
  gradient.addColorStop(0.43, "#382457");
  gradient.addColorStop(1, "#141022");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, image.width, image.height);
  ctx.textAlign = "center";
  ctx.fillStyle = "#e7d9ff";
  ctx.font = "700 66px system-ui";
  ctx.fillText("Раскрути звезду", 540, 335, 940);
  drawStar(ctx, 540, 830, 285, 0, catalog[progress.skin].colors, progress.accessory, 0, 0);
  ctx.font = "600 48px system-ui";
  ctx.fillText("Личный рекорд", 540, 1320);
  ctx.font = "800 190px system-ui";
  ctx.fillText(format.format(progress.record), 540, 1520, 930);
  ctx.font = "500 56px system-ui";
  ctx.fillText("очков", 540, 1615);
  preview.alt = `Личный рекорд: ${format.format(progress.record)} очков`;
  preview.hidden = true;
  $("share").hidden = true;
  $("download").removeAttribute("href");
  $("card-status").textContent = "Готовим PNG…";
  $("card").showModal();
  image.toBlob((blob) => {
    if (!$("card").open || request !== cardRequest) return;
    if (!blob) {
      $("card-status").textContent = "Не удалось создать PNG.";
      return;
    }
    if (cardUrl) URL.revokeObjectURL(cardUrl);
    cardUrl = URL.createObjectURL(blob);
    preview.src = cardUrl;
    preview.hidden = false;
    $("download").href = cardUrl;
    $("card-status").textContent = "";
    const file = new File([blob], "star-record.png", { type: blob.type });
    if (navigator.canShare?.({ files: [file] })) {
      $("share").hidden = false;
      $("share").onclick = async () => {
        try {
          await navigator.share({ files: [file] });
        } catch (error) {
          if (error.name !== "AbortError") $("card-status").textContent = "Можно сохранить PNG и поделиться им из галереи.";
        }
      };
    }
  }, "image/png");
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) saveProgress();
});
window.addEventListener("pagehide", saveProgress);
telegram?.ready();
if (inTelegram) {
  telegram.expand();
  if (telegram.isVersionAtLeast("7.7")) telegram.disableVerticalSwipes();
  telegram.onEvent("deactivated", () => {
    if (loaded && revision) saveDevice();
    saveProgress();
  });
  telegram.onEvent("activated", () => {
    if (loaded && revision) saveDevice();
    saveProgress();
  });
}
loadProgress();
requestAnimationFrame(frame);
