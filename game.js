const $ = (id) => document.getElementById(id);
const tau = Math.PI * 2;
const step = tau / 6;
const rpmFactor = 60 / tau;
const format = new Intl.NumberFormat("ru");
const telegram = window.Telegram?.WebApp;
const inTelegram = Boolean(telegram?.initData);
const cloud = inTelegram && telegram.isVersionAtLeast("6.9") ? telegram.CloudStorage : null;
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

const initialProgress = { balance: 0, record: 0, owned: [], levels: { bearing: 0, spokes: 0 }, skin: "violet", accessory: "bare", updatedAt: 0 };
let progress = { ...initialProgress };
let loaded = false;
let cloudLoaded = false;
let revision = 0;
let savedRevision = 0;
let saving = false;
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
  };
}

function getCloudProgress() {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("CloudStorage timed out")), 4500);
    try {
      cloud.getItem(storageKey, (error, value) => {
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

function writeCache(value) {
  if (!cacheKey) return false;
  try {
    localStorage.setItem(cacheKey, value);
    return true;
  } catch {
    return false;
  }
}

async function loadProgress() {
  $("save-status").textContent = "Загружаем прогресс…";
  let cached = null;
  let remote = null;
  try {
    if (cacheKey) cached = readProgress(localStorage.getItem(cacheKey));
  } catch {
    // A Telegram user can still restore from the cloud if the device cache is unavailable.
  }
  if (cloud) {
    try {
      remote = readProgress(await getCloudProgress());
      cloudLoaded = true;
    } catch {
      cloudLoaded = false;
    }
  }
  if (cloud && !cloudLoaded && !cached) {
    $("save-status").textContent = "Не удалось загрузить прогресс из Telegram.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Повторить";
    retry.addEventListener("click", loadProgress);
    $("save-status").append(" ", retry);
    return;
  }
  const pending = Boolean(cloud && cached && (!cloudLoaded || !remote || cached.updatedAt > remote.updatedAt));
  progress = pending ? cached : (remote ?? cached ?? { ...initialProgress, levels: { ...initialProgress.levels } });
  if (remote || cached) writeCache(JSON.stringify(progress));
  loaded = true;
  updateStats();
  $("open-shop").disabled = false;
  $("open-card").disabled = false;
  $("save-status").textContent = cloud
    ? "Прогресс в облаке Telegram"
    : inTelegram ? "Сохранение на устройстве. Для облака обнови Telegram." : "Прогресс в этом браузере";
  if (pending) {
    revision++;
    saveProgress();
  }
}

function markChanged() {
  progress.updatedAt = Math.max(Date.now(), progress.updatedAt + 1);
  revision++;
  if (cloud) writeCache(JSON.stringify(progress));
  saveProgress();
}

async function saveProgress() {
  if (!loaded || saving || revision === savedRevision) return;
  clearTimeout(saveTimer);
  saving = true;
  if (cloud) $("save-status").textContent = "Сохраняем в Telegram…";
  if (cloud && !cloudLoaded) {
    try {
      const remote = readProgress(await getCloudProgress());
      cloudLoaded = true;
      if (remote && remote.updatedAt >= progress.updatedAt) {
        progress = remote;
        savedRevision = revision;
        saving = false;
        writeCache(JSON.stringify(progress));
        updateStats();
        if ($("shop").open) renderShop();
        $("save-status").textContent = "Прогресс загружен из Telegram";
        return;
      }
    } catch {
      saving = false;
      $("save-status").textContent = "Telegram недоступен. Повторяем синхронизацию…";
      saveTimer = setTimeout(saveProgress, 3000);
      return;
    }
  }
  const snapshot = JSON.stringify(progress);
  const version = revision;
  const complete = (ok) => {
    saving = false;
    if (ok) savedRevision = version;
    $("save-status").textContent = ok
      ? cloud ? "Прогресс сохранён в Telegram" : inTelegram ? "Прогресс сохранён на устройстве" : "Прогресс сохранён в браузере"
      : "Сохранение не удалось. Повторяем…";
    if (savedRevision !== revision) saveTimer = setTimeout(saveProgress, ok ? 500 : 3000);
  };
  try {
    if (cloud) {
      cloud.setItem(storageKey, snapshot, (error, stored) => complete(!error && stored));
    } else {
      complete(writeCache(snapshot));
    }
  } catch {
    complete(false);
  }
}

const rotor = $("rotor");
const context = rotor.getContext("2d");
let angle = 0;
let velocity = 0;
let travel = 0;
let score = 0;
let stopped = true;
let rhythmChain = 0;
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
    updateStats();
  }
  const speed = Math.abs(velocity);
  const aligned = speed > 1.5 && direction === Math.sign(velocity) && phaseDistance() < 0.18;
  if (aligned && resonance < 0.32) {
    rhythmChain = Math.min(rhythmChain + 1, 4);
    resonance = 0.68;
    telegram?.HapticFeedback?.impactOccurred("light");
  }
  const bonus = aligned ? 2.45 + rhythmChain * 0.2 : 1;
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
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  if (!event.repeat) push(event.key === "ArrowRight" ? 1 : -1, 2.35);
});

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

function tick(dt) {
  resonance = Math.max(0, resonance - dt);
  bearingNotice = Math.max(0, bearingNotice - dt);
  if (!resonance) rhythmChain = 0;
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
    angle = (angle + displacement) % tau;
    travel += Math.abs(displacement);
    if (travel >= tau) {
      const points = 4 + Math.floor(speed / 5) + (rhythmChain > 0 ? 2 : 0);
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
      saveProgress();
    }
  }

  const target = Math.min(0.56, Math.max(0, (Math.abs(velocity) - 6) * 0.059));
  hatSpringSpeed += ((target - hatStretch) * 64 - hatSpringSpeed * 8) * dt;
  hatStretch = Math.max(0, hatStretch + hatSpringSpeed * dt);
  if (!hatStretch && hatSpringSpeed < 0) hatSpringSpeed = 0;
}

function drawStar(ctx, x, y, radius, rotation, colors, accessory, speed, stretch) {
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
  const hot = speed > 1.5 && phaseDistance() < 0.18;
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
  context.arc(center, center, 177, -Math.PI / 2 - 0.18, -Math.PI / 2 + 0.18);
  context.stroke();
  drawStar(context, center, center, 101, angle, catalog[progress.skin].colors, progress.accessory, velocity, hatStretch);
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
  const hint = bearingNotice
    ? progress.levels.bearing < maxLevel ? "Слабый подшипник · улучши в магазине" : "Предельная скорость подшипника"
    : resonance > 0 ? "Резонанс!" : stopped ? "Проведи пальцем по кругу" : "Поймай отмеченный луч у метки";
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
  telegram.onEvent("deactivated", saveProgress);
  telegram.onEvent("activated", saveProgress);
}
loadProgress();
requestAnimationFrame(frame);
