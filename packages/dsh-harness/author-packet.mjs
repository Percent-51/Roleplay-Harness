import { isDeepStrictEqual } from 'node:util';
import { estimateCjkTextTokens } from './token-meter.mjs';
import { hostError, object } from '../desktop-product/batch1-02-host-support.mjs';

// Offsets on the wire count UTF-16 code units of JSON.stringify, not characters
// of the unescaped field. Index each array once, only when an item is requested.
function hasBookRows(value, path) {
  return path.at(-1) === 'character_book' && (path.length === 1 ||
    (path.length === 2 && ['data', 'character'].includes(path[0]))) && Array.isArray(value?.entries);
}

function firstItem(section) {
  if (!section.descriptor.itemPath) return 1;
  // JSON object keys serialize in Object.keys order. Count the prefix once;
  // a nested book or a quoted "entries" string is never a positional marker.
  let offset = 1;
  for (const key of Object.keys(section.value)) {
    offset += JSON.stringify(key).length + 1;
    if (key === 'entries') return offset + 1;
    offset += JSON.stringify(section.value[key]).length + 1;
  }
}

function itemBounds(section, index) {
  const starts = section.starts ??= [firstItem(section)];
  while (starts.length <= index + 1) {
    const item = section.rows[starts.length - 1];
    starts.push(starts.at(-1) + JSON.stringify(item).length + 1);
  }
  return [starts[index], starts[index + 1] - 1];
}

// Disjoint, sorted half-open ranges. An overlapping read can fill a gap but
// a replay of already delivered text must not buy another model round.
function cover(ranges, start, end, lower, upper) {
  if (start >= end) return false;
  let i = ranges.length;
  while (i && ranges[i - 1][1] >= start) i--;
  if (ranges[i]?.[0] <= start && ranges[i][1] >= end) return false;
  // Keep every delivered unit, but moving a page by one unit repeatedly
  // cannot reset the idle budget. Credit overlap only when it closes a gap.
  const first = ranges[i];
  const overlaps = first && first[0] < end && start < first[1];
  const closesEdge = overlaps && ((start === lower && start < first[0]) || (end === upper && end > first[1]));
  let j = i;
  while (j < ranges.length && ranges[j][0] <= end) {
    start = Math.min(start, ranges[j][0]);
    end = Math.max(end, ranges[j++][1]);
  }
  ranges.splice(i, j - i, [start, end]);
  return !overlaps || closesEdge || j - i > 1;
}

function missing(section, index) {
  const [start, end] = index === undefined ? [0, section.json.length] : itemBounds(section, index);
  // A single merged interval must span this item. Seek its start rather
  // than walking every previously delivered entry of a sparse book.
  let lo = 0, hi = section.ranges.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (section.ranges[mid][0] <= start) lo = mid + 1;
    else hi = mid;
  }
  const through = section.ranges[lo - 1]?.[1] ?? 0;
  if (through < end) return Math.max(0, through - start);
}

function acceptPage(section, { index, offset, query, length, next }) {
  if (query !== undefined) {
    // Changing the search term cannot earn credit twice for the same scan.
    if (!length || (offset !== 0 && offset !== section.queries.get(query))) return false;
    if (next !== null) section.queries.set(query, next);
    const through = next ?? section.rows.length;
    if (through <= section.scanned) return false;
    const fresh = offset === section.scanned;
    section.scanned = through;
    return fresh;
  }
  if (index === undefined) return cover(section.ranges, offset, offset + length, 0, section.json.length);
  const [start, end] = itemBounds(section, index);
  const advanced = cover(section.ranges, start + offset, start + offset + length, start, end);
  // Array delimiters are fixed by its known item count. They need no separate
  // lookup when combining complete item reads with pages of the whole array.
  if (offset === 0) cover(section.ranges, start - 1, start);
  if (next === null) cover(section.ranges, end, end + 1);
  return advanced;
}

const at = (value, path) => path.reduce((node, key) => node?.[key], value);
const appendOnly = (before, after) => Array.isArray(before) && Array.isArray(after) && after.length > before.length &&
  before.every((row, index) => isDeepStrictEqual(row, after[index]));

// Only reject this packet's actual placeholders, not arbitrary author data
// with similar keys. A descriptor can also be nested in a newly appended row.
function rejectOutline(value, sections) {
  if (!value || typeof value !== 'object') return;
  const section = value.section;
  if (Number.isSafeInteger(section) && isDeepStrictEqual(value, sections[section]?.descriptor)) {
    throw hostError('GOAL_SECTION_UNREAD', '分区目录不是正文，不能写入作品：' + JSON.stringify({ section, offset: 0 }));
  }
  for (const child of Object.values(value)) rejectOutline(child, sections);
}

function checkChange(card, sections, change) {
  // The goal patcher still owns structural validation. An appended slot has
  // no prior content, including when an earlier change added it in this batch.
  const path = change?.path;
  if (!Array.isArray(path) || !path.length || !Object.hasOwn(change, 'value')) return;
  rejectOutline(change.value, sections);
  let prior = card, newSlot = false;
  for (const [i, key] of path.entries()) {
    if (Array.isArray(prior)) {
      if (!Number.isSafeInteger(key) || key < 0 || key > prior.length) return;
      if (key === prior.length) newSlot = true;
    } else if (!object(prior) || typeof key !== 'string' || !key.trim() || ['__proto__', 'prototype', 'constructor'].includes(key)) return;
    if (!Object.hasOwn(prior, key)) {
      if (i !== path.length - 1) return; // Missing parent: the patcher checks the sequential draft.
      prior = undefined; // A new field can still change an existing, unread row.
      break;
    }
    prior = prior[key];
  }
  if (isDeepStrictEqual(prior, change.value)) return;
  const appended = newSlot || appendOnly(prior, change.value);
  for (const [section, source] of sections.entries()) {
    const depth = Math.min(path.length, source.path.length);
    if (!source.path.slice(0, depth).every((key, i) => key === path[i])) continue;
    if (path.length < source.path.length) {
      const replacement = at(change.value, source.path.slice(depth));
      if (isDeepStrictEqual(replacement, source.value) || appendOnly(source.value, replacement)) continue;
    }
    const itemPath = source.descriptor.itemPath;
    const inEntries = itemPath && path[source.path.length] === 'entries';
    // Only adding whole rows is exempt here; growing a metadata or keyword
    // array still edits the original book or row.
    const rowsPath = inEntries ? itemPath : Array.isArray(source.value) ? source.path : undefined;
    if (appended && rowsPath && path.length === rowsPath.length + (newSlot ? 1 : 0)) continue;
    const index = rowsPath ? path[rowsPath.length] : undefined;
    const offset = missing(source, index);
    if (offset !== undefined) throw hostError('GOAL_SECTION_UNREAD',
      '修改前请先用 read_author_section 读完原文：' + JSON.stringify({ section, index, offset }) +
      (inEntries && index !== undefined ? '，或续读整区：' + JSON.stringify({ section, offset: missing(source) }) : ''));
  }
}

function deliveryEvidence(card, sections, issued) {
  const pending = new Map();
  return {
    record(id, { section, index, offset = 0, query }, result) {
      const page = issued.get(result);
      if (!page || section !== page.section || index !== page.index || offset !== page.offset || query !== page.query) return;
      issued.delete(result);
      pending.set(id, page);
    },
    delivered(messages, batchSize) {
      if (!pending.size) return false;
      let advanced = 0;
      for (const row of messages) {
        if (row.role !== 'tool') continue;
        const page = pending.get(row.tool_call_id);
        if (!page || row.content !== page.content) continue;
        pending.delete(row.tool_call_id);
        if (acceptPage(sections[page.section], page)) advanced++;
      }
      pending.clear();
      return batchSize > 0 && advanced === batchSize;
    },
    assertChanges(changes) {
      if (Array.isArray(changes)) for (const change of changes) checkChange(card, sections, change);
    },
  };
}

// Only the current immutable card is readable. Never register general harness tools on goal calls.
export function authorPacket(data, contextWindow) {
  const {card}=data;
  const limit=Math.min(32000,Math.floor((contextWindow??64000)/2));
  if (!card || estimateCjkTextTokens(JSON.stringify(card))<=limit) return {data,tools:[]};
  const sections=[], issued=new WeakMap();
  let remaining=Math.floor(limit/2);
  function summarize(value,path) {
    const serialized=JSON.stringify(value);
    if (serialized.length<=Math.min(remaining,3000)) { remaining-=serialized.length; return value; }
    if (object(value) && path.length<2 && Object.keys(value).length<=40)
      return Object.fromEntries(Object.entries(value).map(([key,child])=>[key,summarize(child,[...path,key])]));
    const section=sections.length;
    const itemPath=hasBookRows(value,path)?[...path,'entries']:undefined;
    const rows=itemPath?value.entries:Array.isArray(value)?value:undefined;
    const descriptor={section,path:[...path],characters:serialized.length,...(rows?{items:rows.length}:{}),
      ...(itemPath?{itemPath}:{}),
      ...(typeof value==='string'?{preview:value.slice(0,120)}:{})};
    sections.push({path,value,rows,json:serialized,ranges:[],queries:new Map(),scanned:0,descriptor});
    return {...descriptor,path:[...path],...(itemPath?{itemPath:[...itemPath]}:{})};
  }
  const outline=summarize(card,[]);
  const invalidSection = message => Object.assign(hostError('GOAL_SECTION_INVALID',message), { recoverableTool: true });
  const read=Object.assign(({section,index,offset=0,query})=>{
    const selected=sections[section];
    function issue(result) {
      issued.set(result, { section, index, offset, query, content: JSON.stringify(result),
        length: result.json?.length ?? result.hits.length, next: result.next });
      return result;
    }
    if (!Number.isSafeInteger(section)||!selected||!Number.isSafeInteger(offset)||offset<0||index!==undefined &&
      (!selected.rows||!Number.isSafeInteger(index)||index<0||index>=selected.rows.length))
      throw invalidSection('请使用当前目录中的分区、条目及偏移');
    if (query!==undefined) {
      if (typeof query!=='string'||!query.trim()||!selected.rows) throw invalidSection('仅可在数组分区检索非空关键词');
      const hits=[];
      for (let i=offset;i<selected.rows.length;i++) {
        const item=selected.rows[i];
        if (JSON.stringify(item).includes(query)) hits.push({index:i,title:String(item?.title??item?.name??item?.comment??item?.id??'').slice(0,80)});
        if (hits.length===20) return issue({hits,next:i+1});
      }
      return issue({hits,next:null});
    }
    const json=index===undefined?selected.json:selected.json.slice(...itemBounds(selected,index));
    const end=Math.min(offset+Math.min(4096,Math.floor(limit/4)),json.length);
    if (offset>=json.length) throw invalidSection('读取位置超出当前分区');
    return issue({path:index===undefined?[...selected.path]:[...(selected.descriptor.itemPath??selected.path),index],json:json.slice(offset,end),next:end<json.length?end:null});
  },{description:'按目录 section 读取草稿。有 items 时可用 query 查下标，再用 index 读原条。itemPath 指向书内 entries 数组，不传 index 或 query 读整区；next 非空时用作下页 offset。',
    parameters:{type:'object',required:['section'],additionalProperties:false,properties:{query:{type:'string'},
      ...Object.fromEntries(['section','index','offset'].map(k=>[k,{type:'integer',minimum:0}]))}},spillHandled:true});
  return {data:{...data,card:outline,reading:'这是分区目录，section 描述符不是正文。修改已有项前用 read_author_section 查原文，不要把目录写入作品；追加用 items 作为数组下标，数组路径取 itemPath 或 path。'},
    tools:{read_author_section:read},harness:{},maxToolRounds:4,sections:deliveryEvidence(card,sections,issued)};
}
