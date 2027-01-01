const before="return React.createElement('div', { className: 'fork-tab-scroll' }, children);";
const after="return React.createElement('div', { className: 'fork-tab-scroll' },\n"+
  "      page === 'library' ? React.createElement('button', { type: 'button', className: 'ap-manage',\n"+
  "        onClick: () => { page = 'stage'; renderPage?.(); } }, '返回舞台设置') : null, children);";
export function patchWorkbenchReturn(source){
  if(source.split(before).length!==2)throw new Error('DSHT_WORKBENCH_RETURN_SEAM');
  return source.replace(before,after);
}
export function restoreWorkbenchReturn(source){
  if(source.split(after).length!==2)throw new Error('DSHT_WORKBENCH_RETURN_SEAM');
  return source.replace(after,before);
}
