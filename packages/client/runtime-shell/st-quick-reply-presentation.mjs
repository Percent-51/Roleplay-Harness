// 原固定 ST 1.19.0 所带 Font Awesome Free 6.5.2；图标 CC BY 4.0、字体 SIL OFL 1.1、代码 MIT。
// 只提取原 glyph 规则；整页主题、普通按钮和作者 iframe 不受这个局部字体影响。
import originalCss from './st-qr-fontawesome.css';
import originalSolidFont from './st-qr-solid.woff2';

const glyphs = [...originalCss.matchAll(/([^{}]+)\{content:"([^"{}]+)"\}/g)].flatMap(([, selectors, content]) => {
  const names = [...selectors.matchAll(/\.fa-([a-z0-9-]+):before/g)].map(([, name]) => name);
  return names.length ? [`${names.map(name => `.rph-st-qr-icon.fa-${name}::before`).join(',')}{content:"${content}"}`] : [];
});
if (!glyphs.some(rule => rule.startsWith('.rph-st-qr-icon.fa-star::before'))) throw new Error('Original ST Font Awesome glyph map unavailable');

export const quickReplyIconCss = `@font-face{font-family:"RPH ST QR Solid";font-style:normal;font-weight:900;font-display:block;src:url("${originalSolidFont}") format("woff2")}
[data-rph-app-root="opendesign-v1"] .rph-st-qr-icon{font-family:"RPH ST QR Solid";font-style:normal;font-weight:900;line-height:1;display:inline-block;margin-inline-end:.4em}
[data-rph-app-root="opendesign-v1"] .rph-host-action-btn[data-qr-label="false"] .rph-st-qr-icon{margin-inline-end:0}
${glyphs.join('\n')}`;
