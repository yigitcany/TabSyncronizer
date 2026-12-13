export function sitePermission(address) {
  try {
    const url = new URL(address);
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url.protocol !== "https:" && !local) return null;
    if (url.username || url.password || url.href.length > 8192) return null;
    // Match patterns have no port. The exact address is checked separately.
    return `${url.protocol}//${url.hostname}/*`;
  } catch {
    return null;
  }
}

export function makeRule(address, path, variableQuery) {
  const source = new URL(address);
  const segments = path.split("/");
  if (!path.startsWith("/") || path.length > 2048 || /[?#]/.test(path) ||
      segments.some(segment => segment.includes("*") && segment !== "*") ||
      (segments.includes("*") && !segments.some(segment => segment && segment !== "*"))) {
    throw new Error("Adres yolunu / ile başlatın. * bir tam yol parçasının yerine geçer ve en az bir sabit parça gerekir.");
  }
  const rule = { path, variableQuery: [...new Set(variableQuery)].filter(key => source.searchParams.has(key)) };
  if (!matchesRule(address, address, rule)) throw new Error("Adres kuralı ana sekmeyle eşleşmiyor.");
  return rule;
}

export function matchesRule(address, sourceAddress, rule) {
  const target = new URL(address);
  const source = new URL(sourceAddress);
  if (target.origin !== source.origin || target.hash !== source.hash) return false;
  const path = target.pathname.split("/");
  const pattern = rule.path.split("/");
  if (path.length !== pattern.length ||
      !pattern.every((part, index) => part === "*" ? Boolean(path[index]) : part === path[index])) return false;
  const signature = url => {
    const entries = [...url.searchParams].map(([key, value]) => JSON.stringify([
      key, rule.variableQuery.includes(key) ? null : value
    ]));
    return JSON.stringify(entries.sort());
  };
  return signature(target) === signature(source);
}
