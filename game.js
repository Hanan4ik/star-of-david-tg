const $ = (id) => document.getElementById(id);
const tau = Math.PI * 2;
const step = tau / 6;
const maxSpeed = 24;
const format = new Intl.NumberFormat("ru");
const telegram = window.Telegram?.WebApp;
const inTelegram = Boolean(telegram?.initData);
const cloud = inTelegram && telegram.isVersionAtLeast("6.9") ? telegram.CloudStorage : null;
const storageKey = "star_progress_v1";

const catalog = {
  bearing: { category: "upgrade", name: "Подшипник", cost: 35, detail: "Звезда медленнее теряет скорость." },
  spokes: { category: "upgrade", name: "Лёгкие лучи", cost: 75, detail: "Каждый толчок сильнее разгоняет звезду." },
  violet: { category: "skin", name: "Сиреневый лёд", cost: 0, colors: ["#7d62ff", "#e7d9ff"], detail: "Холодное сиреневое свечение." },
  rose: { category: "skin", name: "Розовый неон", cost: 45, colors: ["#de4ca0", "#ffcbde"], detail: "Розовый контур и тёплое свечение." },
  gold: { category: "skin", name: "Янтарь", cost: 90, colors: ["#ec904a", "#ffe4a3"], detail: "Янтарный контур и золотые блики." },
  bare: { category: "accessory", name: "Без аксессуара", cost: 0, detail: "Звезда без украшений." },
  hat: { category: "accessory", name: "Шляпа на резинке", cost: 20, detail: "На малой скорости сидит на луче. На высокой слетает и держится на резинке." },
  ribbons: { category: "accessory", name: "Ленты", cost: 55, detail: "Свисают с луча, а при разгоне вытягиваются в длинный шлейф." },
};

const initialProgress = { balance: 0, record: 0, owned: [], skin: "violet", accessory: "bare" };
let progress = { ...initialProgress };
let loaded = false;
let revision = 0;
let savedRevision = 0;
let saving = false;
let saveTimer;

function readProgress(raw) {
  if (!raw) return { ...initialProgress };
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object") return { ...initialProgress };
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
    owned,
    skin: equipped(parsed.skin, "skin", "violet"),
    accessory: equipped(parsed.accessory, "accessory", "bare"),
  };
}

function getCloudProgress() {
  return new Promise((resolve, reject) => {
    cloud.getItem(storageKey, (error, value) => error ? reject(error) : resolve(value));
  });
}

async function loadProgress() {
  $("save-status").textContent = "Загружаем прогресс…";
  try {
    if (inTelegram && !cloud) throw new Error("CloudStorage unavailable");
    const raw = cloud ? await getCloudProgress() : localStorage.getItem(storageKey);
    progress = readProgress(raw);
  } catch {
    $("save-status").textContent = cloud
      ? "Не удалось загрузить прогресс."
      : inTelegram ? "Для облачного сохранения обнови Telegram." : "Хранилище браузера недоступно.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Повторить";
    retry.addEventListener("click", loadProgress);
    $("save-status").append(" ", retry);
    return;
  }
  loaded = true;
  updateStats();
  $("open-shop").disabled = false;
  $("open-card").disabled = false;
  $("save-status").textContent = cloud ? "Прогресс в облаке Telegram" : "Прогресс в этом браузере";
}

function markChanged(immediate = false) {
  revision++;
  if (immediate) saveProgress();
  else if (!saveTimer && !saving) saveTimer = setTimeout(saveProgress, 1500);
}

function saveProgress() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (!loaded || saving || revision === savedRevision) return;
  const snapshot = JSON.stringify(progress);
  const version = revision;
  saving = true;
  const complete = (ok) => {
    saving = false;
    if (ok) savedRevision = version;
    $("save-status").textContent = ok
      ? cloud ? "Прогресс сохранён в Telegram" : "Прогресс сохранён в браузере"
      : "Сохранение не удалось. Повторяем…";
    if (savedRevision !== revision) saveTimer = setTimeout(saveProgress, ok ? 500 : 3000);
  };
  try {
    if (cloud) {
      cloud.setItem(storageKey, snapshot, (error, stored) => complete(!error && stored));
    } else {
      localStorage.setItem(storageKey, snapshot);
      complete(true);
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
let hatStretch = 0;
let hatSpringSpeed = 0;
let lastFrame = 0;
let gesture;

function phaseDistance() {
  return Math.abs(Math.round(angle / step) * step - angle);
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
  const resistance = 1 + (speed / 7) ** 2;
  const upgrade = progress.owned.includes("spokes") ? 1.25 : 1;
  const impulse = force * bonus * upgrade / resistance;
  velocity = Math.max(-maxSpeed, Math.min(maxSpeed, velocity + direction * impulse));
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

function updateStats() {
  $("balance").textContent = format.format(progress.balance);
  $("record").textContent = format.format(progress.record);
  $("score").textContent = format.format(score);
}

function tick(dt) {
  resonance = Math.max(0, resonance - dt);
  if (!resonance) rhythmChain = 0;
  if (!stopped) {
    const speed = Math.abs(velocity);
    const damping = (progress.owned.includes("bearing") ? 0.19 : 0.28) + speed * 0.021;
    velocity = Math.sign(velocity) * Math.max(0, speed * Math.exp(-damping * dt) - 0.19 * dt);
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
    if (Math.abs(velocity) < 0.18) {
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
  const rpm = String(Math.round(speed * 60 / tau));
  if ($("rpm").textContent !== rpm) $("rpm").textContent = rpm;
  $("speed").value = speed / maxSpeed;
  const hint = resonance > 0 ? "Резонанс!" : stopped ? "Проведи пальцем по кругу" : "Поймай луч у метки";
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
    const owned = item.cost === 0 || progress.owned.includes(id);
    const equipped = category === "upgrade" ? owned : progress[category] === id;
    const row = document.createElement("article");
    row.className = "item";
    const description = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = item.name;
    const detail = document.createElement("p");
    detail.textContent = item.detail;
    description.append(name, detail);
    const action = document.createElement("button");
    action.type = "button";
    action.dataset.item = id;
    action.disabled = equipped || (!owned && progress.balance < item.cost);
    action.textContent = equipped ? (category === "upgrade" ? "Куплено" : "Выбрано")
      : owned ? "Надеть" : `Купить · ${item.cost}`;
    action.addEventListener("click", () => {
      if (!owned) {
        if (progress.balance < item.cost) return;
        progress.balance -= item.cost;
        progress.owned.push(id);
      }
      if (category !== "upgrade") progress[category] = id;
      markChanged(true);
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
if (inTelegram) telegram.expand();
loadProgress();
requestAnimationFrame(frame);
