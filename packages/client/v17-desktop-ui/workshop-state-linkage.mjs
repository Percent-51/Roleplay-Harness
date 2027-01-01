// Generic AT stateSchema <-> HUD declaration <-> worldbook/rule static reference audit.
// Aligns strictly with packages/agent-tavern-runtime/visual-ui.mjs (default <dl> table + custom ui.hud.html)
// and packages/compatibility/play-display-regex.mjs (text-node-only {{var}} value bindings).
// Zero single-card or variable-name hardcoding; static inspection never claims runtime visibility or trigger certainty.

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasIdentifier(text, key) {
  if (!text || !key) return false;
  const pattern = new RegExp(`(?:^|[^A-Za-z0-9_])${escapeRegExp(key)}(?:$|[^A-Za-z0-9_])`);
  return pattern.test(text);
}

function hasLabelMention(text, label) {
  if (!text || typeof label !== 'string') return false;
  const trimmed = label.trim();
  if (trimmed.length < 2) return false;
  return text.includes(trimmed);
}

function readSchemaEntries(rawCard) {
  const schema = rawCard?.stateSchema ?? rawCard?.pack?.stateSchema ?? null;
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return [];
  return Object.entries(schema).map(([key, def]) => {
    const isObj = def && typeof def === 'object' && !Array.isArray(def);
    const label = isObj && typeof def.label === 'string' ? def.label.trim() : '';
    const type = isObj && typeof def.type === 'string' ? def.type.trim() : '';
    return { key, label, type };
  });
}

const HUD_DIFF_ALLOWED_KEYS = new Set(['label', 'left', 'right', 'floorZero']);

// Strictly validate AT ui.hud.differences per AT1-HUD-DELTA-CONTRACT & AT1-HUD-DELTA-FAMILY.
// Does NOT exclude by cardOrigin.family or stCompatibility.
export function auditHudDifferences(hud, schemaEntries = []) {
  const rawDiffs = hud?.differences;
  if (rawDiffs === undefined) {
    return { declared: false, items: [], issues: [] };
  }
  if (!Array.isArray(rawDiffs)) {
    return {
      declared: true,
      items: [],
      issues: [{
        index: -1,
        label: '',
        left: '',
        right: '',
        code: 'HUD_DIFFERENCE_INVALID',
        reasons: ['not-array'],
        text: 'ui.hud.differences 必须为数组。'
      }]
    };
  }

  const schemaTypeByKey = new Map();
  for (const entry of Array.isArray(schemaEntries) ? schemaEntries : []) {
    if (entry && typeof entry.key === 'string') {
      schemaTypeByKey.set(entry.key, entry.type || '');
    }
  }
  const hudFields = Array.isArray(hud?.fields) ? hud.fields.map(String) : null;

  const items = [];
  const issues = [];
  for (let index = 0; index < rawDiffs.length; index++) {
    const row = rawDiffs[index];
    const reasons = [];
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      const msg = `第 ${index + 1} 项差额声明必须是对象。`;
      items.push({ index, label: '', left: '', right: '', floorZero: false, valid: false, reasons: ['not-object'] });
      issues.push({ index, label: '', left: '', right: '', code: 'HUD_DIFFERENCE_INVALID', reasons: ['not-object'], text: msg });
      continue;
    }

    const extraKeys = Object.keys(row).filter((k) => !HUD_DIFF_ALLOWED_KEYS.has(k));
    if (extraKeys.length > 0) {
      reasons.push(`含有未允许字段：${extraKeys.join('、')}`);
    }

    const label = typeof row.label === 'string' ? row.label.trim() : '';
    if (!label) reasons.push('label 必须为非空文本');

    const left = typeof row.left === 'string' ? row.left.trim() : '';
    const right = typeof row.right === 'string' ? row.right.trim() : '';
    if (!left || left.includes('.')) reasons.push('left 必须为顶层字段名');
    if (!right || right.includes('.')) reasons.push('right 必须为顶层字段名');
    if (left && right && left === right) reasons.push('left 与 right 不能为同一字段');

    if (row.floorZero !== undefined && typeof row.floorZero !== 'boolean') {
      reasons.push('floorZero 若指定必须为布尔值');
    }

    if (left && !left.includes('.') && (!hudFields || !hudFields.includes(left))) {
      reasons.push(`left「${left}」未在 ui.hud.fields 中显式列出`);
    }
    if (right && !right.includes('.') && (!hudFields || !hudFields.includes(right))) {
      reasons.push(`right「${right}」未在 ui.hud.fields 中显式列出`);
    }

    const leftType = left && !left.includes('.') ? schemaTypeByKey.get(left) : undefined;
    const rightType = right && !right.includes('.') ? schemaTypeByKey.get(right) : undefined;
    if (left && !left.includes('.')) {
      if (!schemaTypeByKey.has(left)) reasons.push(`left「${left}」未在 stateSchema 中定义`);
      else if (leftType !== 'integer' && leftType !== 'number') reasons.push(`left「${left}」须为 integer 或 number 类型`);
    }
    if (right && !right.includes('.')) {
      if (!schemaTypeByKey.has(right)) reasons.push(`right「${right}」未在 stateSchema 中定义`);
      else if (rightType !== 'integer' && rightType !== 'number') reasons.push(`right「${right}」须为 integer 或 number 类型`);
    }
    if (
      (leftType === 'integer' || leftType === 'number') &&
      (rightType === 'integer' || rightType === 'number') &&
      leftType !== rightType
    ) {
      reasons.push(`left「${left}」(${leftType}) 与 right「${right}」(${rightType}) 类型须一致`);
    }

    const valid = reasons.length === 0;
    const item = {
      index,
      label,
      left,
      right,
      floorZero: row.floorZero === true,
      valid,
      reasons
    };
    items.push(item);
    if (!valid) {
      issues.push({
        index,
        label,
        left,
        right,
        code: 'HUD_DIFFERENCE_INVALID',
        reasons,
        text: `差额项「${label || `#${index + 1}`}」声明有误：${reasons.join('；')}。`
      });
    }
  }

  return { declared: true, items, issues };
}

// Match compileDisplayTemplate text-node-only binding semantics (play-display-regex.mjs:428).
// Tags/attributes (e.g. <div title="supplier_debt"> or <div title="{{supplier_debt}}">) are NOT bindings.
function extractHudTemplateBoundRoots(html) {
  const roots = new Set();
  if (typeof html !== 'string' || !html.trim()) return roots;
  const pieces = html.split(/(<[^>]*>)/g);
  const bindingRe = /\{\{\s*(?:stat_data\.)?([\w.\u4e00-\u9fff-]+)\s*\}\}/g;
  for (const piece of pieces) {
    if (!piece || piece.startsWith('<')) continue;
    bindingRe.lastIndex = 0;
    let match;
    while ((match = bindingRe.exec(piece)) !== null) {
      const path = match[1];
      if (!path || path === 'user' || path === 'char') continue;
      const root = path.split('.')[0];
      if (root) roots.add(root);
    }
  }
  return roots;
}

function collectEnabledWorldbookTexts(rawCard, worldbookOverride = null) {
  const rawList = Array.isArray(worldbookOverride)
    ? worldbookOverride
    : (rawCard?.worldbook ?? rawCard?.stCompatibility?.worldbook?.entries ?? rawCard?.data?.character_book?.entries ?? []);
  const list = Array.isArray(rawList)
    ? rawList
    : (rawList && typeof rawList === 'object' ? Object.values(rawList) : []);
  const out = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.enabled === false || entry.disabled === true) continue;
    const title = String(entry.title ?? entry.comment ?? entry.name ?? '');
    const content = String(entry.content ?? entry.text ?? '');
    const text = `${title}\n${content}`.trim();
    if (text) out.push(text);
  }
  return out;
}

function collectCoreRuleText(rawCard) {
  const parts = [];
  const push = (v) => {
    if (typeof v === 'string' && v.trim()) parts.push(v);
    else if (Array.isArray(v)) v.forEach((item) => {
      if (typeof item === 'string' && item.trim()) parts.push(item);
      else if (item && typeof item === 'object') {
        if (typeof item.text === 'string' && item.text.trim()) parts.push(item.text);
        if (typeof item.rule === 'string' && item.rule.trim()) parts.push(item.rule);
        if (typeof item.description === 'string' && item.description.trim()) parts.push(item.description);
      }
    });
  };
  push(rawCard?.rules);
  push(rawCard?.premise);
  push(rawCard?.scenario);
  push(rawCard?.data?.scenario);
  push(rawCard?.data?.system_prompt);
  push(rawCard?.data?.post_history_instructions);
  push(rawCard?.characters?.[0]?.profile);
  return parts.join('\n');
}

export function auditAtStateSchemaLinkage(rawCard, { worldbook = null } = {}) {
  const entries = readSchemaEntries(rawCard);
  const hud = rawCard?.ui?.hud ?? rawCard?.pack?.ui?.hud ?? null;
  const diffAudit = auditHudDifferences(hud, entries);
  if (!entries.length) {
    const warnings = [];
    if (diffAudit.issues.length > 0) {
      warnings.push({
        code: 'HUD_DIFFERENCE_INVALID',
        level: 'warn',
        issues: diffAudit.issues,
        text: diffAudit.issues.map((i) => i.text).join(' ')
      });
    }
    return {
      hasSchema: false,
      hudMode: 'none',
      items: [],
      panelGapKeys: [],
      literalOnlyKeys: [],
      worldbookGapKeys: [],
      differences: diffAudit.items,
      differenceIssues: diffAudit.issues,
      warnings
    };
  }

  // Strictly inspect ui.hud only — never infer HUD display from openings, regexes, or unrelated templates.
  const hasDeclaredFields = Array.isArray(hud?.fields);
  const hudFields = hasDeclaredFields ? hud.fields.map(String) : null;
  const hudHtml = typeof hud?.html === 'string' ? hud.html.trim() : '';
  const boundRoots = extractHudTemplateBoundRoots(hudHtml);

  let hudMode = 'auto-all';
  if (!hasDeclaredFields && hudHtml) hudMode = 'default-table+html';
  else if (hasDeclaredFields && hudHtml) hudMode = 'declared-fields+html';
  else if (hasDeclaredFields && !hudHtml) hudMode = 'declared-fields';

  const wbTexts = collectEnabledWorldbookTexts(rawCard, worldbook);
  const coreRuleText = collectCoreRuleText(rawCard);

  const items = [];
  const panelGapKeys = [];
  const literalOnlyKeys = [];
  const worldbookGapKeys = [];

  for (const { key, label } of entries) {
    const hudFieldMode = !hasDeclaredFields
      ? 'default-all'
      : (hudFields.includes(key) ? 'declared' : 'excluded');
    const hudTemplateBound = boundRoots.has(key);
    const hudLiteralMention = !hudTemplateBound && Boolean(hudHtml) && hasIdentifier(hudHtml, key);

    let panelBindingKind = 'missing';
    if (hudFieldMode === 'declared' && hudTemplateBound) panelBindingKind = 'field+template';
    else if (hudTemplateBound) panelBindingKind = 'template';
    else if (hudFieldMode === 'declared') panelBindingKind = 'declared-field';
    else if (hudFieldMode === 'default-all') panelBindingKind = 'default-table';
    else if (hudLiteralMention) panelBindingKind = 'literal-only';

    const panelStatus = panelBindingKind === 'default-table'
      ? 'auto'
      : (['field+template', 'template', 'declared-field'].includes(panelBindingKind) ? 'shown' : 'missing');

    if (panelStatus === 'missing') {
      panelGapKeys.push(key);
      if (hudLiteralMention) literalOnlyKeys.push(key);
    }

    let worldbookKeyHits = 0;
    let worldbookHits = 0;
    for (const text of wbTexts) {
      const hitKey = hasIdentifier(text, key);
      const hitLabel = hasLabelMention(text, label);
      if (hitKey) worldbookKeyHits += 1;
      if (hitKey || hitLabel) worldbookHits += 1;
    }
    const ruleMentioned = hasIdentifier(coreRuleText, key) || hasLabelMention(coreRuleText, label);
    const worldbookStatus = (worldbookHits === 0 && !ruleMentioned) ? 'missing' : 'linked';
    if (worldbookStatus === 'missing') worldbookGapKeys.push(key);

    items.push({
      key,
      label,
      hudFieldMode,
      hudTemplateBound,
      hudLiteralMention,
      panelBindingKind,
      panelStatus,
      worldbookKeyHits,
      worldbookHits,
      ruleMentioned,
      worldbookStatus
    });
  }

  const warnings = [];
  if (panelGapKeys.length > 0) {
    const literalSet = new Set(literalOnlyKeys);
    const pureMissing = panelGapKeys.filter((k) => !literalSet.has(k));
    const parts = [];
    if (literalOnlyKeys.length > 0) {
      parts.push(`状态变量「${literalOnlyKeys.join('、')}」仅在 HUD 自定义 HTML 中字面提及但未用 {{变量名}} 绑定取值（且不在 ui.hud.fields 中），HUD 投影不会输出其数值。`);
    }
    if (pureMissing.length > 0) {
      parts.push(`状态变量「${pureMissing.join('、')}」未出现在 ui.hud.fields 声明字段中，也未在 ui.hud.html 文本节点以 {{变量名}} 绑定取值，HUD 投影不会输出其数值。`);
    }
    warnings.push({
      code: 'STATE_PANEL_GAP',
      level: 'warn',
      keys: panelGapKeys,
      literalOnlyKeys,
      text: parts.join(' ')
    });
  }
  if (worldbookGapKeys.length > 0) {
    warnings.push({
      code: 'STATE_WORLDBOOK_GAP',
      level: 'warn',
      keys: worldbookGapKeys,
      text: `状态变量「${worldbookGapKeys.join('、')}」在启用世界书与核心规则中未检出引用（静态检索结果，不代表运行时是否触发）。`
    });
  }
  if (diffAudit.issues.length > 0) {
    warnings.push({
      code: 'HUD_DIFFERENCE_INVALID',
      level: 'warn',
      issues: diffAudit.issues,
      text: diffAudit.issues.map((i) => i.text).join(' ')
    });
  }

  return {
    hasSchema: true,
    hudMode,
    items,
    panelGapKeys,
    literalOnlyKeys,
    worldbookGapKeys,
    differences: diffAudit.items,
    differenceIssues: diffAudit.issues,
    warnings
  };
}

export function buildAtUiScopeGuidance() {
  return {
    scope: { mode: 'section', section: 'ui' },
    sourceSection: 'scripts',
    label: '切换到「扩展脚本」UI 区',
    note: '如需让助手修改状态面板（ui.hud.fields / ui.hud.html），请在「扩展脚本」分区选择「只改本区」（对应界面范围 UI，含面板与显示规则；不包含状态变量或世界书写入权限），无需切换到整卡。'
  };
}

export function buildTrialStateLinkageNotes(trial, draftCard = null) {
  const rawCard = draftCard ?? trial?.draftCard ?? null;
  if (!rawCard) return [];
  const audit = auditAtStateSchemaLinkage(rawCard);
  if (!audit.hasSchema) return [];

  const changedKeys = [...new Set(
    (trial?.health || []).flatMap((row) => (Array.isArray(row?.stateChanges) ? row.stateChanges : []))
  )];
  const gapSet = new Set(audit.panelGapKeys);
  const settledButHidden = changedKeys.filter((k) => {
    const str = String(k || '');
    const root = str.split('.')[0];
    return gapSet.has(str) || gapSet.has(root);
  });

  const notes = [];
  if (settledButHidden.length > 0) {
    notes.push(`HUD 未绑定已结算变量：试玩结算已更新「${settledButHidden.join('、')}」，但静态声明中未在 ui.hud.fields 或 ui.hud.html 模板占位中绑定取值，请核对是否需要补充 HUD 字段或 {{变量名}} 模板。`);
  } else if (audit.panelGapKeys.length > 0) {
    notes.push(`HUD 未声明展示：当前草稿的「${audit.panelGapKeys.join('、')}」未在 ui.hud.fields 或 ui.hud.html 模板占位中绑定取值（静态检查，不含实页目视结论）。`);
  }
  if (audit.panelGapKeys.length > 0) {
    notes.push(buildAtUiScopeGuidance().note);
  }
  if (audit.worldbookGapKeys.length > 0) {
    notes.push(`世界书/规则未检出引用：「${audit.worldbookGapKeys.join('、')}」在启用世界书与核心规则中未检出引用，请核对是否需要补充说明。`);
  }
  if (audit.differenceIssues?.length > 0) {
    notes.push(`状态栏差额声明有误：${audit.differenceIssues.map((i) => i.text).join(' ')}`);
  }
  return notes;
}
