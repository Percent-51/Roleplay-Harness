// 由 project-original-theme.mjs 从 OpenDesign 原交互与素材生成。不要手抄模板。
function esc(val) {
    return String(val == null ? "" : val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

export const originalThemes = [
  {
    "id": "xiaobao-warm",
    "name": "小堡清透",
    "desc": "晴空清透 · 二次元默认",
    "mode": "light",
    "bg": "#f1f6fc",
    "surface": "#ffffff",
    "accent": "#2b7de9"
  },
  {
    "id": "midnight-stage",
    "name": "深夜剧场",
    "desc": "聚光墨蓝 · 夜间沉浸",
    "mode": "dark",
    "bg": "#0e1015",
    "surface": "#1b1f2a",
    "accent": "#e2a453"
  },
  {
    "id": "parchment",
    "name": "羊皮纸书房",
    "desc": "复古纸纹 · 衬线书卷",
    "mode": "light",
    "bg": "#f2ead8",
    "surface": "#faf5e8",
    "accent": "#8e3b16"
  },
  {
    "id": "swiss-slate",
    "name": "冷灰极简",
    "desc": "硬朗方角 · 现代工具",
    "mode": "light",
    "bg": "#eef1f4",
    "surface": "#ffffff",
    "accent": "#1d56c8"
  },
  {
    "id": "neon-terminal",
    "name": "赛博霓虹",
    "desc": "暗夜电青 · 高对比终端",
    "mode": "dark",
    "bg": "#090b12",
    "surface": "#151b2e",
    "accent": "#22e3c9"
  },
  {
    "id": "botanical-mist",
    "name": "森系苔绿",
    "desc": "有机圆角 · 柔和护眼",
    "mode": "light",
    "bg": "#eff4ef",
    "surface": "#fafdf9",
    "accent": "#2e724c"
  }
];

export function renderOriginalThemeSwatches(theme) {
  const state = { theme }, themeOptions = originalThemes;
  return `          <div class="od-stack" style="--od-gap: 10px;">
            <strong style="font-size: 14px;">界面风格与主题</strong>
            <div class="theme-swatch-grid" role="group" aria-label="界面色彩主题选择">
              ${themeOptions.map((th) => `
                <button type="button" class="theme-swatch-card ${state.theme === th.id ? "is-active" : ""}" data-action="set-theme" data-theme-val="${th.id}" aria-pressed="${state.theme === th.id}">
                  <span class="theme-swatch-preview" style="background: ${th.bg};">
                    <span class="theme-swatch-bar" style="background: ${th.surface};"></span>
                    <span class="theme-swatch-dot" style="background: ${th.accent};"></span>
                  </span>
                  <span class="theme-swatch-meta">
                    <span class="theme-swatch-name">${esc(th.name)}</span>
                    ${th.desc ? `<span class="theme-swatch-desc">${esc(th.desc)}</span>` : ""}
                  </span>
                </button>
              `).join("")}
            </div>
          </div>`;
}
