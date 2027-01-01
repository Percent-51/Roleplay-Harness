import { inspectWorkshopEntry, inspectWorkshopPattern, inspectWorkshopText } from '../compatibility/workshop-semantics.mjs';
import { parseCardInitVariables } from '../compatibility/st-compat/card-formats.mjs';
import { hasCategoricalWorldbookGroups, stWorldbookGroup } from '../compatibility/st-compat/worldbook/index.mjs';
import { identifier } from '../agent-tavern-runtime/protocol.mjs';
import { writerLore } from '../agent-tavern-runtime/writer-isolation.mjs';
import { describeOriginalWorldbooks, describeOriginalRegexes, originalUiTemplatePaths } from '../desktop-product/workshop-card-source-model.mjs';
import { compileLwWork } from '../cooperative-rp-runtime/work-package/schema.mjs';
import { lintLwWork } from '../cooperative-rp-runtime/work-package/linter.mjs';
import { estimateTokens } from './session-compactor.mjs';

const ST = 'sillytavern', AT = 'agent-tavern', LW = 'cooperative-rp-runtime';
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const array = value => Array.isArray(value) ? value : [];
const at = (root, path) => path.reduce((node, key) => node?.[key], root);
const invalid = () => { throw Object.assign(new Error('需要当前工坊的完整工作副本和有效的体检参数'), { code:'WORKSHOP_AUDIT_INPUT', recoverableTool:true }); };
const ref = (targetPath, entryId = null) => ({ targetPath, entryId });
const child = (row, ...parts) => ref([...row.targetPath, ...parts], row.entryId);

// Literal, enabled recursive triggers only. Do not evaluate potentially expensive
// author regexes against an entire library. Walk the graph without recursion.
function inspectRecursion(rows, edge, issue) {
  const trie = new Map();
  for (const row of rows) {
    if (row.exclude || row.constant || row.useRegex) continue;
    for (const key of row.literalKeys) {
      let node = trie;
      for (const char of key) {
        if (!node.has(char)) node.set(char, new Map());
        node = node.get(char);
      }
      (node.targets ??= []).push(row);
    }
  }
  let count = 0;
  for (const row of rows) {
    row.next = new Set();
    if (row.prevent) continue;
    const text = Array.from(row.text.toLowerCase());
    for (let i = 0; i < text.length; i++) {
      let node = trie;
      for (let j = i; j < text.length && (node = node.get(text[j])); j++) {
        for (const target of node.targets ?? []) {
          if (row.next.has(target)) continue;
          if (++count > 50000) {
            issue('RECURSION_LIMIT', row.contentRef, '递归关系超过 5 万条，环路检查未完成。', '先收窄泛触发词再体检。');
            return;
          }
          row.next.add(target);
          edge('trigger', row.contentRef, target.keyRef);
        }
      }
    }
  }
  const active = new Set(), done = new Set();
  for (const root of rows) {
    if (done.has(root)) continue;
    const stack = [];
    const push = row => { stack.push({row, it:row.next.values()}); active.add(row); };
    push(root);
    while (stack.length) {
      const {row,it} = stack.at(-1);
      const target = it.next().value;
      if (!target) { active.delete(row); done.add(row); stack.pop(); continue; }
      if (active.has(target)) issue('RECURSIVE_TRIGGER', row.contentRef, `正文可触发条目 ${target.id} 并形成递归环。`,
        '检查链路，按需关闭递归传播或缩小触发词范围。', 'warning', target.id);
      else if (!done.has(target)) push(target);
    }
  }
}

// AT 的分组在兼容书上，定位却须用当前可编辑目录。两书可能因停用项而错位。
function inspectConstantGroups(rows, book, atPack, issue) {
  const groups = new Map();
  let originals, visible;
  if (atPack) {
    if (atPack.workshopSemantics?.enabled || !Array.isArray(book.entries)) return;
    // 体检可以先于整卡校验执行；目录损坏时不能断言哪些条目能竞争。
    if (!book.entries.every(object) || !book.entries.some(row => row.group || row.extensions?.group)) return;
    const worldbook = rows.map(({ row }) => row.knownBy == null ? { ...row, knownBy: ['player'] } : row);
    if (!worldbook.every(row => Array.isArray(row.knownBy))) return;
    visible = new Set(writerLore({ ...atPack, worldbook }).map(row => row.id));
    originals = new Map(book.entries.map(row => [row.id, row]));
  }
  for (const { row, where } of rows) {
    if (visible && !visible.has(row.id)) continue;
    const entry = originals ? originals.get(row.id) : row;
    if (!entry || entry.enabled === false || entry.disabled || entry.disable) continue;
    const group = stWorldbookGroup(entry, book);
    if (!group || typeof group !== 'string') continue;
    for (const name of new Set(group.split(/,\s*/).filter(Boolean))) {
      if (!groups.has(name)) groups.set(name, { count: 0 });
      const members = groups.get(name);
      members.count++;
      if (entry.constant) members.anchor ??= where;
    }
  }
  for (const [group, { count, anchor }] of groups) {
    if (count < 2 || !anchor) continue;
    issue('CONSTANT_GROUP_CONFLICT', anchor,
      `竞争组「${group}」内有 ${count} 条启用条目（含常驻项）：同组触发时通常只会选中其中一条，可能让其他常驻或命中条目本轮未注入。`,
      '请核对这些条目是否需要同时生效。若希望并存（例如常驻规则与普通线索共存），请将相关条目的「包含分组」留空或改用不同组名并保存；若本来就打算随机或按权重互斥选一条，则无需修改。',
      'warning', group);
  }
}

export function auditWorkshopSource({ runtimeId, card, revision, constantTokenBudget = 4096 } = {}) {
  if (![ST, AT, LW].includes(runtimeId) || !object(card) || !Number.isSafeInteger(constantTokenBudget) || constantTokenBudget < 0) invalid();
  const issues = [], edges = [], seen = new Set(), definitions = new Map(), uses = [], reads = new Set();
  const definedObjects = new Set(), projections = new Map();
  const budget = { constantTokens:0, constantTokenBudget, constantEntries:0 };
  const edge = (kind, from, to, name) => edges.push({ kind, from, to, ...(name && {name}) });
  function issue(code, where, message, suggestion, severity = 'warning', detail = '') {
    const {targetPath,entryId} = where;
    const anchor = targetPath.slice();
    if (entryId !== null) {
      const beat = anchor.indexOf('beats');
      const index = beat >= 0 && typeof anchor[beat+1] === 'number' ? beat+1 : anchor.findIndex(k => typeof k === 'number');
      if (beat >= 1 && typeof anchor[beat-1] === 'number') {
        const chapter = at(card,anchor.slice(0,beat));
        if (chapter?.id != null) anchor[beat-1] = {id:chapter.id};
      }
      if (index >= 0) anchor[index] = { id:entryId };
    }
    const issueId = JSON.stringify([runtimeId,code,anchor,detail]);
    if (seen.has(issueId)) return;
    seen.add(issueId);
    issues.push({ issueId, severity, code, targetPath, entryId, message, suggestion });
  }
  function variable(kind, name, where, offset, local) {
    if (typeof name !== 'string' || !name) return;
    const key = name.replace(/^(?:state|stat_data|variables|ledger|ai)\./, '').replace(/\[(\d+)\]/g,'.$1');
    if (kind === 'define') (local ?? definitions).set(key, where);
    else {
      const binding = kind === 'binding' ? local?.get(key) ?? (local && key === name ? projections.get(key) : undefined) : undefined;
      uses.push({ kind, key, where, offset, binding });
      if ((kind === 'read' || kind === 'binding') && !binding) reads.add(key);
    }
  }
  function scan(text, where, template = false, local) {
    if (typeof text !== 'string') return;
    for (const { kind, name, offset } of inspectWorkshopText(text)) {
      if (kind === 'external') {
        const origin = name.split(/[?#]/)[0].split('/').slice(0,3).join('/');
        issue('EXTERNAL_RESOURCE', where, '模板或脚本依赖外部资源，离线或未授权时可能被拦截。', '改用包内资源，或核对受控租约和授权。', 'warning', origin);
      } else if (kind === 'macro' || kind === 'binding' && !template && !/^(?:state|stat_data|variables|ledger|ai)\./.test(name)) {
        issue('MACRO_UNRESOLVED', where, `无法静态确认宏「${name}」会展开。`, '核对宏名与渲染阶段；自定义模板请实际预览。', 'warning', name);
      } else if (runtimeId !== LW || !['time','phase','cycle','location','location.name','location.id','present.names','present.ids'].includes(name)) {
        variable(kind, name, where, offset, local);
      }
    }
  }
  function schema(row, where, local) {
    const fields = ['variables','variableSchema','variable_schema','initialVariableState','initial_variable_state','stat_data','stateSchema','initVars'];
    if (where.targetPath.at(-1) === 'mvu') fields.push('schema');
    for (const field of fields) {
      let values = row?.[field];
      const path = child(where, field);
      const encoded = typeof values === 'string';
      if (encoded) {
        try { values = JSON.parse(values); } catch { issue('SCHEMA_TEXT', path, '变量声明不是可解析的 JSON。','核对变量定义，文字约定无法参与静态检查。'); continue; }
      }
      if (!object(values)) continue;
      function define(table, inner = [], prefix = '') {
        if (object(table.properties)) { table = table.properties; inner = [...inner,'properties']; }
        for (const [key, def] of Object.entries(table)) {
          const nested = [...inner,key];
          variable('define', prefix + key, encoded ? {...path,innerPath:nested,encoding:'json'} : child(path,...nested), undefined, local);
          if (object(def?.properties)) {
            if (!local) definedObjects.add(prefix + key);
            define(def, nested, prefix + key + '.');
          }
        }
      }
      define(values);
    }
  }
  function surface(row, where, fieldKind = 'read') {
    // A template's local schema or alias must not satisfy a sibling's missing binding.
    const local = new Map();
    schema(row, where, local);
    for (const [name,key] of Object.entries(row?.bindings ?? {})) {
      local.set(name,child(where,'bindings',name));
      variable('read', key, child(where,'bindings',name));
    }
    for (const k of ['html','htmlTemplate','template','css','cssTemplate','script','jsTemplate','javascript']) scan(row?.[k], child(where,k), true, local);
    array(row?.fields).forEach((key,i) => variable(fieldKind,key,child(where,'fields',i)));
  }
  function book(rows, recursive, atPack, competition) {
    const enabled = [], ids = new Map(), keys = new Map();
    // 先报整组互斥，避免数百条重复触发词把可定位的原因挤到翻页之后。
    if (competition) inspectConstantGroups(rows, competition, atPack, issue);
    for (const {row,where} of rows) {
      if (!object(row)) { issue('BOOK_INVALID',where,'条目结构无效。','恢复条目对象。','error'); continue; }
      const item = inspectWorkshopEntry(row, where.entryId);
      if (runtimeId === ST && /\[initvar\]/i.test(row.comment ?? row.title ?? '')) {
        const source = child(where,'content');
        try {
          const initial = parseCardInitVariables(row.content);
          if (!object(initial)) throw new Error('需要对象');
          for (const name of Object.keys(initial)) variable('define',name,{...source,innerPath:[name],encoding:'yaml'});
        } catch { issue('INITVAR_INVALID',source,'初始化变量无法解析。','检查初始化条目的 YAML 或 JSON 对象。','error'); }
        continue;
      }
      // AT 校验整本目录的身份，但停用项不参与触发、预算与关联。仅非兼容包可省略原生 ID。
      if (!item.enabled && !atPack) continue;
      const index = where.targetPath.at(-1);
      let id;
      if (atPack) {
        const rawId = row.id === undefined && !atPack.stCompatibility ? 'native-' + index : row.id;
        try { id = identifier(rawId, '世界条目ID'); }
        catch (error) {
          if (error.code !== 'INPUT_INVALID') throw error;
          issue('ENTRY_ID_INVALID',child(where,'id'),error.message,'','error',index);
          id = null;
        }
      } else id = String(where.entryId);
      if (id !== null) {
        const duplicate = ids.has(id);
        if (duplicate) issue('DUPLICATE_ENTRY',where,'世界书条目 ID 重复。','为各条目分配唯一 ID。','error',index);
        if (item.enabled) ids.set(id,where);
        else if (!duplicate) ids.set(id,null);
      }
      if (!item.enabled) continue;
      const keyField = row.keys !== undefined ? 'keys' : row.key !== undefined ? 'key' : row.keywords !== undefined || runtimeId === AT ? 'keywords' : 'keys';
      const keyRef = row.extensions?.keys || row.extensions?.key ? child(where,'extensions', row.extensions.keys ? 'keys' : 'key') : child(where,keyField);
      const contentRef = row.extensions?.content != null ? child(where,'extensions','content') : child(where, row.text != null ? 'text' : 'content');
      const text = String(at(card,contentRef.targetPath) ?? '');
      const constant = runtimeId === LW ? row.mode === 'constant' : item.constant;
      const literalKeys = new Set();
      if (constant) {
        budget.constantEntries++;
        budget.constantTokens += estimateTokens(text);
        if (budget.constantTokens > constantTokenBudget) issue('CONSTANT_BUDGET',contentRef,'常驻正文累计超过预算。','将低频资料改成按需触发，或拆分常驻摘要。');
      } else if (runtimeId !== LW) {
        for (const raw of item.keys) {
          const key = String(raw).trim();
          if (!key) continue;
          const normalized = item.useRegex ? key : key.toLowerCase();
          if (item.useRegex || /^\/.+\/[gimsuy]*$/.test(key)) {
            if (inspectWorkshopPattern(key,{keyword:true}).error) issue('KEY_REGEX_INVALID',keyRef,'触发正则语法无效。','修复正则表达式及标志位。','error',key);
          } else literalKeys.add(normalized);
          if (keys.has(normalized)) issue('DUPLICATE_KEY',keyRef,`触发词与条目 ${keys.get(normalized)} 重复。`,'核对是否需要共同触发，删除冗余词或添加限定条件。','warning',normalized);
          else keys.set(normalized,id);
        }
        if (!item.keys.some(key => String(key).trim())) issue('EMPTY_KEY',keyRef,'非常驻条目没有有效触发词。','添加主触发词或明确设为常驻。');
      }
      scan(text,contentRef);
      enabled.push({ ...item, id, text, literalKeys, keyRef, contentRef, row, where });
    }
    for (const {row,where} of enabled) {
      const path = runtimeId === LW ? ['links'] : row.relatedEntryIds ? ['relatedEntryIds'] : ['extensions','rph_at','relatedEntryIds'];
      array(at(row,path)).forEach((target,i) => {
        const from = child(where,...path,i), to = ids.get(String(target));
        if (to) edge('related',from,to);
        else issue('ENTRY_MISSING',from,`找不到关联条目 ${target}。`,'改为已有条目 ID 或解除关联。','warning',target);
      });
    }
    if (recursive) inspectRecursion(enabled,edge,issue);
  }
  const indexed = (items,path) => array(items).map((row,i) => ({row,where:ref([...path,i],row?.id ?? row?.uid ?? i)}));
  if (runtimeId === LW) {
    const paths = [['rules'],['lore','rules'],['lore','entries'],['lore','global']];
    const entries = paths.flatMap(path => indexed(at(card,path),path));
    book(entries,false);
    for (const key of Object.keys(card.ledger?.fields ?? {})) variable('define',key,ref(['ledger','fields',key]));
    for (const [alias, source] of Object.entries(card.ui?.projection ?? {})) {
      const where = ref(['ui','projection',alias]);
      projections.set(alias,where);
      if (/^(ledger|ai)\./.test(source)) variable('read',source,where);
    }
    const templateKey = card.ui?.templates != null ? 'templates' : 'uiTemplates';
    for (const {row,where} of indexed(card.ui?.[templateKey],['ui',templateKey])) if (row && row.enabled !== false && !row.disabled) surface(row,where);
    for (const {row,where} of indexed(card.actions,['actions'])) {
      for (const [obj,key,kind] of [['requires','ledger','read'],['effects','ledgerDelta','write'],['effects','ledgerSet','write']])
        for (const name of Object.keys(row?.[obj]?.[key] ?? {})) variable(kind,name,child(where,obj,key,name));
      scan(row?.receiptTemplate,child(where,'receiptTemplate'),true);
    }
    for (const {row,where} of entries) for (const k of Object.keys(row?.requiresLedger ?? {})) variable('read',k,child(where,'requiresLedger',k));
    auditLw(card,entries,indexed,issue,edge);
  } else {
    const base = card.fields ? ['fields'] : card.data ? ['data'] : [];
    const body = at(card,base);
    for (const path of [base, [...base,'extensions']]) {
      schema(at(card,path),ref(path));
      for (const key of ['mvu','tavern_helper']) schema(at(card,[...path,key]),ref([...path,key]));
    }
    for (const key of ['description','scenario','first_mes','mes_example','system_prompt','post_history_instructions','premise']) scan(body[key],ref([...base,key]));
    for (const key of ['alternate_greetings','alternateGreetings','openings']) array(body[key]).forEach((text,i) => scan(text,ref([...base,key,i])));
    const source = card.fields ?? card;
    for (const src of describeOriginalWorldbooks(source)) {
      const path = [...(card.fields ? base : []), ...src.path];
      if (src.error) { if (src.value != null) issue('BOOK_INVALID',ref(path),'世界书不是有效条目数组。','检查 entries 结构。','error'); continue; }
      const nativeAt = runtimeId === AT && !src.wrapped && src.path.length === 1 && src.path[0] === 'worldbook';
      const competition = runtimeId === ST ? { groupIsCategory: src.value?.groupIsCategory || hasCategoricalWorldbookGroups(body) }
        : nativeAt && source.stCompatibility?.worldbook;
      book(indexed(src.entries,src.wrapped ? [...path,'entries'] : path),src.value?.recursive_scanning ?? src.value?.recursiveScanning,
        nativeAt ? source : undefined, competition);
    }
    const rules = runtimeId === AT ? [{entries:body.displayRules,path:['displayRules']}] : describeOriginalRegexes(card.fields ?? card);
    for (const src of rules) for (const {row,where} of indexed(src.entries,[...(card.fields ? base : []), ...src.path])) {
      if (!row || row.disabled || row.enabled === false) continue;
      const field = ['findRegex','find_regex','pattern','regex','find'].find(k => row[k] != null) ?? 'findRegex';
      const pattern = inspectWorkshopPattern(row,{inlineFlags:runtimeId === ST});
      const target = ['replaceString','replace_string','replacement','replace'].find(k => row[k] != null);
      if (pattern.error) issue('REGEX_INVALID',child(where,field),pattern.error,'检查括号、转义与正则标志位。','error');
      if (pattern.missing?.length) {
        issue('REGEX_CAPTURE_MISSING',child(where,target),`未找到替换引用 ${pattern.missing.join('、')} 对应的捕获组。`,'核对捕获分组的编号或名称。');
      }
      if (row.substituteRegex) scan(row[field],child(where,field));
      if (target) scan(row[target],child(where,target),true);
    }
    for (const path of originalUiTemplatePaths(card.fields ?? card)) {
      const full = [...(card.fields ? base : []), ...path];
      for (const {row,where} of indexed(at(card,full),full)) if (row?.enabled !== false && !row?.disabled) surface(row,where);
    }
    for (const [key,item] of Object.entries(body.ui ?? {})) {
      const path = [...base,'ui',key];
      // AT validates fields on all three surfaces, but only the HUD renders
      // a field list. The other two can still read values through their HTML.
      const referenceOnly = runtimeId === AT && (key === 'inline_card' || key === 'panel_stage');
      if (Array.isArray(item)) for (const {row,where} of indexed(item,path)) surface(row,where);
      else surface(item,ref(path),referenceOnly ? 'related' : 'read');
    }
    if (runtimeId === AT) {
      // projectVisualUi lists the whole schema by default. An explicit []
      // hides it; an implicit read has no author-supplied field path to link.
      if (body.ui?.hud?.fields === undefined && object(body.stateSchema)) {
        for (const key of Object.keys(body.stateSchema)) reads.add(key);
      }
      const resources = new Map();
      for (const {row,where} of indexed(body.actionCatalog?.resources,[...base,'actionCatalog','resources'])) {
        if (row?.id) resources.set(row.id,where);
        variable('read',row?.stateKey,child(where,'stateKey'));
      }
      const actions = indexed(body.actionCatalog?.actions,[...base,'actionCatalog','actions']);
      for (const {row,where} of actions) array(row?.resourceIds).forEach((id,i) => {
        const from = child(where,'resourceIds',i), to = resources.get(id);
        edge('resource',from,to ?? null,id);
        if (!to) issue('RESOURCE_MISSING',from,`行动引用了未声明资源 ${id}。`,'选择资源目录中的 ID 或补全资源声明。','error',id);
      });
      array(body.chapters).forEach((chapter,i) => actions.push(...indexed(chapter?.beats,[...base,'chapters',i,'beats'])));
      for (const {row,where} of actions) array(row?.when).forEach((c,i) => variable('read',c?.key,child(where,'when',i,'key')));
    }
  }
  for (const {kind,key,where,offset,binding} of uses) {
    const root = key.split('.')[0];
    const target = binding ?? definitions.get(key) ?? (definedObjects.has(root) ? undefined : definitions.get(root));
    edge(kind,{...where,offset},target ?? null,key);
    if (!target && kind !== 'write') issue(kind === 'binding' ? 'DANGLING_BINDING' : 'UNDEFINED_READ',where,
      `未找到变量 ${key} 的声明。`,'核对变量路径和初始值，动态脚本变量需人工确认。','warning',key);
    if (kind === 'write' && !reads.has(key)) issue('UNUSED_WRITE',where,`没有发现变量 ${key} 的静态读取点。`,'检查 UI 绑定或删除不再使用的写入。','warning',key);
  }
  return { runtimeId,revision,ok:!issues.some(i => i.severity === 'error'),budget,issues,edges };
}

function auditLw(card, entries, indexed, issue, edge) {
  const actors = indexed(card.characters?.fixed,['characters','fixed']);
  const actorById = new Map(actors.map(r => [r.row?.id,r.where]));
  const locations = indexed(card.lore?.locations,['lore','locations']);
  const actions = indexed(card.actions,['actions']);
  const openings = indexed(card.openings,['openings']);
  // 编译后无法区分作者明确公开与缺省公开，必须在原稿上定位。
  if (openings.length > 1) for (const {row,where} of openings) {
    if (row?.playerOpening === undefined) issue('LW_OPENING_FALLBACK', child(where,'playerOpening'),
      '此开局没有独立首屏，可能沿用默认开局的时间或地点。','按本锚点填写 playerOpening，只写玩家此时所见。');
  }
  for (const {row,where} of locations) if (row && Object.hasOwn(row,'region')) {
    issue('LW_LOCATION_REGION',child(where,'region'),'地点的 region 不会参与区域匹配。','请使用 domain，核对后移除 region。',
      row.domain ? 'warning' : 'error');
  }
  for (const {row,where} of entries) {
    if (!row) continue;
    if ((where.targetPath[0] === 'rules' || row.family === 'rules') && row.initialVisibility == null)
      issue('LW_IMPLICIT_PUBLIC',child(where,'initialVisibility'),'规则未声明 initialVisibility，默认公开。','幕后规则设为 world_only；公开常识可显式设为 public。');
    if (row.mode == null && (row.family === 'event_node' || row.observableClue || row.triggers?.locations?.length))
      issue('LW_IMPLICIT_MODE',child(where,'mode'),row.family === 'event_node' ? '事件默认 conditional，请核对触发条件。' : '现场线索默认 smart，可能跨地点预选。',
        '如只应在现场触发，请明确 mode 为 conditional 并核对地点与时机。');
  }
  for (const {row,where} of actors) array(row?.dossier).forEach((slot,i) => {
    if ((slot?.use ?? 'subject') === 'subject' && /攻略|上帝视角|全知视角|幕后真相|玩家(?:必须|需要|可以通过|只要)|读者须知|解锁条件/u.test(slot?.text ?? ''))
      issue('LW_DOSSIER_VIEW',child(where,'dossier',i,'use'),'底档可能含攻略或幕后信息，subject 会交给人物本人。',
        '全知资料用 world；本人只保留亲历、信念与可能的误会。');
  });
  function actorReference(id,from) {
    const target = actorById.get(id);
    edge('actor',from,target ?? null,id);
    if (!target) issue('UNKNOWN_ACTOR',from,`人物 ${id} 未声明。`,'改为固定人物 ID 或移除该引用。','error',id);
  }
  for (const {row,where} of [...entries,...indexed(card.lore?.clocks,['lore','clocks']),...indexed(card.clocks,['clocks'])]) {
    for (const field of ['initialVisibility','visibility']) for (const key of ['actorIds','excludeActorIds']) {
      array(row?.[field]?.[key]).forEach((id,i) => actorReference(id,child(where,field,key,i)));
    }
  }
  if (!object(card.world)) return issue('LW_WORK_INVALID',ref(['world']),'缺少世界定义。','先填写世界设定。','error');
  if (!openings.length && !object(card.world.opening)) return issue('LW_WORK_INVALID',ref(['openings']),'尚未设置开局。','请至少添加一个开局。','error');
  if (!openings.length) openings.push({row:card.world.opening,where:ref(['world','opening'])});
  for (const {row,where} of openings) {
    const present = row?.present ?? card.world?.opening?.present;
    array(present).forEach((id,i) => {
      const from = row?.present ? child(where,'present',i) : ref(['world','opening','present',i]);
      actorReference(id,from);
    });
    try {
      const work = compileLwWork(card,{openingId:row?.id});
      const lint = lintLwWork(work);
      for (const item of [...lint.errors,...lint.warnings]) {
        const destination = item.alias ? ref(['ui','projection',item.alias])
          : item.actorId ? actorById.get(item.actorId)
          : item.actionId ? actions.find(a => a.row?.id === item.actionId)?.where
          : item.locationId ? locations.find(l => l.row?.id === item.locationId)?.where
          : item.entryId ? entries.find(e => e.row?.id === item.entryId)?.where
          : item.field?.startsWith('world.') ? ref(item.field.split('.')) : null;
        const here = destination ?? where;
        const field = item.targetId ? child(here,'tensions',item.targetId)
          : item.code.includes('RECEIPT') ? child(here,'receiptTemplate')
          : item.code === 'ENTRY_UNKNOWN_LEDGER_FIELD' ? child(here,'requiresLedger',item.field)
          : item.code === 'ENTRY_UNKNOWN_CLOCK' ? child(here,'requiresClocks',item.clockId) : here;
        const suggestion = item.code === 'ISOLATED_LOCATION' ? '检查此开局到该地点的有向路线，确认是否有意隔离。'
          : item.code.includes('WORLD_ONLY') ? '移除公开投影或回执中的幕后引用，勿改变原字段权限。'
          : '核对对应条目的声明、引用 ID 和可见范围。';
        issue(item.code,field,item.message,suggestion,item.severity,[row?.id,item.field,item.eventId,item.stageId,item.slotId,item.locationId,item.clockId]);
      }
    } catch (cause) {
      issue(cause.code ?? 'LW_COMPILE',where,cause.message,'先修复该开局的编译错误，随后重新运行完整体检。','error');
    }
  }
}

// 路径中也有作者自定的 UI 键名；issueId、entryId、消息和建议都可能包含原文。
const receiptFields = new Set([
  'data', 'fields', 'extensions', 'description', 'scenario', 'first_mes', 'mes_example', 'system_prompt',
  'post_history_instructions', 'premise', 'alternate_greetings', 'alternateGreetings', 'openings',
  'character_book', 'worldbook', 'worldbooks', 'entries', 'id', 'content', 'keys', 'key', 'keywords', 'relatedEntryIds',
  'regex_scripts', 'regexScripts', 'displayRules', 'findRegex', 'find_regex', 'pattern', 'regex', 'find',
  'replaceString', 'replace_string', 'replacement', 'replace', 'uiTemplates', 'ui', 'bindings', 'html', 'template',
  'css', 'script', 'javascript', 'htmlTemplate', 'cssTemplate', 'jsTemplate', 'actionCatalog', 'resources',
  'actions', 'resourceIds', 'stateKey', 'chapters', 'beats', 'when', 'variables', 'variableSchema', 'mvu', 'schema',
]);
const receiptLimit = 6;

export function savedWorkshopHealth(runtimeId, beforeRevision, revision, snapshots) {
  const unavailable = reason => ({ status: 'unavailable', revision: Number.isSafeInteger(revision) ? revision : null, reason });
  try {
    const { before, saved } = snapshots ?? {};
    if (!object(before?.card) || !object(saved?.card)) return unavailable('source_unavailable');
    if (!Number.isSafeInteger(beforeRevision) || !Number.isSafeInteger(revision) || before.revision !== beforeRevision ||
        saved.revision !== revision || revision !== beforeRevision + 1) return unavailable('revision_mismatch');

    const inspect = source => auditWorkshopSource({ runtimeId, card: source.card, revision: source.revision }).issues;
    const prior = new Map(inspect(before).map(issue => [issue.issueId, issue]));
    const current = inspect(saved);
    const addedIssues = [], unchanged = [];
    let added = 0, errors = 0;
    for (const issue of current) {
      if (issue.code === 'RECURSION_LIMIT') return unavailable('audit_incomplete');
      if (issue.severity === 'error') errors++;
      const known = prior.delete(issue.issueId);
      if (!known) added++;
      const group = known ? unchanged : addedIssues;
      if (group.length < receiptLimit) group.push(issue);
    }
    const resolvedIssues = [];
    for (const issue of prior.values()) {
      if (issue.code === 'RECURSION_LIMIT') return unavailable('audit_incomplete');
      if (resolvedIssues.length < receiptLimit) resolvedIssues.push(issue);
    }
    const issues = [];
    function include(change, issue) {
      if (!issue || issues.length >= receiptLimit) return;
      const targetPath = issue.targetPath.slice(0, 10).map(k => Number.isSafeInteger(k) || receiptFields.has(k) ? k : '*');
      issues.push({ change, code: issue.code, severity: issue.severity, targetPath });
    }
    for (let i = 0; i < receiptLimit; i++) {
      include('added', addedIssues[i]);
      include('resolved', resolvedIssues[i]);
    }
    for (const issue of unchanged) include('unchanged', issue);
    return { status: 'checked', revision, beforeRevision, total: current.length, errors, warnings: current.length - errors,
      added, resolved: prior.size, issues };
  } catch {
    // 写入已经完成。体检异常不能变成可重试的写入错误。
    return unavailable('audit_failed');
  }
}

export function workshopHealthTool(readSource) {
  if (typeof readSource !== 'function') invalid();
  const run = async (input = {}) => {
    const { offset = 0, limit = 20, issueId } = input;
    if (Object.keys(input).some(key => !['offset','limit','issueId'].includes(key)) || !Number.isSafeInteger(offset) || offset < 0 ||
        !Number.isInteger(limit) || limit < 1 || limit > 50 || issueId !== undefined && typeof issueId !== 'string') invalid();
    const {edges,issues,...report} = auditWorkshopSource(await readSource());
    const matches = issueId === undefined ? issues : issues.filter(row => row.issueId === issueId);
    return { ...report, edgeCount:edges.length, total:matches.length, issues:matches.slice(offset,offset + limit) };
  };
  return Object.assign(run, { description:'只读体检当前作品的变量、世界书、正则、模板和 LW 编译问题。按 issueId 重查，按 targetPath 与当前修订提议修复。',
    parameters:{type:'object',additionalProperties:false,properties:{offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:50},issueId:{type:'string'}}} });
}
