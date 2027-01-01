import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { originalThemes as THEMES } from './original-theme-presentation.mjs';
import { availableFontSizes, originalFontSizes, renderOriginalAppearance } from './original-appearance-presentation.mjs';

const THEME_STORAGE_KEY = 'rph:source-client:theme@1';
const FONT_SIZE_STORAGE_KEY = 'rph:source-client:story-size@1';
const PARAGRAPH_GAP_STORAGE_KEY = 'rph:source-client:story-paragraph-gap@1';

/** 同Root的外观owner：主题、字号、段距、图片解码及object URL；不持有游玩或管理状态。 */
export function useOpenDesignAppearance({ storage, hostRef, frozenMounted, nav, settingsPage, showToast }: {
  storage?: { getItem?(key: string): string | null; setItem?(key: string, value: string): void };
  hostRef: RefObject<HTMLDivElement | null>;
  frozenMounted: boolean;
  nav: string;
  settingsPage: string;
  showToast(text: string): void;
}) {
  const [initial] = useState(() => {
    const preferences = { theme: 'xiaobao-warm', size: '17', gap: '12', error: '' };
    try {
      preferences.theme = storage?.getItem?.(THEME_STORAGE_KEY) || preferences.theme;
      preferences.size = storage?.getItem?.(FONT_SIZE_STORAGE_KEY) || preferences.size;
      preferences.gap = storage?.getItem?.(PARAGRAPH_GAP_STORAGE_KEY) ?? preferences.gap;
    } catch (error) {
      preferences.error = `无法读取外观设置：${error instanceof Error ? error.message : String(error)}。当前窗口使用已读取值或默认值；重新打开后再核对。`;
    }
    return preferences;
  });
  const [themeId, setThemeId] = useState(() => THEMES.some(theme => theme.id === initial.theme) ? initial.theme : 'xiaobao-warm');
  const [storySize, setStorySize] = useState(() => {
    const size = Number(initial.size);
    return Number.isFinite(size) && size >= 14 && size <= 22 ? size : 17;
  });
  const [paragraphGap, setParagraphGap] = useState(() => {
    const gap = Number(initial.gap);
    return Number.isFinite(gap) && gap >= 0 && gap <= 32 ? gap : 12;
  });
  const [storageStatus, setStorageStatus] = useState(initial.error || (storage?.setItem
    ? '主题、字号与段距会记住这台机器。' : '外观仅当前窗口生效；当前未连接偏好存储。'));
  const failedWrites = useRef(new Map<string, string>());
  const persistPreference = useCallback((key: string, value: string) => {
    try {
      if (!storage?.setItem) {
        setStorageStatus('外观仅当前窗口生效；当前未连接偏好存储。');
        return;
      }
      storage.setItem(key, value);
      failedWrites.current.delete(key);
      setStorageStatus(failedWrites.current.size ? [...failedWrites.current.values()].join(' ')
        : initial.error ? `本次修改已保存；${initial.error}` : '外观已保存，重开后仍使用这些设置。');
    } catch (error) {
      const label = key === THEME_STORAGE_KEY ? '主题' : key === FONT_SIZE_STORAGE_KEY ? '字号' : '段距';
      const message = `${label}仅当前窗口生效；保存失败：${error instanceof Error ? error.message : String(error)}。请恢复本地存储后重新选择${label}。`;
      failedWrites.current.set(key, message);
      setStorageStatus([...failedWrites.current.values()].join(' '));
    }
  }, [storage, initial.error]);
  const appearancePanelRef = useRef<HTMLDivElement>(null);
  const originalAppearanceMarkup = useMemo(() => ({ __html: renderOriginalAppearance() }), []);
  useLayoutEffect(() => {
    appearancePanelRef.current?.querySelectorAll('[data-action="set-theme"]').forEach(button => {
      const selected = button.getAttribute('data-theme-val') === themeId;
      button.classList.toggle('is-active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    appearancePanelRef.current?.querySelectorAll('[data-action="set-font-size"]').forEach(button => {
      button.setAttribute('aria-pressed', String(Number(button.getAttribute('data-size')) === storySize));
    });
    const currentExtra = appearancePanelRef.current?.querySelector('[data-story-font-current]');
    if (currentExtra) currentExtra.textContent = originalFontSizes.includes(storySize) ? '' : ` · 当前 ${storySize}px`;
    const gapInput = appearancePanelRef.current?.querySelector<HTMLInputElement>('#set-story-paragraph-gap');
    if (gapInput) gapInput.value = String(paragraphGap);
    const gapLabel = appearancePanelRef.current?.querySelector('[data-story-paragraph-gap-current]');
    if (gapLabel) gapLabel.textContent = `${paragraphGap}px`;
    const status = appearancePanelRef.current?.querySelector('[data-reading-preferences-status]');
    if (status) status.textContent = storageStatus;
  }, [themeId, storySize, paragraphGap, storageStatus, nav, settingsPage]);

  const [backgroundUrl, setBackgroundUrl] = useState('');
  const [backgroundOpacity, setBackgroundOpacity] = useState(0.24);
  const backgroundRequest = useRef<symbol | null>(null);
  const activeBackgroundUrl = useRef('');
  const replaceBackground = useCallback((url: string) => {
    if (activeBackgroundUrl.current) window.URL.revokeObjectURL(activeBackgroundUrl.current);
    activeBackgroundUrl.current = url;
    setBackgroundUrl(url);
  }, []);
  const chooseBackground = useCallback(async (file: File) => {
    const request = Symbol();
    backgroundRequest.current = request;
    if (!/^(?:image\/(?:png|jpeg|webp|gif|avif|bmp|x-ms-bmp))$/i.test(file.type)
        && (file.type !== '' || !/\.(?:png|jpe?g|webp|gif|avif|bmp)$/i.test(file.name))) {
      showToast('请选择 PNG、JPEG、WebP、GIF、AVIF 或 BMP 图片');
      return;
    }
    let url = '';
    try {
      url = window.URL.createObjectURL(file);
      const image = new window.Image();
      image.src = url;
      await image.decode();
      if (backgroundRequest.current !== request) return;
      replaceBackground(url);
      url = '';
      showToast('已应用自定义客户端背景图');
    } catch {
      if (backgroundRequest.current === request) showToast('无法读取这张图片，已保留当前背景');
    } finally { if (url) window.URL.revokeObjectURL(url); }
  }, [replaceBackground, showToast]);
  useEffect(() => () => {
    backgroundRequest.current = null;
    if (activeBackgroundUrl.current) window.URL.revokeObjectURL(activeBackgroundUrl.current);
    activeBackgroundUrl.current = '';
  }, []);
  useLayoutEffect(() => {
    if (!frozenMounted) return;
    const host = hostRef.current, active = Boolean(backgroundUrl);
    const styleUrl = active ? `url("${backgroundUrl}")` : '';
    host?.querySelector('#app-shell')?.classList.toggle('has-custom-bg', active);
    const layer = host?.querySelector<HTMLElement>('#client-custom-bg');
    if (layer) {
      layer.hidden = !active;
      layer.style.backgroundImage = styleUrl;
      layer.style.setProperty('--custom-bg-opacity', String(backgroundOpacity));
    }
    const panel = appearancePanelRef.current;
    const preview = panel?.querySelector<HTMLElement>('.bg-upload-preview');
    if (preview) { preview.style.backgroundImage = styleUrl; preview.textContent = active ? '' : '未设置'; }
    const reset = panel?.querySelector<HTMLElement>('[data-action="clear-custom-bg"]');
    if (reset) reset.style.display = active ? '' : 'none';
    const slider = panel?.querySelector<HTMLInputElement>('#set-custom-bg-opacity');
    if (slider) {
      slider.value = String(backgroundOpacity);
      if (slider.nextElementSibling) slider.nextElementSibling.textContent = `${Math.round(backgroundOpacity * 100)}%`;
    }
  }, [frozenMounted, backgroundUrl, backgroundOpacity, nav, settingsPage]);

  useEffect(() => {
    const theme = THEMES.find(value => value.id === themeId) ?? THEMES[0], root = document.documentElement;
    const prevTheme = root.getAttribute('data-theme'), prevMode = root.getAttribute('data-theme-mode');
    const prevStorySize = root.style.getPropertyValue('--story-size'), prevTitle = document.title;
    const prevParagraphGap = root.style.getPropertyValue('--story-paragraph-gap');
    const prevDarkAttr = document.body.hasAttribute('data-ds-dark-theme');
    root.setAttribute('data-theme', theme.id);
    root.setAttribute('data-theme-mode', theme.mode);
    root.style.setProperty('--story-size', `${storySize}px`);
    root.style.setProperty('--story-paragraph-gap', `${paragraphGap}px`);
    document.title = 'Roleplay Harness';
    if (theme.mode === 'dark') document.body.setAttribute('data-ds-dark-theme', 'true');
    else document.body.removeAttribute('data-ds-dark-theme');
    return () => {
      if (prevTheme === null) root.removeAttribute('data-theme'); else root.setAttribute('data-theme', prevTheme);
      if (prevMode === null) root.removeAttribute('data-theme-mode'); else root.setAttribute('data-theme-mode', prevMode);
      if (prevStorySize) root.style.setProperty('--story-size', prevStorySize); else root.style.removeProperty('--story-size');
      if (prevParagraphGap) root.style.setProperty('--story-paragraph-gap', prevParagraphGap); else root.style.removeProperty('--story-paragraph-gap');
      if (document.title === 'Roleplay Harness') document.title = prevTitle;
      if (prevDarkAttr) document.body.setAttribute('data-ds-dark-theme', 'true'); else document.body.removeAttribute('data-ds-dark-theme');
    };
  }, [themeId, storySize, paragraphGap]);

  // 仍由Root原click委托先核管理门，再交本owner；不另挂可绕管理的click监听。
  const handleAction = useCallback((action: string, target: HTMLElement) => {
    switch (action) {
      case 'set-theme': {
        const id = target.getAttribute('data-theme-val');
        if (THEMES.some(theme => theme.id === id)) {
          setThemeId(id!);
          persistPreference(THEME_STORAGE_KEY, id!);
        }
        break;
      }
      case 'set-font-size': {
        const size = Number(target.getAttribute('data-size'));
        if (appearancePanelRef.current?.contains(target) && availableFontSizes.includes(size)) {
          setStorySize(size);
          persistPreference(FONT_SIZE_STORAGE_KEY, String(size));
        }
        break;
      }
      case 'pick-custom-bg':
        if (appearancePanelRef.current?.contains(target)) appearancePanelRef.current.querySelector<HTMLInputElement>('#set-custom-bg-file')?.click();
        break;
      case 'clear-custom-bg': {
        const panel = appearancePanelRef.current;
        if (!panel?.contains(target)) break;
        backgroundRequest.current = null;
        replaceBackground('');
        if (target.ownerDocument.activeElement === target) panel.querySelector<HTMLElement>('[data-action="pick-custom-bg"]')?.focus();
        showToast('已恢复默认背景');
        break;
      }
    }
  }, [replaceBackground, showToast, persistPreference]);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!frozenMounted || !host) return;
    const onChange = (event: Event) => {
      const input = event.target as HTMLInputElement;
      if (input.id !== 'set-custom-bg-file' || !appearancePanelRef.current?.contains(input)) return;
      const file = input.files?.[0]; input.value = '';
      if (file) void chooseBackground(file);
    };
    const onInput = (event: Event) => {
      const input = event.target as HTMLInputElement;
      if (input.id === 'set-custom-bg-opacity' && appearancePanelRef.current?.contains(input)) setBackgroundOpacity(input.valueAsNumber);
      if (input.id === 'set-story-paragraph-gap' && appearancePanelRef.current?.contains(input)) {
        setParagraphGap(input.valueAsNumber);
        persistPreference(PARAGRAPH_GAP_STORAGE_KEY, input.value);
      }
    };
    host.addEventListener('change', onChange); host.addEventListener('input', onInput);
    return () => { host.removeEventListener('change', onChange); host.removeEventListener('input', onInput); };
  }, [frozenMounted, chooseBackground, persistPreference]);
  return { themeId, appearancePanelRef, originalAppearanceMarkup, handleAction };
}
