import { runOnForm } from "./form.js";
import { makeRule, matchesRule, sitePermission } from "./scope.js";

const storage = chrome.storage.session;
const popupUrl = chrome.runtime.getURL("popup.html");
const activeFills = new Map();
let mutations = Promise.resolve();

class UserError extends Error {}

function mutate(work) {
  const task = mutations.then(work);
  mutations = task.catch(() => {});
  return task;
}

async function session() {
  return (await storage.get("session")).session;
}

async function removeUnusedPermissions(keep) {
  const { origins = [] } = await chrome.permissions.getAll();
  const required = chrome.runtime.getManifest().host_permissions || [];
  const unused = origins.filter(origin => origin !== keep && !required.includes(origin));
  if (unused.length) await chrome.permissions.remove({ origins: unused });
}

async function stop() {
  await storage.remove(["session", "snapshot"]);
  await removeUnusedPermissions();
}

function matches(tab, config, address = tab.url) {
  return tab.id !== config.sourceId && tab.windowId === config.windowId &&
    tab.url === address && sitePermission(address) === config.permission &&
    new URL(address).origin === config.origin &&
    (!tab.pendingUrl || tab.pendingUrl === address) && tab.status === "complete";
}

async function candidates(config) {
  const tabs = await chrome.tabs.query({ windowId: config.windowId });
  return tabs.filter(tab => matches(tab, config)).map(({ id, title, url }) => ({
    id, title, address: url
  }));
}

async function inject(tabId, args, documentId) {
  const [injection] = await chrome.scripting.executeScript({
    target: documentId ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [0] },
    world: "ISOLATED",
    func: runOnForm,
    args: [args]
  });
  return injection;
}

async function capture(message) {
  const tab = await chrome.tabs.get(message.tabId);
  const permission = sitePermission(tab.url);
  if (!tab.active || tab.incognito || tab.url !== message.address || !permission ||
      (tab.pendingUrl && tab.pendingUrl !== tab.url) || tab.status !== "complete") {
    throw new UserError("Ana sekmenin yüklenmesini bekleyin ve eklentiyi o sekmede açın.");
  }
  if (!await chrome.permissions.contains({ origins: [permission] })) {
    throw new UserError("Bu site için izin gerekli.");
  }

  const includeImages = message.includeImages === true;
  let result;
  try {
    ({ result } = await inject(tab.id, { address: tab.url, mode: "capture", includeImages }));
  } catch {
    throw new UserError("Form veya resimler okunamadı. Dosyaları yeniden seçip tekrar deneyin.");
  }
  if (result?.limit === "images") throw new UserError("En fazla 40 resim ve toplam 6 MiB kopyalanabilir.");
  if (result?.limit === "fields") throw new UserError("Form alanları oturum sınırını aşıyor.");
  if (!result || result.wrongPage) throw new UserError("Ana sekmenin adresi değişti. Tekrar deneyin.");
  if (!result.fields.length) throw new UserError("Bu sayfada kopyalanabilecek bir form değeri bulunamadı.");

  const currentTab = await chrome.tabs.get(tab.id);
  if (currentTab.url !== tab.url || currentTab.windowId !== tab.windowId ||
      currentTab.status !== "complete" || (currentTab.pendingUrl && currentTab.pendingUrl !== tab.url)) {
    throw new UserError("Ana sekme değişti. Tekrar deneyin.");
  }
  const config = {
    revision: crypto.randomUUID(),
    address: tab.url,
    origin: new URL(tab.url).origin,
    permission,
    sourceId: tab.id,
    windowId: tab.windowId,
    includeImages,
    skippedFiles: result.skippedFiles,
    fields: result.fields.map(({ label, type, value }) => ({
      label, type, imageCount: type === "file" ? value.length : 0
    })),
    selectedFields: [],
    rule: null,
    existingTabIds: []
  };
  try {
    await storage.set({ session: config, snapshot: result.fields });
  } catch {
    throw new UserError("Tarayıcının oturum belleği doldu. Daha az resimle tekrar deneyin.");
  }
  await removeUnusedPermissions(permission);
  return config;
}

async function fillTab(tabId, address, config, snapshot) {
  let documentId;
  let pending = snapshot;
  let filled = 0;
  try {
    for (const delay of [0, 500, 1200]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      const tab = await chrome.tabs.get(tabId);
      if (!matches(tab, config, address) || (await session())?.revision !== config.revision) break;
      const injection = await inject(tabId, { address, mode: "fill", snapshot: pending }, documentId);
      documentId = injection.documentId;
      const result = injection.result;
      if (!result || result.wrongPage) break;
      filled += result.filled;
      if (!result.missingKeys.length) return { filled, incomplete: false };
      const missing = new Set(result.missingKeys);
      pending = pending.filter(field => missing.has(field.key));
    }
  } catch {
    // The tab can close, navigate, or lose site permission while this runs.
  }
  return { filled, incomplete: true };
}

function selectedSnapshot(snapshot, config) {
  return config.selectedFields.map(index => snapshot[index]);
}

async function configure(message) {
  const { session: config, snapshot } = await storage.get(["session", "snapshot"]);
  if (!config || config.revision !== message.revision) throw new UserError("Oturum değişti. Eklentiyi yeniden açın.");
  if (config.windowId !== message.windowId) throw new UserError("Ana sekmenin bulunduğu pencereye geçin.");
  const selectedFields = [...new Set(message.fields)].filter(index => Number.isInteger(index) && snapshot[index]);
  if (!selectedFields.length) throw new UserError("Kopyalanacak en az bir alan seçin.");
  const tabs = await chrome.tabs.query({ windowId: config.windowId });
  const approved = new Map(message.targets.map(target => [target.id, target.address]));
  const targets = tabs.filter(tab => approved.has(tab.id) && matches(tab, config, approved.get(tab.id)));
  let rule = null;
  if (message.rule) {
    try {
      rule = makeRule(config.address, message.rule.path, message.rule.variableQuery);
    } catch (error) {
      throw new UserError(error.message);
    }
  }
  if (!rule && !approved.size && !config.rule) throw new UserError("En az bir hedef sekme seçin.");
  const existingTabIds = rule
    ? config.rule ? config.existingTabIds : tabs.map(tab => tab.id)
    : [];
  const next = { ...config, revision: crypto.randomUUID(), selectedFields, rule, existingTabIds };
  await storage.set({ session: next });
  return { config: next, targets, snapshot: selectedSnapshot(snapshot, next), requested: approved.size };
}

async function apply(message) {
  const { config, targets, snapshot, requested } = await mutate(() => configure(message));
  const results = [];
  for (let offset = 0; offset < targets.length; offset += 3) {
    const batch = targets.slice(offset, offset + 3);
    results.push(...await Promise.all(batch.map(tab => fillTab(tab.id, tab.url, config, snapshot))));
  }
  return {
    config,
    targets: await candidates(config),
    summary: {
      requested,
      filledTabs: results.filter(result => result.filled > 0).length,
      incomplete: requested - targets.length + results.filter(result => result.incomplete).length
    }
  };
}

async function handle(message) {
  if (message.type === "status") {
    const config = await session();
    return { config, targets: config ? await candidates(config) : [] };
  }
  if (message.type === "stop") {
    await mutate(stop);
    return {};
  }
  if (message.type === "start") {
    const config = await mutate(async () => {
      try {
        return await capture(message);
      } catch (error) {
        await removeUnusedPermissions((await session())?.permission);
        throw error;
      }
    });
    return { config, targets: await candidates(config) };
  }
  if (message.type === "apply") return apply(message);
  throw new UserError("Bilinmeyen işlem.");
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.url !== popupUrl) return false;
  handle(message).then(
    data => reply({ ok: true, ...data }),
    error => {
      // Chromium API errors may include full page addresses.
      const safe = error instanceof UserError;
      reply({ ok: false, error: safe ? error.message : "İşlem tamamlanamadı. Tekrar deneyin." });
    }
  );
  return true;
});

function quietly(promise) {
  void promise.catch(() => {});
}

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url === undefined && change.status !== "complete") return;
  quietly((async () => {
    const config = await session();
    if (!config) return;
    if (config.sourceId === tabId && tab.url !== config.address) {
      await mutate(async () => {
        if ((await session())?.revision === config.revision) await stop();
      });
      return;
    }
    if (!config.rule || config.existingTabIds.includes(tabId) || !matches(tab, config) ||
        !matchesRule(tab.url, config.address, config.rule)) return;
    const key = JSON.stringify([tabId, tab.url, config.revision]);
    if (activeFills.has(key)) return;
    activeFills.set(key, true);
    try {
      const { snapshot } = await storage.get("snapshot");
      if (snapshot) await fillTab(tabId, tab.url, config, selectedSnapshot(snapshot, config));
    } finally {
      activeFills.delete(key);
    }
  })());
});

function sourceUnavailable(tabId) {
  quietly(mutate(async () => {
    if ((await session())?.sourceId === tabId) await stop();
  }));
}

chrome.tabs.onRemoved.addListener(sourceUnavailable);
chrome.tabs.onDetached.addListener(sourceUnavailable);
chrome.tabs.onReplaced.addListener((_addedId, removedId) => sourceUnavailable(removedId));
chrome.permissions.onRemoved.addListener(() => {
  quietly(mutate(async () => {
    const config = await session();
    if (config && !await chrome.permissions.contains({ origins: [config.permission] })) await stop();
  }));
});
chrome.runtime.onStartup.addListener(() => quietly(mutate(stop)));
chrome.runtime.onInstalled.addListener(() => quietly(mutate(stop)));
