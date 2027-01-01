/** The original trusted inline branch, kept separate from executable frames.
 * The caller owns the existing topology save/retire barrier before changing
 * content or crossing between inline and frame; this mount never bypasses it. */
export function mountNativeInlineFragment({ window: host, root, runtime, content, trustedCardMode, openingPreview }) {
  if (trustedCardMode !== true || openingPreview) return null;
  const fragment = runtime.parseTavernInlineFragment(content, host.document);
  if (!fragment) return null;
  const node = host.document.createElement('div');
  node.className = 'mes_text dsh-tavern-inline-fragment';
  node.replaceChildren(fragment); root.append(node);
  const unbind = runtime.bindTavernFontZoom(node, host);
  const colors = runtime.installTavernTextColors(node, {}, runtime.findTavernQuoteRanges);
  let disposed = false;
  return {
    node,
    content,
    dispose() {
      if (disposed) return;
      disposed = true; colors.dispose(); unbind(); node.replaceChildren(); node.remove();
    },
  };
}
