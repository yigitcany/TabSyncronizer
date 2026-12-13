import { sitePermission } from "./scope.js";

const get = id => document.getElementById(id);
const capture = get("capture");
const transfer = get("transfer");
const images = get("images");
const automatic = get("automatic");
const path = get("path");
const start = get("start");
const stop = get("stop");
const apply = get("apply");

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const permission = sitePermission(tab?.url);
let state;
let busy = false;

function status(text = "", error = false) {
  const element = get("status");
  element.textContent = text;
  element.dataset.error = error;
}

function setBusy(value) {
  busy = value;
  start.disabled = value || !permission;
  stop.disabled = value;
  apply.disabled = value;
  transfer.setAttribute("aria-busy", value);
}

async function request(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error || "Eklenti yanıt vermedi.");
  return response;
}

function item(text, detail, value, checked) {
  const label = document.createElement("label");
  label.className = "check";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.value = value;
  input.checked = checked;
  const content = document.createElement("span");
  content.textContent = text;
  if (detail) {
    const secondary = document.createElement("small");
    secondary.textContent = detail;
    content.append(secondary);
  }
  label.append(input, content);
  return label;
}

function connectBulk(listId, bulkId) {
  const list = get(listId);
  const bulk = get(bulkId);
  const items = () => [...list.querySelectorAll("input")];
  function refresh() {
    const controls = items();
    const count = controls.filter(input => input.checked).length;
    bulk.checked = count > 0 && count === controls.length;
    bulk.indeterminate = count > 0 && count < controls.length;
  }
  bulk.addEventListener("change", () => {
    for (const input of items()) input.checked = bulk.checked;
  });
  list.addEventListener("change", refresh);
  return refresh;
}

const refreshFields = connectBulk("fields", "all-fields");
const refreshTargets = connectBulk("targets", "all-targets");

function render(response) {
  state = response;
  const { config, targets = [] } = response;
  stop.hidden = !config && !response.captureProblem;
  stop.textContent = config ? "Oturumu durdur ve sil" : "Site iznini kaldır";
  transfer.hidden = !config || tab?.windowId !== config.windowId;
  capture.hidden = !permission;
  get("capture-hint").hidden = Boolean(config);
  start.textContent = config?.sourceId === tab?.id ? "Ana sekmedeki veriyi yenile" : "Bu sekmeyi ana yap";
  images.checked = Boolean(config && config.sourceId === tab?.id && config.includeImages);
  get("source").textContent = config ? `Ana sekme · ${new URL(config.address).host}` : "Ana sekme seçilmedi";
  if (!config) return;

  const selected = new Set(config.selectedFields);
  get("fields").replaceChildren(...config.fields.map((field, index) =>
    item(field.label, field.imageCount ? `${field.imageCount} resim` : "", index, selected.has(index))
  ));
  get("targets").replaceChildren(...targets.map(target => {
    const url = new URL(target.address);
    const address = url.pathname + url.search + url.hash;
    return item(target.title || "Sekme", address, target.id, false);
  }));
  refreshFields();
  refreshTargets();
  get("target-controls").hidden = !targets.length;
  get("no-targets").hidden = targets.length > 0;
  get("image-note").hidden = !config.fields.some(field => field.imageCount);
  automatic.checked = Boolean(config.rule);
  get("rule").hidden = !automatic.checked;
  const source = new URL(config.address);
  path.value = config.rule?.path ?? source.pathname;
  const queryKeys = [...new Set(source.searchParams.keys())];
  get("variable-query").replaceChildren(...queryKeys.map(key =>
    item(key || "(adsız)", "", key, config.rule?.variableQuery.includes(key))
  ));
  get("query-fields").hidden = !queryKeys.length;
}

async function perform(work) {
  if (busy) return;
  setBusy(true);
  status();
  try {
    await work();
  } catch (error) {
    status(error.message, true);
  } finally {
    setBusy(false);
  }
}

start.addEventListener("click", () => perform(async () => {
  status("Ana form okunuyor. Tarayıcı sorarsa site erişimine izin verin.");
  let response;
  try {
    response = await request({
      type: "start", tabId: tab.id, address: tab.url, includeImages: images.checked
    });
  } catch (error) {
    if (!state?.config && await chrome.permissions.contains({ origins: [permission] })) {
      stop.hidden = false;
      stop.textContent = "Site iznini kaldır";
    }
    throw error;
  }
  render(response);
  const skipped = response.config.skippedFiles;
  if (skipped) {
    status(`Ana sekme kaydedildi. ${skipped} dosya desteklenen resim biçiminde olmadığı için alınamadı.`);
  } else {
    status("Ana sekme kaydedildi. Aşağıdan ortak alanları ve hedef sekmeleri seçin.");
  }
}));

stop.addEventListener("click", () => perform(async () => {
  await request({ type: "stop" });
  render({});
  status("Oturum durduruldu ve kopyalanan veriler silindi.");
}));

automatic.addEventListener("change", () => {
  get("rule").hidden = !automatic.checked;
});

transfer.addEventListener("submit", event => {
  event.preventDefault();
  void perform(async () => {
    const checked = list => new Set([...get(list).querySelectorAll("input:checked")].map(input => Number(input.value)));
    const selected = checked("targets");
    const response = await request({
      type: "apply",
      revision: state.config.revision,
      windowId: tab.windowId,
      fields: [...checked("fields")],
      targets: state.targets.filter(target => selected.has(target.id)),
      rule: automatic.checked ? {
        path: path.value.trim(),
        variableQuery: [...get("variable-query").querySelectorAll("input:checked")].map(input => input.value)
      } : null
    });
    render(response);
    const { requested, filledTabs, incomplete } = response.summary;
    const parts = [];
    if (requested) parts.push(`${filledTabs}/${requested} hedef sekmede alan dolduruldu.`);
    if (incomplete) parts.push(`${incomplete} sekmede bazı alanlar eşleşmedi veya sekme değişti.`);
    if (response.config.rule) parts.push("Yeni sekmelerde otomatik doldurma açık.");
    if (!parts.length) parts.push("Yeni sekmelerde otomatik doldurma kapalı.");
    status(parts.join(" "));
  });
});

await perform(async () => {
  const response = await request({ type: "status", tabId: tab?.id, address: tab?.url });
  render(response);
  if (response.captureInProgress) {
    status("Ana sekme seçimi sürüyor. Varsa site izni penceresini tamamlayıp paneli tekrar açın.");
  } else if (response.captureProblem) {
    status(response.captureProblem, true);
  } else if (response.config && tab?.windowId !== response.config.windowId) {
    status("Alan ve hedef seçimi için ana sekmenin bulunduğu pencereye geçin.");
  } else if (!permission && !response.config) {
    status("Başlamak için HTTPS üzerinden açılmış bir form sayfasına geçin.");
  }
});
