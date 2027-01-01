// 由 project-original-discovery.mjs 从 OpenDesign 扩展子页模板生成。
function esc(val) {
    return String(val == null ? "" : val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
export const originalExtensionsTitles = {
      shares: "作品获取",
      systems: "运行系统",
      plugins: "助手与插件"
    };
const categories = [
          { key: "all", label: "全部" },
          { key: "创作辅助", label: "创作辅助" },
          { key: "阅读增强", label: "阅读增强" },
          { key: "系统桥接", label: "系统桥接" }
        ];

export function isOriginalPluginCategory(category) { return categories.some(t => t.key === category); }
const state = { extPluginCat: 'all', extShareGroupBy: 'recent', extShareFormation: 'grid' };
export const originalPluginTabs = categories.map(t => `<button type="button" class="subtab-btn" role="tab" data-action="set-ext-plugin-cat" data-cat="${esc(t.key)}" aria-selected="${String(state.extPluginCat === t.key)}">${esc(t.label)}</button>`).join('');
export const originalShares = `        <div class="ext-shares-works-mode">
          <div class="ext-shares-toolbar">
            <div class="works-header-row-top">
              <div class="works-header-controls-left">
                <div class="works-group-switch" role="group" aria-label="社区作品分类维度">
                  <button type="button" class="group-mode-btn ${state.extShareGroupBy === "recent" ? "is-active" : ""}" data-action="set-ext-share-group" data-group="recent" aria-pressed="${String(state.extShareGroupBy === "recent")}">最近发布</button>
                  <button type="button" class="group-mode-btn ${state.extShareGroupBy === "system" ? "is-active" : ""}" data-action="set-ext-share-group" data-group="system" aria-pressed="${String(state.extShareGroupBy === "system")}">运行系统</button>
                  <button type="button" class="group-mode-btn ${state.extShareGroupBy === "genre" ? "is-active" : ""}" data-action="set-ext-share-group" data-group="genre" aria-pressed="${String(state.extShareGroupBy === "genre")}">题材标签</button>
                </div>
                <div class="works-view-toggle" role="group" aria-label="社区作品视图切换">
                  <button type="button" class="view-mode-btn ${state.extShareFormation === "grid" ? "is-active" : ""}" data-action="set-ext-share-formation" data-formation="grid" aria-pressed="${String(state.extShareFormation === "grid")}" title="网格视图">
                    <svg class="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>
                    <span>网格</span>
                  </button>
                  <button type="button" class="view-mode-btn ${state.extShareFormation === "cylinder" ? "is-active" : ""}" data-action="set-ext-share-formation" data-formation="cylinder" aria-pressed="${String(state.extShareFormation === "cylinder")}" title="圆柱视图">
                    <svg class="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="6.5" rx="7.5" ry="2.8"/><path d="M4.5 6.5v11c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8v-11"/><path d="M4.5 12c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8"/></svg>
                    <span>圆柱</span>
                  </button>
                </div>
              </div>
              <div class="header-actions">
                <label class="search-box" for="ext-share-search-input">
                  <svg class="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
                  <span style="font-size: 12px; color: var(--text-muted); white-space: nowrap;">检索</span>
                  <input id="ext-share-search-input" type="search" disabled placeholder="作品名、作者、标签" autocomplete="off">
                </label>
              </div>
            </div>

            <div class="works-header-row-sub">
                <div class="works-date-range-inline">
                  <span class="works-date-label">
                    <svg class="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
                    <span>发布日期</span>
                  </span>
                  <input id="ext-share-date-start" class="works-date-input" type="date" disabled aria-label="发布开始日期">
                  <span class="works-date-sep">—</span>
                  <input id="ext-share-date-end" class="works-date-input" type="date" disabled aria-label="发布结束日期">
                </div>
            </div>
          </div>
            <div class="ext-shares-empty" role="status">
              <p>社区作品目录尚未连接。</p>
            </div>
        </div>`;
export const originalPluginEmpty = "        <div class=\"list-card\">\n          <div class=\"list-row\" role=\"status\">助手与插件目录尚未连接。</div>\n        </div>";
