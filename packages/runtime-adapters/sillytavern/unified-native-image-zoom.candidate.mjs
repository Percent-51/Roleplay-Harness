export const ST_NATIVE_CONTENT_EXECUTION_REVISION = 'native-content-execution-r12-image-zoom';

// Fixed popup.css:9–33,49–56,62–67 and style.css:3711–3716.
// Keep layout declarations; scope only their selectors to this image part root.
export const ST_NATIVE_IMAGE_POPUP_LAYOUT_STYLE = `.popup {
    width: 500px;
    text-align: center;
    box-shadow: 0px 0px 14px var(--black70a);
    border: 1px solid var(--SmartThemeBorderColor);
    padding: 4px 14px;
    background-color: var(--SmartThemeBlurTintColor);
    border-radius: 10px;
    display: flex;
    flex-direction: column;

    max-height: calc(100dvh - 2em);
    max-width: calc(100dvw - 2em);
    min-height: fit-content;

    /* Overflow visible so elements (like toasts) can appear outside of the dialog. '.popup-body' is hiding overflow for the real content. */
    overflow: visible;

    /* Fix weird animation issue with font-scaling during popup open */
    backface-visibility: hidden;
    -webkit-font-smoothing: subpixel-antialiased;

    /* Variables setup */
    --popup-animation-speed: var(--animation-duration-slow);
}

.popup .popup-body {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    width: min(100%, 100vw);
    height: 100%;
    padding: 1px;
}

.popup .popup-content {
    margin-top: 10px;
    padding: 0 8px;
    overflow: hidden;
    flex-grow: 1;
}

.large_dialogue_popup {
    height: 90vh !important;
    height: 90dvh !important;
    max-width: 90vw !important;
    max-width: 90dvw !important;
}`.replaceAll('.popup {', ':where(#st-work-mes_text).popup {')
  .replaceAll('.popup .popup-', ':where(#st-work-mes_text).popup .popup-')
  .replace('.large_dialogue_popup {', ':where(#st-work-mes_text).popup.large_dialogue_popup {');

// Fixed SillyTavern 1.19.0 public/style.css:5308–5375, AGPL-3.0.
// Only the original image-Popup rules, not the stock client's layout.
export const ST_NATIVE_IMAGE_ZOOM_STYLE = `.img_enlarged_holder {
    /* Scaling via flex-grow and object-fit only works if we have some kind of base-height set */
    min-height: 120px;
}

.img_enlarged_holder:has(.zoomed) {
    overflow: auto;
}

.img_enlarged {
    object-fit: contain;
    max-width: 100%;
    height: 100%;
    cursor: zoom-in
}

.img_enlarged.zoomed {
    object-fit: cover;
    width: auto;
    height: auto;
    cursor: zoom-out;
}

.img_enlarged_container {
    display: flex;
    flex-direction: column;
    justify-content: center;
    padding: 0px;
    height: 100%;
    width: 100%;
}

.img_enlarged_container pre code {
    position: relative;
    display: block;
    overflow-x: auto;
    padding: 1em;
}

.img_enlarged_container pre {
    max-height: 25vh;
    max-height: 25dvh;
    flex-shrink: 0;
    overflow: auto;
}

.popup:has(.img_enlarged.zoomed).large_dialogue_popup {
    height: 100vh !important;
    height: 100dvh !important;
    max-height: 100vh !important;
    max-height: 100dvh !important;
    max-width: 100vw !important;
    max-width: 100dvw !important;
    padding: 0;
}

.popup:has(.img_enlarged.zoomed).large_dialogue_popup .popup-content {
    margin: 0;
    padding: 0;
}

.popup:has(.img_enlarged.zoomed).large_dialogue_popup .img_enlarged_container pre {
    display: none;
}

.popup:has(.img_enlarged.zoomed).large_dialogue_popup .popup-button-close {
    display: none !important;
}`;

function once(source, before, after) {
  if (typeof source !== 'string' || source.split(before).length !== 2) {
    throw Object.assign(new Error('Fixed native image zoom source anchor missing or repeated'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  return source.replace(before, after);
}

/** Only the original dialog's image control is adapted. Original/default files
 * and Node work.html construction remain unchanged; the served browser module
 * installs its retained image styles when its surface actually mounts. */
export function projectStNativeImageZoomRendererSourceCandidate(source) {
  if (source?.includes('worldRuntimeImageZoomStyle')) {
    throw Object.assign(new Error('Native image zoom source is already projected'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  let projected = once(source,
    "      parts: Object.fromEntries(PARTS.map(part => [part, part === 'mes_text' ? html : ''])), controls,",
    `      // The existing part root is the native dialog's child-path root; keep it,
      // supplying only this image Popup's original classes, not another wrapper.
      ...(next?.querySelector('img.img_enlarged') && { partStates: { mes_text: { classes: next.className, style: next.style.cssText } } }),
      parts: Object.fromEntries(PARTS.map(part => [part, part === 'mes_text' ? html : ''])), controls,`);
  projected = once(projected,
    "  if (!token) throw fail('ST_PLAY_RENDER_TICKET', 'ST work surface ticket is missing');",
    `  if (!token) throw fail('ST_PLAY_RENDER_TICKET', 'ST work surface ticket is missing');
  const worldRuntimeImageZoomStyle = document.createElement('style');
  worldRuntimeImageZoomStyle.textContent = worldRuntimeNativeImageZoomCSS;
  document.head.append(worldRuntimeImageZoomStyle);`);
  projected = once(projected,
    "      const focusedChoice = dialogMode && document.activeElement?.matches?.('.menu_button.toggleable[data-toggle-value]')",
    `      const focusedImage = dialogMode && document.activeElement?.matches?.('img.img_enlarged')
        ? document.activeElement : null;
      const imageFocus = focusedImage && data.dialog === true && data.dialogId === dialogId
        ? { node: focusedImage, src: focusedImage.getAttribute('src') } : null;
      const focusedChoice = dialogMode && document.activeElement?.matches?.('.menu_button.toggleable[data-toggle-value]')`);
  projected = once(projected,
    '      if (focus && !focus.node.isConnected) {',
    `      if (dialogMode) for (const image of document.querySelectorAll('img.img_enlarged')) {
        image.setAttribute('role', 'button'); image.tabIndex = 0;
        image.setAttribute('aria-label', '缩放原图片');
        image.setAttribute('aria-pressed', String(image.classList.contains('zoomed')));
      }
      if (imageFocus && !imageFocus.node.isConnected) {
        const images = Array.from(document.querySelectorAll('img.img_enlarged'))
          .filter(image => image.getAttribute('src') === imageFocus.src);
        if (images.length === 1) images[0].focus({ preventScroll: true });
      }
      if (focus && !focus.node.isConnected) {`);
  projected = once(projected,
    "\n        (dialogMode && event.target.closest?.('.menu_button')))) return;",
    "\n        (dialogMode && (event.target.closest?.('.menu_button') || event.target.matches?.('img.img_enlarged'))))) return;");
  projected = once(projected,
    "\n          (dialogMode && event.target.closest?.('.menu_button')))) return;",
    "\n          (dialogMode && (event.target.closest?.('.menu_button') || event.target.matches?.('img.img_enlarged'))))) return;");
  projected = once(projected,
    "    document.removeEventListener('keydown', onKey);",
    "    document.removeEventListener('keydown', onKey); worldRuntimeImageZoomStyle.remove();");
  return `const worldRuntimeNativeImageZoomCSS = ${JSON.stringify(ST_NATIVE_IMAGE_POPUP_LAYOUT_STYLE + '\n' + ST_NATIVE_IMAGE_ZOOM_STYLE)};\n${projected}`;
}

export function projectStNativeImageZoomModuleSourcesCandidate(sources) {
  return { ...sources, 'unified-work-renderer.mjs': projectStNativeImageZoomRendererSourceCandidate(sources?.['unified-work-renderer.mjs']) };
}
