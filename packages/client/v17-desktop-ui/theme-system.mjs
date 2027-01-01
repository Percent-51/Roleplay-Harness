// Shared official 3-theme × 3-mode (light / dark / system) theme system for v17 desktop & v27 mobile.
// Official families confirmed in design spec:
//   - sea-mist (海雾清岚, official default)
//   - book-sunlight (书卷晴光, optional literary paper)
//   - mineral-gallery (矿石画廊, optional architectural neutral)
// Backward-compatible with legacy theme IDs (tide-breeze, tide-harbor, parchment, espresso-hearth, etc.).

export const DEFAULT_THEME_FAMILY = "sea-mist";
export const DEFAULT_THEME_MODE = "light";

export const THEME_MODE_OPTIONS = Object.freeze([
  { id: "light", label: "浅色", shortLabel: "浅色" },
  { id: "dark", label: "深色", shortLabel: "深色" },
  { id: "system", label: "跟随系统", shortLabel: "跟随" }
]);

export const OFFICIAL_THEME_FAMILIES = Object.freeze([
  {
    id: "sea-mist",
    code: "a",
    name: "海雾清岚",
    tag: "官方默认",
    desc: "清透海雾青白与沉静墨松青，久读不累眼",
    readingFont: "sans",
    light: Object.freeze({
      bg: "#ECF1F2",
      rail: "#E3EAEB",
      surface: "#FFFFFF",
      reading: "#F4F5F2",
      accent: "#0B6E75",
      ink: "#162124"
    }),
    dark: Object.freeze({
      bg: "#111719",
      rail: "#0C1113",
      surface: "#182124",
      reading: "#161E20",
      accent: "#4EC4CB",
      ink: "#E4ECEC"
    })
  },
  {
    id: "book-sunlight",
    code: "b",
    name: "书卷晴光",
    tag: "纸感书斋",
    desc: "柔晴暖纸底色配清雅藏青，自带书卷阅读氛围",
    readingFont: "serif",
    light: Object.freeze({
      bg: "#EFE9DC",
      rail: "#E6DFCE",
      surface: "#FAF6EC",
      reading: "#F7F2E6",
      accent: "#2C5968",
      ink: "#26211A"
    }),
    dark: Object.freeze({
      bg: "#1A1714",
      rail: "#14120F",
      surface: "#231F1B",
      reading: "#211D19",
      accent: "#7FB7C4",
      ink: "#ECE4D6"
    })
  },
  {
    id: "mineral-gallery",
    code: "c",
    name: "矿石画廊",
    tag: "极简中性",
    desc: "建筑级纯净灰白与石墨高对比，把色彩让位给作品封面",
    readingFont: "sans",
    light: Object.freeze({
      bg: "#EFEFF1",
      rail: "#E6E6EA",
      surface: "#FFFFFF",
      reading: "#F9F9FA",
      accent: "#23262E",
      ink: "#18191C"
    }),
    dark: Object.freeze({
      bg: "#121316",
      rail: "#0D0E10",
      surface: "#1B1C20",
      reading: "#18191D",
      accent: "#E1E3EA",
      ink: "#ECECEF"
    })
  }
]);

export const LEGACY_THEME_MAP = Object.freeze({
  "tide-breeze": Object.freeze({ family: "sea-mist", mode: "light" }),
  "tide-harbor": Object.freeze({ family: "sea-mist", mode: "dark" }),
  "parchment": Object.freeze({ family: "book-sunlight", mode: "light" }),
  "espresso-hearth": Object.freeze({ family: "book-sunlight", mode: "dark" }),
  "xiaobao-warm": Object.freeze({ family: "sea-mist", mode: "light", preserveLegacy: true }),
  "luminous-dawn": Object.freeze({ family: "book-sunlight", mode: "light", preserveLegacy: true }),
  "sakura-milk": Object.freeze({ family: "mineral-gallery", mode: "light", preserveLegacy: true }),
  "wisteria-haze": Object.freeze({ family: "mineral-gallery", mode: "light", preserveLegacy: true })
});

const FAMILY_BY_ID = new Map(OFFICIAL_THEME_FAMILIES.map((f) => [f.id, f]));
const FAMILY_BY_CODE = new Map(OFFICIAL_THEME_FAMILIES.map((f) => [f.code, f]));

export function normalizeThemeModePref(modePref) {
  const m = String(modePref || "").trim().toLowerCase();
  if (m === "dark" || m === "light" || m === "system") return m;
  return "";
}

export function getOfficialThemeFamily(themeOrCode) {
  const raw = String(themeOrCode || "").trim().toLowerCase();
  if (FAMILY_BY_ID.has(raw)) return FAMILY_BY_ID.get(raw);
  if (FAMILY_BY_CODE.has(raw)) return FAMILY_BY_CODE.get(raw);
  const legacy = LEGACY_THEME_MAP[raw];
  if (legacy && FAMILY_BY_ID.has(legacy.family)) return FAMILY_BY_ID.get(legacy.family);
  return FAMILY_BY_ID.get(DEFAULT_THEME_FAMILY);
}

/**
 * Resolves any stored theme ID (official family ID, short code a/b/c, or legacy ID)
 * plus optional independent modePref ("light" | "dark" | "system") and OS dark flag.
 */
export function resolveThemeState({ themeId, modePref, prefersDark = false } = {}) {
  const rawId = String(themeId || "").trim().toLowerCase();
  const explicitMode = normalizeThemeModePref(modePref);
  const legacy = LEGACY_THEME_MAP[rawId] || null;
  const family = getOfficialThemeFamily(rawId);

  const effectiveModePref = explicitMode || (legacy ? legacy.mode : DEFAULT_THEME_MODE);
  const effectiveMode = effectiveModePref === "system"
    ? (prefersDark ? "dark" : "light")
    : effectiveModePref;

  const isDark = effectiveMode === "dark";
  const palette = isDark ? family.dark : family.light;
  const legacyCompatId = legacy?.preserveLegacy
    ? rawId
    : (family.id === "sea-mist"
      ? (isDark ? "tide-harbor" : "tide-breeze")
      : (family.id === "book-sunlight"
        ? (isDark ? "espresso-hearth" : "parchment")
        : (isDark ? "tide-harbor" : "tide-breeze")));

  return {
    familyId: family.id,
    familyCode: family.code,
    familyName: family.name,
    modePref: effectiveModePref,
    effectiveMode,
    isDark,
    readingFont: family.readingFont,
    palette,
    // Keep exact legacy attribute if a legacy theme with distinct palette was explicitly selected
    dataTheme: legacy?.preserveLegacy ? rawId : family.id,
    dataMode: effectiveMode,
    legacyCompatId
  };
}

/**
 * Returns flat theme entries compatible with existing THEMES / data.themes arrays
 * (each official theme exposes light & dark swatches and keeps legacy ID lookup friendly).
 */
export function createOfficialThemeEntries() {
  return OFFICIAL_THEME_FAMILIES.map((f) => ({
    id: f.id,
    code: f.code,
    name: f.name,
    tag: f.tag,
    desc: f.desc,
    mode: "adaptive",
    bg: f.light.bg,
    surface: f.light.surface,
    accent: f.light.accent,
    darkBg: f.dark.bg,
    darkSurface: f.dark.surface,
    darkAccent: f.dark.accent,
    readingFont: f.readingFont
  }));
}

export function detectSystemPrefersDark() {
  try {
    return Boolean(globalThis.matchMedia && globalThis.matchMedia("(prefers-color-scheme: dark)").matches);
  } catch {
    return false;
  }
}

export function applyThemeAttributes(rootEl, resolved) {
  if (!rootEl || !resolved) return;
  rootEl.setAttribute("data-theme", resolved.dataTheme);
  rootEl.setAttribute("data-theme-family", resolved.familyId);
  rootEl.setAttribute("data-mode", resolved.dataMode);
  rootEl.setAttribute("data-theme-mode", resolved.modePref);
  rootEl.style.colorScheme = resolved.isDark ? "dark" : "light";
}
