const $ = id => document.getElementById(id);
const icon = name => `<svg aria-hidden="true"><use href="#${name}"/></svg>`;
const places = Object.keys(pools);
const storageKey = "grid.s4.search.v1";
const lowStockLimit = 3;
const kinds = { 装备: "gear", 武器: "weapon", 消耗品: "supply" };
const items = Object.values(pools).flat();
const initial = Object.fromEntries(items.map(item => [item.row, item.count]));
const freshGame = () => ({ counts: { ...initial }, events: [] });
let game = freshGame();
let place = places[0];
let preview = null;
let editing;
let resetAll;
let toastTimer;
let saved;

function notify(message) {
  $("toast").textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").textContent = "", 2600);
}

function restore() {
  try {
    saved = localStorage.getItem(storageKey);
    const data = saved ? JSON.parse(saved) : freshGame();
    if (data.counts[410] === undefined) {
      for (const item of pools["墓地"]) data.counts[item.row] = item.count;
    }
    if (!Array.isArray(data.events) || !items.every(({ row }) =>
      Number.isSafeInteger(data.counts[row]) && data.counts[row] >= 0)) {
      throw new Error("Invalid inventory");
    }
    game = data;
    if (pools[game.place]) place = game.place;
  } catch {
    $("saveStatus").textContent = "读取存档失败";
  }
}

function save() {
  game.place = place;
  try {
    const data = JSON.stringify(game);
    localStorage.setItem(storageKey, data);
    saved = data;
    $("saveStatus").textContent = "已自动保存";
  } catch {
    $("saveStatus").textContent = "未保存";
    notify("无法保存到浏览器，请检查存储设置或剩余空间");
  }
}

function total(location, counts) {
  return pools[location].reduce((sum, item) => sum + counts[item.row], 0);
}

function graveyardStock() {
  // Keep depleted items visible, but hide catalog entries never added since the last reset.
  const stock = { ...initial };
  for (let i = game.events.length - 1; i >= 0; i--) {
    const event = game.events[i];
    if (event.place !== "墓地" || event.undone) continue;
    if (event.action === "重置") break;
    if (event.action === "添加") {
      for (const [row, before, after] of event.changes) stock[row] += after - before;
    }
  }
  return stock;
}

function renderPool() {
  const isGraveyard = place === "墓地";
  const stock = isGraveyard ? graveyardStock() : initial;
  const left = total(place, game.counts);
  const start = total(place, stock);
  $("graveyardForm").hidden = !isGraveyard;
  $("stockLabel").textContent = isGraveyard ? " / 累计入池" : " / 初始";
  $("location").textContent = place;
  $("remaining").textContent = left;
  $("initial").textContent = start;
  $("lowStock").hidden = left > lowStockLimit;
  $("progress").style.width = Math.min(100, left / start * 100) + "%";
  $("items").innerHTML = pools[place].map(({ row, name, kind, number, level }) => {
    if (!stock[row]) return "";
    const current = game.counts[row];
    return `<tr data-row="${row}" class="${current ? "" : "empty"}">
      <td>${number}</td><td>${name}</td><td><span class="tag ${kinds[kind]}">${kind}</span></td>
      <td>${level}</td><td><strong>${current}</strong><span> / ${stock[row]}</span></td>
      <td><button class="icon" aria-label="调整${name}数量">${icon("edit")}</button></td>
    </tr>`;
  }).join("");
}

function lastAction() {
  return game.events.findLast(event =>
    event.changes && !event.undone && event.place === place);
}

function renderHistory() {
  const events = game.events.filter(event => event.place === place);
  $("historyPlace").textContent = place;
  $("undoHere").disabled = !lastAction();
  $("historyList").replaceChildren();
  if (!events.length) {
    $("historyList").innerHTML = '<div class="no-log"><img src="journal.svg" alt="">暂无操作记录</div>';
    return;
  }
  for (const event of events.reverse()) {
    const entry = document.createElement("article");
    if (event.undone) entry.className = "undone";
    const title = document.createElement("strong");
    title.textContent = event.action + (event.undone ? "（已撤销）" : "");
    const time = document.createElement("time");
    time.textContent = new Date(event.time).toLocaleTimeString("zh-CN", { hour12: false });
    const details = document.createElement("p");
    details.textContent = event.details;
    entry.append(title, time, details);
    $("historyList").append(entry);
  }
  $("historyList").scrollTop = 0;
}

function refresh() {
  clearPreview();
  $("itemNumbers").value = "";
  $("addError").textContent = "";
  renderPool();
  renderHistory();
}

function commit(action, details, changes) {
  for (const [row, , after] of changes) game.counts[row] = after;
  game.events.push({ place, time: Date.now(), action, details, changes });
  save();
  refresh();
  if (action !== "搜索") notify(place + " · " + action + "成功");
}

function undo() {
  const event = lastAction();
  if (!event) return;
  for (const [row, before] of event.changes) game.counts[row] = before;
  event.undone = true;
  game.events.push({
    place: event.place, time: Date.now(), action: "撤销" + event.action, details: event.details
  });
  save();
  refresh();
  notify(`已撤销${event.place}的${event.action}操作`);
}

function search(location, counts, rolls) {
  const rows = pools[location];
  const bottomUp = [...rows].reverse();
  const remaining = { ...counts };
  let size = total(location, counts);
  const results = rolls.map(roll => {
    if (!size) return { roll, item: null };
    const y = Math.random();
    let z;
    if (roll === 1) z = 9 * y;
    else if (roll <= 5) z = 9 + 6 * (roll - 2) + 6 * y;
    else z = 33 + 0.5 * (roll - 7) + 0.5 * y;
    // Each copy occupies 36 / size units. Rounding at Z = 36 must stay in the last slot.
    let offset = Math.min(size - 1, Math.floor(z * size / 36));
    const item = bottomUp.find(({ row }) => {
      offset -= remaining[row];
      return offset < 0;
    });
    remaining[item.row]--;
    size--;
    return { roll, item };
  });
  return { results, changes: diff(rows, remaining) };
}

function diff(rows, next) {
  return rows.filter(({ row }) => game.counts[row] !== next[row])
    .map(({ row }) => [row, game.counts[row], next[row]]);
}

function clearPreview() {
  preview = null;
  $("preview").replaceChildren();
  $("searchError").textContent = "";
  $("cancelPreview").hidden = true;
  $("searchButton").innerHTML = icon("search") + "预览结果";
}

function resultName(item) {
  return item ? item.number + " " + item.name : "空";
}

$("searchForm").onsubmit = event => {
  event.preventDefault();
  if (preview) {
    const details = preview.results.map(({ roll, item }) => roll + " → " + resultName(item)).join("，");
    $("rolls").value = "";
    commit("搜索", details, preview.changes);
    return;
  }
  const tokens = $("rolls").value.trim().split(/[\s,，、]+/);
  const rolls = tokens.map(Number);
  if (rolls.includes(6) || tokens.some((value, i) => !/^\d+$/.test(value) || rolls[i] < 1 || rolls[i] > 12)) {
    $("searchError").textContent = rolls.includes(6)
      ? "6 不是最终点数，请改填 7～12"
      : "请输入 1～5 或 7～12 的整数，多个点数用空格分隔";
    $("rolls").focus();
    return;
  }
  preview = search(place, game.counts, rolls);
  $("preview").innerHTML = preview.results.map(({ roll, item }) =>
    `<div><span>${roll}</span> → <strong>${resultName(item)}</strong></div>`
  ).join("");
  $("cancelPreview").hidden = false;
  $("searchButton").innerHTML = icon("check") + "确认搜索";
};

$("rolls").oninput = clearPreview;
$("cancelPreview").onclick = clearPreview;
$("undoHere").onclick = undo;

function renderPlaces() {
  const query = $("placeSearch").value.trim();
  const matches = places.filter(name => name.includes(query));
  $("noPlaces").hidden = matches.length > 0;
  $("choices").innerHTML = matches.map(name => {
    const left = total(name, game.counts);
    const badge = left <= lowStockLimit ? '<span class="low-stock">空空如也</span>' : "";
    return `<button aria-pressed="${name === place}" data-name="${name}">${name}<small>${left} 件${badge}</small></button>`;
  }).join("");
}

$("switch").onclick = () => {
  $("placeSearch").value = "";
  renderPlaces();
  $("places").showModal();
};

$("placeSearch").oninput = event => {
  if (!event.isComposing) renderPlaces();
};
$("placeSearch").addEventListener("compositionend", renderPlaces);
$("placeSearch").onkeydown = event => {
  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
  if ($("choices").childElementCount === 1) {
    event.preventDefault();
    $("choices").firstElementChild.click();
  }
};

function renderTreasure() {
  const query = $("treasureQuery").value.trim().toLowerCase();
  const summary = $("treasureSummary");
  const results = $("treasureResults");
  results.replaceChildren();
  results.hidden = true;
  summary.hidden = !query;
  if (!query) return;

  const item = [...graveyardItems.values()].find(item =>
    String(item.number) === query || item.name.toLowerCase() === query);
  summary.textContent = "空";
  if (!item) return;

  for (const name of places) {
    const count = pools[name].reduce((sum, { number, row }) =>
      number === item.number ? sum + game.counts[row] : sum, 0);
    if (!count) continue;
    const button = document.createElement("button");
    button.dataset.name = name;
    button.innerHTML = `${name}<small>${count} 件</small>`;
    results.append(button);
  }
  if (results.childElementCount) {
    summary.textContent = `${resultName(item)} · ${results.childElementCount} 个地点`;
    results.hidden = false;
  }
}

$("openTreasure").onclick = () => {
  $("treasureQuery").value = "";
  renderTreasure();
  $("treasure").showModal();
};
$("treasureQuery").oninput = event => {
  if (!event.isComposing) renderTreasure();
};
$("treasureQuery").addEventListener("compositionend", renderTreasure);

function selectPlace(event) {
  const button = event.target.closest("button");
  if (!button) return;
  button.closest("dialog").close();
  if (place === button.dataset.name) return;
  place = button.dataset.name;
  $("rolls").value = "";
  save();
  refresh();
}

$("choices").onclick = selectPlace;
$("treasureResults").onclick = selectPlace;

$("itemNumbers").oninput = () => $("addError").textContent = "";
$("graveyardForm").onsubmit = event => {
  event.preventDefault();
  const tokens = $("itemNumbers").value.trim().split(/[\s,，、]+/);
  const invalid = tokens.filter(token => !/^\d+$/.test(token) || !graveyardItems.has(Number(token)));
  if (invalid.length) {
    $("addError").textContent = tokens[0] ? "无效道具序号：" + [...new Set(invalid)].join("、") : "请输入道具序号";
    return;
  }
  if (!Number.isSafeInteger(total(place, game.counts) + tokens.length)) {
    $("addError").textContent = "数量过大，请重新输入";
    return;
  }
  const next = { ...game.counts };
  for (const token of tokens) next[graveyardItems.get(Number(token)).row]++;
  const changes = diff(pools[place], next);
  const details = pools[place].filter(item => next[item.row] > game.counts[item.row])
    .map(item => `${resultName(item)} +${next[item.row] - game.counts[item.row]}`).join("，");
  commit("添加", details, changes);
};

$("items").onclick = event => {
  const row = event.target.closest("tr");
  if (!row) return;
  editing = pools[place].find(item => item.row === Number(row.dataset.row));
  $("itemName").textContent = `${editing.number} ${editing.name} · 剩余 ${game.counts[editing.row]} 件`;
  $("editForm").mode.value = "add";
  $("quantity").value = "1";
  $("editError").textContent = "";
  $("editor").showModal();
  $("quantity").select();
};

$("editForm").oninput = () => $("editError").textContent = "";
$("editForm").onsubmit = event => {
  event.preventDefault();
  const raw = $("quantity").value.trim();
  const quantity = Number(raw);
  const add = $("editForm").mode.value === "add";
  const before = game.counts[editing.row];
  const after = before + (add ? quantity : -quantity);
  if (!/^\d+$/.test(raw) || quantity < 1 || !Number.isSafeInteger(quantity)) {
    $("editError").textContent = "请输入有效的正整数";
  } else if (after < 0) {
    $("editError").textContent = `仅剩 ${before} 件，无法删除 ${quantity} 件`;
  } else if (!Number.isSafeInteger(after) || !Number.isSafeInteger(total(place, game.counts) + after - before)) {
    $("editError").textContent = "数量过大，请重新输入";
  } else {
    $("editor").close();
    commit(add ? "添加" : "删除", `${resultName(editing)} ${add ? "+" : "−"}${quantity}（${before} → ${after}）`,
      [[editing.row, before, after]]);
  }
};

function askReset(all) {
  resetAll = all;
  $("resetTitle").textContent = all ? "全局重开？" : `重置${place}？`;
  $("resetMessage").textContent = all
    ? "所有地点将恢复初始数量，本局历史记录将全部清空。此操作无法撤销。"
    : `仅恢复${place}的初始道具数量，不影响其他地点。此操作可以撤销。`;
  $("confirmReset").textContent = all ? "确认全局重开" : "确认重置";
  $("confirmReset").classList.toggle("danger", all);
  $("resetDialog").showModal();
}

$("newGame").onclick = () => askReset(true);
$("resetHere").onclick = () => askReset(false);
$("confirmReset").onclick = () => {
  $("resetDialog").close();
  $("rolls").value = "";
  if (resetAll) {
    game = freshGame();
    save();
    refresh();
    notify("已开始新一局");
  } else {
    commit("重置", "恢复初始搜索池", diff(pools[place], initial));
  }
};

document.querySelectorAll(".close").forEach(button => {
  button.onclick = () => button.closest("dialog").close();
});

window.addEventListener("storage", event => {
  if (event.key !== storageKey && event.key !== null) return;
  if (localStorage.getItem(storageKey) === saved) return;
  document.querySelector("dialog[open]")?.close();
  restore();
  refresh();
  notify("已同步其他标签页的进度");
});

restore();
refresh();
