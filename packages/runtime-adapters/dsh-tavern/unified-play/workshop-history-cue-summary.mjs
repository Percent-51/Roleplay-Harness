const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const owns = (value, key) => object(value) && Object.hasOwn(value, key);
const text = value => typeof value === 'string' ? value : null;
const states = {done:'本轮已有演出记录',running:'本轮正在编排',partial:'本轮编排尚未完成',missing:'本轮尚未编排',off:'本轮演出未启用',error:'本轮演出读取含错误'};
const times = {day:'白昼',dusk:'黄昏',night:'夜晚'};
function reference(value, figure = false) {
  const id = figure ? value?.figureId : value?.assetId;
  return object(value) && text(value.packId) && text(id) && (figure || text(value.kind))
    ? figure ? `${value.packId} / ${id}` : `${value.packId} / ${value.kind} / ${id}` : null;
}
/** Read-only interpretation of the original asset-packs-v1 DTO. No catalogue,
 * stage execution, action admission or content writer participates. */
export function describeWorkshopHistoryCue(cue) {
  if (!object(cue)) return null;
  const record = object(cue.record) ? cue.record : null, preview = object(cue.preview) ? cue.preview : null;
  const entry = Array.isArray(preview?.entries) ? preview.entries.at(-1) : null;
  const stage = record ? record.end : preview ? entry?.state ?? preview.baseline : cue.baseline;
  const stageSource = record ? '本轮已存演出末状态' : preview ? entry?.state ? '未完成编排的最后检查点' : '未完成编排起点' : object(stage) ? '前轮沿用舞台（非本轮新编排）' : '未提供舞台状态';
  const paragraphs = Array.isArray(cue.body?.paragraphs) ? cue.body.paragraphs.flatMap(row => object(row) && text(row.text) !== null ? [{
    paragraph: Number.isSafeInteger(row.para) && row.para > 0 ? row.para : null,
    speaker: row.kind === 'line' ? text(row.name) || text(row.alias) : '旁白',
    text: row.text, pending: row.pending === true,
  }] : []) : [];
  const total = Array.isArray(cue.units) ? cue.units.length : null;
  const through = Number.isSafeInteger(cue.through) && cue.through >= 0 && total !== null && cue.through <= total ? cue.through : null;
  const status = text(cue.status) ?? text(cue.phase), statusLabel = states[status] ?? (status ? `原演出状态：${status}` : record ? '本轮已有演出记录' : preview ? '本轮编排尚未完成' : '本轮尚未编排');
  const background = !owns(stage, 'scene') ? '未提供背景状态' : stage.scene === null ? '未指定背景' : reference(stage.scene?.background) ?? '未提供背景引用';
  const music = !owns(stage, 'music') ? '未提供音乐状态' : stage.music === null ? '未指定音乐' : reference(stage.music) ?? '未提供音乐引用';
  const cast = Array.isArray(stage?.cast) ? stage.cast.filter(alias => text(alias) !== null).map(alias => {
    const actor = object(stage.actors) && Object.hasOwn(stage.actors, alias) ? stage.actors[alias] : null;
    return {alias,figure:reference(actor?.figure,true),outfit:text(actor?.outfitKey),
      figureState:owns(actor,'figure') && actor.figure === null ? 'unspecified' : reference(actor?.figure,true) ? 'provided' : 'missing',
      outfitState:owns(actor,'outfitKey') && actor.outfitKey === null ? 'unspecified' : text(actor?.outfitKey) !== null ? 'provided' : 'missing'};
  }) : null;
  return {statusLabel,through,total,paragraphs,stageSource,background,music,time:times[stage?.scene?.timeOfDay]??null,variant:text(stage?.scene?.variant),cast,
    error:text(cue.error),errorCode:text(cue.code)};
}

export function createWorkshopHistoryCueSummary(React) {
  const h = React.createElement;
  return function WorkshopHistoryCueSummary({cue}) {
    const summary = describeWorkshopHistoryCue(cue);
    if (!summary) return null;
    return h('section',{'data-history-cue':true,className:'whd-cue'},
      h('h3',null,'读取时演出'),
      h('p',{'data-history-cue-status':true},summary.statusLabel,summary.through === null ? '' : ` · 已编排 ${summary.through} / ${summary.total} 段`),
      summary.error && h('p',{role:'alert'},summary.errorCode ? `${summary.errorCode}：` : '',summary.error),
      h('section',{'aria-label':'读取时舞台摘要'},h('h4',null,summary.stageSource),
        h('dl',{className:'whd-stage-summary'},h('dt',null,'背景'),h('dd',null,summary.background,summary.time ? ` · ${summary.time}` : '',summary.variant ? ` · 变体 ${summary.variant}` : ''),
          h('dt',null,'音乐'),h('dd',null,summary.music),h('dt',null,'在场人物'),h('dd',null,
            summary.cast === null ? '未提供在场人物状态' : !summary.cast.length ? '此状态未列在场人物' : h('ul',null,summary.cast.map((actor,index)=>h('li',{key:index},
              actor.alias,actor.figure ? ` · ${actor.figure}` : actor.figureState === 'unspecified' ? ' · 未指定人物引用' : ' · 未提供人物引用',
              actor.outfitState === 'provided' ? ` · 服装 ${actor.outfit}` : actor.outfitState === 'unspecified' ? ' · 未指定服装' : ' · 未提供服装')))))),
      h('section',{'aria-label':'本轮原文'},h('h4',null,'本轮原文'),summary.paragraphs.length ? h('ol',{className:'whd-paragraphs'},summary.paragraphs.map((row,index)=>h('li',{key:index},
        h('span',{className:'whd-paragraph-meta'},row.paragraph ? `第 ${row.paragraph} 段` : '原段落',row.speaker ? ` · ${row.speaker}` : '',row.pending ? ' · 尚未完整' : ''),h('p',null,row.text)))) : h('p',null,'这次读取未提供原文段落。')),
      h('details',null,h('summary',null,'技术详情：原演出记录'),h('pre',null,JSON.stringify({phase:cue.phase??cue.status,record:cue.record??null,preview:cue.preview??null,baseline:cue.baseline??null},null,2))));
  };
}
