// executeScript serializes this function. All page-side logic lives inside it.
export async function runOnForm({ address, mode, includeImages, snapshot }) {
  if (location.href !== address) return { wrongPage: true };

  const imageTypes = new Set([
    "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif",
    "image/bmp", "image/tiff", "image/heic", "image/heif", "image/x-icon", "image/vnd.microsoft.icon"
  ]);
  const textTypes = new Set([
    "text", "search", "email", "tel", "url", "number", "date",
    "datetime-local", "month", "week", "time", "textarea"
  ]);
  const sensitive = /password|passcode|passwd|^pwd$|current-password|new-password|one.?time|(?:^|\W)otp(?:$|\W)|(?:^|\W)pin(?:$|\W)|(?:^|\W)cv[vcn](?:$|\W)|(?:^|\W)iban(?:$|\W)|cc-|credit.?card|card.?number|security.?code|verification.?code|captcha|csrf|xsrf|api.?key|token|secret|credential|username|national.?id|social.?security|şifre|parola|kart.?numara|doğrulama.?kod|güvenlik.?kod|kimlik.?numara/i;
  const controlSelector = "input, textarea, select, [contenteditable]";
  const formKeys = new Map();
  const formCounts = new Map();

  function visible(element) {
    return !element.closest("[hidden], [inert], [aria-hidden='true']") &&
      element.getClientRects().length > 0 && element.checkVisibility({
        checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true
      });
  }

  let inaccessibleFrame = false;
  const scopes = [{ root: document, path: [] }];
  for (const parent of scopes) {
    const children = new Map();
    for (const host of parent.root.querySelectorAll("*")) {
      const frame = host.localName === "iframe";
      const root = frame ? host.contentDocument : host.shadowRoot;
      if (!frame && !root) continue;
      if (!visible(host)) continue;
      if (frame && root?.defaultView?.origin !== location.origin) {
        inaccessibleFrame = true;
        continue;
      }
      const label = host.getAttribute("name") || host.id || host.getAttribute("title") || "";
      const key = JSON.stringify([host.localName, label]);
      if (key.length > 512) continue;
      const child = { root, host, frame, parent, url: frame ? root.URL : null, path: [...parent.path, key] };
      children.set(key, children.has(key) ? null : child);
    }
    for (const child of children.values()) {
      if (child && scopes.length < 32) scopes.push(child);
    }
  }

  function scopeIsCurrent(scope) {
    if (!scope.parent) return location.href === address;
    const { host, root, frame, parent } = scope;
    return host.isConnected && host.getRootNode() === parent.root && visible(host) &&
      (frame ? host.contentDocument === root && root.URL === scope.url : host.shadowRoot === root) &&
      scopeIsCurrent(parent);
  }

  function typeOf(control) {
    if (control.matches("input, textarea, select")) return control.type;
    return control.isContentEditable && !control.parentElement?.isContentEditable ? "editable-text" : null;
  }

  function labels(control) {
    const root = control.getRootNode();
    const referenced = (control.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
    return [
      control.getAttribute("aria-label"),
      ...referenced.map(id => root.getElementById?.(id)?.textContent),
      ...Array.from(control.labels || [], item => item.textContent),
      control.getAttribute("placeholder"),
      control.getAttribute("data-placeholder")
    ].map(value => value?.trim().replace(/\s+/g, " ")).filter(Boolean);
  }

  function identity(control) {
    const type = typeOf(control);
    if (!textTypes.has(type) && ![
      "checkbox", "radio", "select-one", "select-multiple", "file", "editable-text"
    ].includes(type)) return null;
    const id = control.getAttribute("name") || control.id || labels(control)[0] ||
      (type === "editable-text" ? control.localName : null);
    if (!id || id.length > 512) return null;
    const choice = ["checkbox", "radio"].includes(type) ? control.value : "";
    return JSON.stringify([type, id, choice]);
  }

  const entries = [];
  const byForm = new Map();
  for (const scope of scopes) {
    scope.unbound = [];
    scope.radios = new Map();
    for (const control of scope.root.querySelectorAll(controlSelector)) {
      if (control.type === "radio" && control.name) {
        if (!scope.radios.has(control.form)) scope.radios.set(control.form, new Map());
        const groups = scope.radios.get(control.form);
        if (!groups.has(control.name)) groups.set(control.name, []);
        groups.get(control.name).push(control);
      }
      const key = identity(control);
      if (!key) continue;
      entries.push({ control, scope });
      if (control.form) {
        if (!byForm.has(control.form)) byForm.set(control.form, { scope, fields: [] });
        byForm.get(control.form).fields.push(key);
      } else {
        scope.unbound.push(key);
      }
    }
  }
  async function signature(parts) {
    const bytes = new TextEncoder().encode(JSON.stringify(parts));
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function allowedForm(form) {
    const doc = form.ownerDocument;
    const prototype = doc.defaultView?.HTMLFormElement.prototype;
    if (!prototype) return false;
    const method = Object.getOwnPropertyDescriptor(prototype, "method").get.call(form);
    if (method === "dialog") return false;
    try {
      const action = Object.getOwnPropertyDescriptor(prototype, "action").get.call(form);
      const destination = new URL(action, doc.baseURI);
      return (destination.origin === location.origin && !destination.username && !destination.password) ||
        (!form.getAttribute("action") && ["about:blank", "about:srcdoc"].includes(doc.URL));
    } catch {
      return false;
    }
  }

  await Promise.all(scopes.map(async scope => {
    scope.unboundKey = await signature([scope.path, scope.unbound.sort()]);
  }));
  const formEntries = await Promise.all([...byForm].map(async ([form, { scope, fields }]) => {
    if (!allowedForm(form)) return [form, null];
    const prototype = form.ownerDocument.defaultView.HTMLFormElement.prototype;
    const method = Object.getOwnPropertyDescriptor(prototype, "method").get.call(form);
    return [form, await signature([scope.path, method, fields.sort()])];
  }));
  for (const [form, key] of formEntries) {
    if (!key) continue;
    formKeys.set(form, key);
    formCounts.set(key, (formCounts.get(key) || 0) + 1);
  }

  function eligible(control) {
    if (!control.isConnected ||
        control.matches(":disabled, [readonly], [aria-readonly='true'], [aria-disabled='true']") ||
        control.closest("[inert]")) return false;
    if (!visible(control) && !(control.type === "file" && [...control.labels].some(visible))) return false;
    if (control.form) {
      const key = formKeys.get(control.form);
      if (!key || formCounts.get(key) !== 1 || !allowedForm(control.form)) return false;
    }

    const metadata = [
      control.id, control.name, control.getAttribute("autocomplete"),
      control.form?.getAttribute("autocomplete"), ...labels(control)
    ].filter(Boolean);
    return !metadata.some(value => sensitive.test(value.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ")));
  }

  function fieldKey({ control, scope }) {
    const id = identity(control);
    if (!id || control.getRootNode() !== scope.root || !scopeIsCurrent(scope) || !eligible(control)) return null;
    const key = JSON.stringify([formKeys.get(control.form) || scope.unboundKey, id]);
    return key.length <= 20_000 ? key : null;
  }

  const controls = new Map();
  for (const entry of entries) {
    const key = fieldKey(entry);
    // A duplicate key is ambiguous even if one control has an empty value.
    if (key) controls.set(key, controls.has(key) ? null : entry);
  }

  function allowedOption(option) {
    return !option.disabled && !option.closest("optgroup[disabled]");
  }

  if (mode === "capture") {
    const fields = [];
    let imageCount = 0;
    let fileBytes = 0;
    let textBytes = 0;
    let skippedFiles = 0;
    let usableFields = 0;
    let unselectedImages = false;

    for (const [key, entry] of controls) {
      if (!entry || fieldKey(entry) !== key) continue;
      const { control } = entry;
      usableFields++;
      const type = typeOf(control);
      let value;

      if (type === "file") {
        if (!control.files.length) continue;
        if (!includeImages) {
          unselectedImages = true;
          continue;
        }
        const files = [...control.files];
        if (files.some(file => !imageTypes.has(file.type) || !file.size || file.webkitRelativePath)) {
          skippedFiles += files.length;
          continue;
        }
        const size = files.reduce((sum, file) => sum + file.size, 0);
        if (fileBytes + size > 6 * 1024 * 1024 || imageCount + files.length > 40) {
          return { limit: "images" };
        }
        fileBytes += size;
        imageCount += files.length;
        value = await Promise.all(files.map(file => new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve({
            name: file.name,
            type: file.type,
            lastModified: file.lastModified,
            encoded: reader.result.split(",")[1]
          });
          reader.onerror = () => reject(new Error("Resim okunamadı. Dosyayı yeniden seçip tekrar deneyin."));
          reader.readAsDataURL(file);
        })));
      } else if (type === "checkbox") {
        value = control.checked;
      } else if (type === "radio") {
        if (!control.checked) continue;
        value = true;
      } else if (control.localName === "select") {
        value = [...control.selectedOptions].filter(option => option.value && allowedOption(option))
          .map(option => option.value);
        if (!value.length) continue;
      } else {
        value = type === "editable-text" ? control.innerText : control.value;
        if (!value.trim()) continue;
      }

      textBytes += new TextEncoder().encode(JSON.stringify([key, type, type === "file" ? null : value])).length;
      if (textBytes > 256 * 1024 || fields.length >= 500) return { limit: "fields" };
      if (fieldKey(entry) !== key) continue;
      const label = labels(control)[0] || control.name || control.id || "Metin alanı";
      fields.push({ key, type, value, label: label.trim().replace(/\s+/g, " ").slice(0, 100) });
    }

    return location.href === address
      ? { fields, imageCount, skippedFiles, usableFields, unselectedImages, inaccessibleFrame }
      : { wrongPage: true };
  }

  function selectIsDefault(control) {
    const options = [...control.options];
    const defaults = options.filter(option => option.defaultSelected);
    if (defaults.length) {
      const expected = control.multiple ? defaults : defaults.slice(-1);
      return options.every(option => option.selected === expected.includes(option));
    }
    const first = !control.multiple && control.size <= 1 && options.find(allowedOption);
    return options.every(option => option.selected === (option === first));
  }

  function accepts(control, file) {
    const rules = control.accept.toLowerCase().split(",").map(rule => rule.trim()).filter(Boolean);
    return !rules.length || rules.some(rule => {
      if (rule.startsWith(".")) return file.name.toLowerCase().endsWith(rule);
      if (rule.endsWith("/*")) return file.type.startsWith(rule.slice(0, -1));
      return file.type === rule;
    });
  }

  function setValue(control, property, value) {
    const view = control.ownerDocument.defaultView;
    const prototype = control.localName === "textarea"
      ? view.HTMLTextAreaElement.prototype : view.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, property).set.call(control, value);
  }

  function apply({ control, scope }, type, value) {
    if (type === "editable-text") {
      if (control.innerText.trim() || control.querySelector("input, textarea, select, [contenteditable]")) {
        return "preserved";
      }
      control.innerText = value;
      return "filled";
    }
    if (type === "file") {
      if (control.files.length || control.webkitdirectory || (!control.multiple && value.length > 1) ||
          value.some(file => !accepts(control, file))) return "preserved";
      const transfer = new DataTransfer();
      for (const file of value) {
        const decoded = atob(file.encoded);
        const bytes = new Uint8Array(decoded.length);
        for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
        transfer.items.add(new File([bytes], file.name, { type: file.type, lastModified: file.lastModified }));
      }
      setValue(control, "files", transfer.files);
      return "filled";
    }
    if (type === "checkbox" || type === "radio") {
      if (control.checked === value) return "preserved";
      const group = type === "radio" && control.name
        ? scope.radios.get(control.form).get(control.name) : [control];
      const checked = group.find(item => item.checked);
      if (group.some(item => item.checked !== item.defaultChecked) ||
          (type === "radio" && checked && !eligible(checked))) return "preserved";
      setValue(control, "checked", value);
      return "filled";
    }
    if (control.localName === "select") {
      if (!selectIsDefault(control)) return "preserved";
      const options = [...control.options];
      const selected = value.map(item => options.filter(option => option.value === item));
      if (selected.some(matches => matches.length !== 1 || !allowedOption(matches[0]))) return "missing";
      const desired = selected.map(matches => matches[0]);
      if (options.every(option => option.selected === desired.includes(option))) return "preserved";
      if (control.multiple) {
        for (const option of options) option.selected = desired.includes(option);
      } else {
        control.selectedIndex = desired[0].index;
      }
      return "filled";
    }
    if (control.value) return "preserved";
    if (control.maxLength >= 0 && value.length > control.maxLength) return "missing";
    setValue(control, "value", value);
    return control.value === value ? "filled" : "missing";
  }

  const result = { filled: 0, missingKeys: [] };
  for (const { key, type, value } of snapshot) {
    if (location.href !== address) return { ...result, wrongPage: true };
    const entry = controls.get(key);
    if (!entry || fieldKey(entry) !== key) {
      result.missingKeys.push(key);
      continue;
    }
    const { control, scope } = entry;
    const outcome = apply(entry, type, value);
    if (outcome === "missing") result.missingKeys.push(key);
    if (outcome === "filled") {
      result.filled++;
      const input = type === "editable-text"
        ? new InputEvent("input", { bubbles: true, composed: true, inputType: "insertReplacementText", data: value })
        : new Event("input", { bubbles: true, composed: true });
      control.dispatchEvent(input);
      if (control.isConnected && scopeIsCurrent(scope)) {
        control.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
  }
  return result;
}
