// The trusted product binds this to one manual author request. Look at the
// final receipts, after compaction and paging, not the model's invocation IDs.
function evidence(name, args, content, value, edition) {
  if (!value || value.error || value.pruned) return value?.error?.code ?? content;
  if (value.spilled || name === 'read_card_field' || name === 'read_card' || name === 'read_card_structure') {
    const receipt = value.spilled ? JSON.stringify([args, value.bytes, value.summary]) : content;
    return edition ? edition + ':' + receipt : receipt;
  }
  if (name === 'read_spill') return JSON.stringify([edition, value.offset, value.nextOffset, value.text]);
  if (name === 'validate_card_tech') return JSON.stringify([args, value.revision, value.passed, value.issues]);
  if (name === 'tool_search' && value.items) return JSON.stringify([value.items.map(row => row.name), value.next]);
  if (name === 'read_reference_card' || name === 'search_reference_worldbook')
    return JSON.stringify([value.referenceId, value.revision, value.offset, value.blocks]);
  return content;
}

function rememberStRows(history, value, edition) {
  // Both readers address the original book, not the filtered page. A full
  // row includes its directory evidence, but a catalogue does not prove text.
  const key = JSON.stringify([value.revision, value.path]);
  let advanced = !history.has(key);
  if (advanced) history.set(key, new Map());
  const rows = history.get(key);
  const record = (number, entry) => {
    if (!rows.has(number)) {
      rows.set(number, new Map());
      advanced = true;
    }
    // Original cards without a draft can stay at revision zero. Compare
    // the delivered text itself, without serializing another copy of the page.
    if (typeof entry.content !== 'string') return;
    const versions = rows.get(number);
    if (!versions.has(edition)) versions.set(edition, new Set());
    const texts = versions.get(edition);
    if (!texts.has(entry.content)) {
      texts.add(entry.content);
      advanced = true;
    }
  };
  if (value.entry) record(value.entryNumber, value.entry);
  else for (const row of value.entries) record(row.entryNumber, row);
  return advanced;
}

// The final packet contains a locator, not the text of the rows behind it.
// Unknown-window readers may already have spilled before the bridge saw them.
function rememberStLocator(history, book, pointer, edition) {
  if (typeof pointer.spillId !== 'string' || !pointer.spillId) return false;
  const before = history.size;
  const rows = book?.entry ? [book] : book?.entries;
  if (book?.revision != null && Array.isArray(book.path) && Array.isArray(rows) && rows.length &&
      rows.every(row => Number.isSafeInteger(row.entryNumber) && row.entryNumber > 0)) {
    for (const row of rows) {
      history.add(JSON.stringify([book.revision, book.path, row.entryNumber]));
      if (edition) history.add(JSON.stringify([book.revision, book.path, row.entryNumber, edition]));
    }
  } else {
    history.add('unlocated');
    if (edition) history.add(edition);
  }
  return history.size > before;
}

function rememberEvidence(history, name, args, content, value, { edition, positions }) {
  const before = history.size;
  if (positions && value && !value.error && !value.pruned) {
    // Re-paging the same rows changes the envelope, not what was read.
    // A locator proves only the addresses, never any of their contents.
    if (value.spilled) {
      for (const path of positions) history.add(JSON.stringify([edition, path]));
    } else {
      const delivered = new Set(positions);
      function visit(block) {
        if (delivered.has(block.path)) {
          history.add(JSON.stringify([edition, block.path]));
          history.add(JSON.stringify([edition, block.path, block.value]));
        } else block.children.forEach(visit);
      }
      value.blocks.forEach(visit);
    }
    return history.size > before;
  }
  if ((name !== 'read_at_worldbook' && name !== 'read_at_state') || !value || value.error || value.pruned) {
    history.add(evidence(name, args, content, value, edition));
    return history.size > before;
  }
  // The same revision can be delivered in many overlapping ID lists. Keep
  // only addresses of facts actually present, never a copy of each batch.
  const add = (...fact) => history.add(JSON.stringify([value.revision, value.sourceRevision, ...fact]));
  add('basis');
  if (name === 'read_at_state') {
    if (typeof value.sourceChanged === 'boolean') add('sourceChanged', value.sourceChanged);
    // A bare pointer has no revision or keys. Count it once, without
    // inferring declarations from the request, key count or spill size.
    for (const key of value.keys ?? []) add('key', key);
    for (const field of ['stateSchema', 'displayByKey']) {
      for (const key of Object.keys(value[field] ?? {})) add(field, key);
    }
    for (const ref of value.ruleRefs ?? []) {
      for (const key of ref.keys) add('rule', ref.entryId, key);
    }
    if (value.opening) {
      for (const key of Object.keys(value.opening.byKey)) add('opening', value.opening.index, key);
    }
    for (const field of ['stateScope', 'authorProtocol', 'declaredFormulas', 'declaredOwners', 'supportsStatusBar',
      'openingOverrides', 'templateIssues', 'hud', 'batchBasis']) {
      if (Object.hasOwn(value, field)) add(field);
    }
    return history.size > before;
  }
  if (value.matched === 0) add('empty');
  for (const row of value.entries ?? []) {
    add('entry', row.id);
    if (value.matched !== undefined) {
      for (const field of row.matchedFields) add('match', row.id, field);
    } else if (typeof row.text === 'string') add('text', row.id);
  }
  for (const row of value.referencedBy ?? []) {
    for (const target of row.targets) add('reference', row.id, target);
  }
  // A narrow window may carry only the verdict, without the original entry
  // or detailed block report. A new spill handle proves neither was read.
  if (value.updateCheck) {
    const { entryId, openingIndex, start, end, status, code, blocks } = value.updateCheck;
    add('check', entryId, openingIndex, start, end, status, code);
    if (blocks) add('blocks', entryId, openingIndex, start, end);
  }
  return history.size > before;
}

// As in createReadingCircuit, only join touching intervals. Spill offsets
// count UTF-8 bytes in the final page, not code points or requested limits.
function rememberSpillRange(ranges, { spillId, offset, text }) {
  if (!text) return false;
  let left = offset, right = offset + Buffer.byteLength(text);
  const rest = [];
  for (const [a, b] of ranges.get(spillId) ?? []) {
    if (a <= left && right <= b) return false;
    if (b < left || right < a) rest.push([a, b]);
    else { left = Math.min(left, a); right = Math.max(right, b); }
  }
  rest.push([left, right]);
  ranges.set(spillId, rest);
  return true;
}

export function createWorkshopTurnProgress() {
  const pending = new Map(), observed = new Map(), warned = new Set();
  const stRows = new Map(), stLocators = new Set(), spillRanges = new Map();
  // One small local key per verified source pair, not a copy of the source
  // stamps for every row or byte range. Revisiting a pair reuses its key.
  const editions = new Map();
  const warning = '刚才的工具没有获得新材料。请利用已有回执、改查其他内容或结束本轮向作者说明。不要原样重复。';
  return {
    record(id, tool, args, book, bookEdition) {
      let edition;
      const name = tool === 'tool_invoke' ? args?.name : tool;
      const positions = name === 'read_card_blocks' && bookEdition?.positions;
      if (bookEdition) {
        // Compare blocks one by one; a spill page, by contrast, belongs
        // to the particular set of original addresses behind its locator.
        const key = JSON.stringify(positions ? bookEdition.source : bookEdition);
        if (!editions.has(key)) editions.set(key, editions.size + 1);
        edition = editions.get(key);
      }
      pending.set(id, { tool, args, book, edition, positions });
    },
    check(messages, { deferWarning = false } = {}) {
      if (!pending.size) return;
      let advanced = false, repeated;
      const stale = [];
      // Only spill pages can extend one index without making progress in the
      // other. Stage those changes until we know this is the outgoing batch.
      const pages = new Set(), ranges = new Map();
      for (const row of messages) {
        if (row.role !== 'tool') continue;
        const action = pending.get(row.tool_call_id);
        if (!action) continue;
        const { tool, args, edition } = action;
        const via = tool === 'tool_invoke' && typeof args?.name === 'string';
        const name = via ? args.name : tool;
        const value = row.content && JSON.parse(row.content);
        const bookRead = (name === 'read_worldbook_entries' && Array.isArray(value?.entries) ||
          name === 'read_worldbook_entry' && value?.entry) && !value.spilled && !value.pruned && !value.error;
        const locator = (name === 'read_worldbook_entries' || name === 'read_worldbook_entry') &&
          value?.spilled && !value.pruned && !value.error;
        if (!bookRead && !locator && !observed.has(name)) observed.set(name, new Set());
        const history = bookRead ? stRows : locator ? stLocators : observed.get(name);
        let fresh;
        if (name === 'read_spill' && value && !value.error && !value.spilled && !value.pruned) {
          const key = evidence(name, args, row.content, value, edition);
          const unseen = !history.has(key) && !pages.has(key);
          pages.add(key);
          if (!ranges.has(value.spillId)) ranges.set(value.spillId, spillRanges.get(value.spillId));
          fresh = rememberSpillRange(ranges, value) && unseen;
        } else {
          fresh = bookRead ? rememberStRows(history, value, edition)
            : locator ? rememberStLocator(history, action.book, value, edition)
            : rememberEvidence(history, name, via ? args.args : args, row.content, value, action);
        }
        if (fresh) {
          advanced = true;
        } else {
          if (warned.has(history)) repeated = tool;
          stale.push(history);
        }
      }
      if (!advanced && !repeated && deferWarning) return warning;
      pending.clear();
      for (const key of pages) observed.get('read_spill').add(key);
      for (const [id, spans] of ranges) spillRanges.set(id, spans);
      if (advanced) { warned.clear(); return; }
      if (repeated) throw Object.assign(new Error('提醒后仍在重复同样的操作，没有获得新材料。已停止本轮，请核对已保存的内容和待审修改。'),
        { code: 'AGENT_TOOL_BLOCKED', blocker: { tool: repeated, errorCode: 'WORKSHOP_NO_PROGRESS', nextStep: 'review' } });
      for (const history of stale) warned.add(history);
      return warning;
    },
  };
}

// One author request. The bridge identifies the actual reader (including
// discovery); only the final, possibly paged, message proves what was sent.
export function createWorkshopReadProgress() {
  const positions = new Set(), cursors = new Map(), readers = new Map();

  function advances(name, content) {
    const result = JSON.parse(content);
    if (result.spilled || result.pruned) return false;
    if (name === 'read_spill') {
      const { spillId, offset, bytes, nextOffset } = result;
      if (!bytes) return false;
      // Charge the first page of every new object. A fresh spill ID alone
      // must not allow restarting the same material indefinitely.
      if (!cursors.has(spillId)) {
        cursors.set(spillId, nextOffset);
        return false;
      }
      if (offset !== cursors.get(spillId)) return false;
      cursors.set(spillId, nextOffset);
      return true;
    }
    const rows = name === 'read_worldbook_entry'
      ? [{ entryNumber: result.entryNumber, content: result.entry.content }] : result.entries;
    let advanced = false;
    for (const row of rows) {
      if (typeof row.content !== 'string' || !row.content.length) continue;
      const key = JSON.stringify([result.path, row.entryNumber]);
      if (positions.has(key)) continue;
      positions.add(key);
      advanced = true;
    }
    return advanced;
  }

  return {
    record(id, name) {
      if (name === 'read_worldbook_entry' || name === 'read_worldbook_entries' || name === 'read_spill') readers.set(id, name);
    },
    delivered(messages, batchSize) {
      if (!readers.size) return false;
      let progressed = 0;
      for (const row of messages) {
        if (row.role !== 'tool' || !readers.has(row.tool_call_id)) continue;
        if (advances(readers.get(row.tool_call_id), row.content)) progressed++;
        readers.delete(row.tool_call_id);
      }
      readers.clear();
      return progressed === batchSize;
    },
  };
}
