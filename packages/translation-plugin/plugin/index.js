api.translation.project(context => {
  const { kind, segments, options } = context;
  const selected = options.view === 'original' || options.scope !== 'all' && !['body', 'opening'].includes(kind)
    ? [] : segments.filter(segment => options.scope !== 'dialogue' || segment.dialogue);
  return { segmentIds: selected.map(segment => segment.id), direction: options.direction,
    targetLanguage: options.direction === 'to-chinese' ? 'zh-CN' : options.targetLanguage, view: options.view };
});
