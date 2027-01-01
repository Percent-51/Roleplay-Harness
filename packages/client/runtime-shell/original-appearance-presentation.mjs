// 由 project-original-appearance.mjs 投影 OpenDesign 原设置模板；阅读段距与保存反馈由客户端维护。
import { renderOriginalThemeSwatches } from './original-theme-presentation.mjs';

export const originalFontSizes = [15,17,19];
export const availableFontSizes = [15,17,19,14,16,18,20,22];

export function renderOriginalAppearance() {
  const state = { storyFontSize: null };
  return `        <div class="clean-panel od-stack" style="--od-gap: 20px;">
          ${renderOriginalThemeSwatches('')}

          <div class="od-row" style="justify-content: space-between; flex-wrap: wrap;">
            <div class="od-field">
              <strong style="font-size: 14px;">故事流阅读字号</strong>
              <span style="font-size: 12px; color: var(--text-muted);">实时调整游玩页叙事正文排版大小</span>
            </div>
            <div class="seg-group" style="width: 220px;">
              ${[15, 17, 19].map((sz) => `
                <button type="button" class="seg-btn" data-action="set-font-size" data-size="${sz}" aria-pressed="${state.storyFontSize === sz}">${sz}px</button>
              `).join("")}
            </div>
          </div>

          <details>
            <summary class="form-hint">更多字号<span data-story-font-current></span></summary>
            <div class="seg-group" style="width: 220px;">
              ${[14,16,18,20,22].map((sz) => `
                <button type="button" class="seg-btn" data-action="set-font-size" data-size="${sz}" aria-pressed="${state.storyFontSize === sz}">${sz}px</button>
              `).join("")}
            </div>
          </details>

          <label class="od-row" style="justify-content: space-between; flex-wrap: wrap; gap: 10px;">
            <strong style="font-size: 14px;">故事段距</strong>
            <span class="od-row" style="gap: 10px;">
              <input id="set-story-paragraph-gap" type="range" min="0" max="32" step="4" value="12" style="width: 180px;">
              <output for="set-story-paragraph-gap" data-story-paragraph-gap-current>12px</output>
            </span>
          </label>
          <p class="form-hint" role="status" data-reading-preferences-status>主题、字号与段距会记住这台机器。</p>

          <div class="od-stack" style="--od-gap: 10px; padding-top: 12px; border-top: 1px solid var(--border-subtle);">
            <div class="od-field">
              <strong style="font-size: 14px;">客户端自定义背景图</strong>
              <span style="font-size: 12px; color: var(--text-muted);">上传本地图片作为客户端全局底层背景，仅在当前窗口生效</span>
            </div>
            <div class="bg-upload-row">
              <div class="bg-upload-preview">
                未设置
              </div>
              <div class="od-stack" style="--od-gap: 8px; flex: 1; min-width: 200px;">
                <div class="od-row" style="gap: 8px; flex-wrap: wrap;">
                  <button type="button" class="btn-secondary" data-action="pick-custom-bg">上传本地图片</button>
                  <input id="set-custom-bg-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp,.png,.jpg,.jpeg,.webp,.gif,.avif,.bmp" hidden>
                  <button type="button" class="btn-secondary" data-action="clear-custom-bg" style="display: none">恢复默认</button>
                </div>
                <label class="od-row" style="gap: 10px; font-size: 12px; color: var(--text-secondary);">
                  <span>背景透明度</span>
                  <input id="set-custom-bg-opacity" type="range" min="0.08" max="0.6" step="0.02" value="0.24" style="flex: 1; max-width: 220px;">
                  <span style="font-family: var(--font-mono); min-width: 34px;">24%</span>
                </label>
              </div>
            </div>
          </div>
        </div>`;
}
