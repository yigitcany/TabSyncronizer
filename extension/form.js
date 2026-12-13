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
  const controlSelector = "input, textarea, select";
  const formKeys = new Map();
  const formCounts = new Map();

  function identity(control) {
    const { type, id, name } = control;
    if ((!name && !id) || (!textTypes.has(type) && ![
      "checkbox", "radio", "select-one", "select-multiple", "file"
    ].includes(type))) return null;
    const choice = ["checkbox", "radio"].includes(type) ? control.value : "";
    return JSON.stringify([type, name || id, choice]);
  }

  const unbound = [];
  const byForm = new Map();
  for (const control of document.querySelectorAll(controlSelector)) {
    const key = identity(control);
    if (!key) continue;
    if (!control.form) {
      unbound.push(key);
    } else {
      if (!byForm.has(control.form)) byForm.set(control.form, []);
      byForm.get(control.form).push(key);
    }
  }
  async function signature(parts) {
    const bytes = new TextEncoder().encode(JSON.stringify(parts));
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function formDestination(form) {
    const action = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, "action").get.call(form);
    try {
      return new URL(action, address);
    } catch {
      return null;
    }
  }

  async function formKey(form) {
    // Pages can legally have controls named "action" or "method".
    const method = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, "method").get.call(form);
    const destination = formDestination(form);
    if (destination?.origin !== location.origin || destination.username || destination.password ||
        method === "dialog") return null;
    const shape = byForm.get(form);
    if (!shape) return null;
    return signature([method, shape.sort()]);
  }

  const unboundKey = await signature(unbound.sort());
  const formEntries = await Promise.all([...byForm.keys()].map(async form => [form, await formKey(form)]));
  for (const [form, key] of formEntries) {
    if (!key) continue;
    formKeys.set(form, key);
    formCounts.set(key, (formCounts.get(key) || 0) + 1);
  }

  function visible(element) {
    return !element.closest("[hidden], [inert], [aria-hidden='true']") &&
      element.getClientRects().length > 0 && element.checkVisibility({
        checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true
      });
  }

  function eligible(control) {
    if (!control.isConnected || control.matches(":disabled, [readonly], [aria-disabled='true']") ||
        control.closest("[inert]")) return false;
    if (!visible(control) && !(control.type === "file" && [...control.labels].some(visible))) return false;
    if (control.form) {
      const key = formKeys.get(control.form);
      if (!key || formCounts.get(key) !== 1 ||
          formDestination(control.form)?.origin !== location.origin) return false;
    }

    const metadata = [
      control.id, control.name, control.getAttribute("autocomplete"),
      control.form?.getAttribute("autocomplete"), control.getAttribute("aria-label"),
      control.getAttribute("placeholder"), ...Array.from(control.labels || [], label => label.textContent)
    ].filter(Boolean);
    for (const id of (control.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean)) {
      metadata.push(document.getElementById(id)?.textContent || "");
    }
    return !metadata.some(value => sensitive.test(value.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ")));
  }

  function fieldKey(control) {
    const id = identity(control);
    if (!id || !eligible(control)) return null;
    const key = JSON.stringify([formKeys.get(control.form) || unboundKey, id]);
    return key.length <= 20_000 ? key : null;
  }

  const controls = new Map();
  for (const control of document.querySelectorAll(controlSelector)) {
    const key = fieldKey(control);
    // A duplicate key is ambiguous even if one control has an empty value.
    if (key) controls.set(key, controls.has(key) ? null : control);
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

    for (const [key, control] of controls) {
      if (!control) continue;
      usableFields++;
      const { type } = control;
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
      } else if (control instanceof HTMLSelectElement) {
        value = [...control.selectedOptions].filter(option => option.value && allowedOption(option))
          .map(option => option.value);
        if (!value.length) continue;
      } else {
        value = control.value;
        if (!value.trim()) continue;
      }

      textBytes += new TextEncoder().encode(JSON.stringify([key, type, type === "file" ? null : value])).length;
      if (textBytes > 256 * 1024 || fields.length >= 500) return { limit: "fields" };
      const label = [control.getAttribute("aria-label"), ...Array.from(control.labels, item => item.textContent),
        control.name, control.id].find(item => item?.trim());
      fields.push({ key, type, value, label: label.trim().replace(/\s+/g, " ").slice(0, 100) });
    }

    return location.href === address
      ? { fields, imageCount, skippedFiles, usableFields, unselectedImages }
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
    const prototype = control instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, property).set.call(control, value);
  }

  const radioGroups = new Map();
  for (const radio of document.querySelectorAll("input[type=radio]")) {
    if (!radio.name) continue;
    if (!radioGroups.has(radio.form)) radioGroups.set(radio.form, new Map());
    const groups = radioGroups.get(radio.form);
    if (!groups.has(radio.name)) groups.set(radio.name, []);
    groups.get(radio.name).push(radio);
  }

  function apply(control, type, value) {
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
        ? radioGroups.get(control.form).get(control.name) : [control];
      const checked = group.find(item => item.checked);
      if (group.some(item => item.checked !== item.defaultChecked) ||
          (type === "radio" && checked && !eligible(checked))) return "preserved";
      setValue(control, "checked", value);
      return "filled";
    }
    if (control instanceof HTMLSelectElement) {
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
    const control = controls.get(key);
    if (!control || fieldKey(control) !== key) {
      result.missingKeys.push(key);
      continue;
    }
    const outcome = apply(control, type, value);
    if (outcome === "missing") result.missingKeys.push(key);
    if (outcome === "filled") {
      result.filled++;
      control.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      if (control.isConnected && location.href === address) {
        control.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
  }
  return result;
}
