const labels = Object.freeze({ code: Object.freeze({ copyLabel: '复制', copiedLabel: '已复制' }), footnotes: '脚注' });

/** Host adaptation only: the published Markdown component owns parsing,
 * streaming, links, code copy, highlighting and math. Tavern owns text colors.
 */
export function mountNativeMarkdown({ window: host, root, runtime, createMarkdownRoot, resize = () => {} }) {
  root.classList.add('dsh-tavern-colored-markdown');
  const mounted = createMarkdownRoot(root);
  let colors, streaming, disposed = false;
  const observer = new host.MutationObserver(resize);
  observer.observe(root, { subtree: true, childList: true, characterData: true });
  return {
    update(props) {
      if (disposed) throw new Error('DSHT_MARKDOWN_DISPOSED');
      const nextStreaming = props.streaming === true;
      if (nextStreaming && colors) { colors.dispose(); colors = null; }
      mounted.update({ ...props, labels: props.labels ?? labels });
      if (!nextStreaming && !colors) colors = runtime.installTavernTextColors(root, { enabled: true }, runtime.findTavernQuoteRanges);
      else if (!nextStreaming) colors.refresh();
      streaming = nextStreaming;
      resize();
    },
    dispose() { if (disposed) return; disposed = true; observer.disconnect(); colors?.dispose(); mounted.dispose(); },
    inspect: () => ({ streaming, disposed }),
  };
}
