// The bundled EJS lexer treats paired %% delimiters as literal characters.
// Keep complete authored expressions together: separate renders would break
// control flow and repeat writes, callbacks or draws in a shared template.
const delimiter = /<%%|%%>|<%[=_#-]?|[-_]?%>/g;

export function authoredTemplateRanges(text, values = [], transfer) {
  const ranges = [];
  let index = 0, depth = 0, opening, boundary;
  function consumeValue() {
    const { start, end, from } = values[index++];
    // A wrapper expression containing a capture is itself data, even when
    // that capture used to include a complete, independently authored tag.
    if (!depth && from !== undefined) transfer(ranges, from, from + end - start, start - from);
  }
  for (const match of text.matchAll(delimiter)) {
    const token = match[0], start = match.index, end = start + token.length;
    while (values[index]?.end <= start) consumeValue();
    const next = values[index];
    // Ignore complete delimiters inside a read. A split close can end a
    // rejected expression, but it cannot authorize it or eat the next one.
    if (next && next.start <= start && next.end >= end) continue;
    const touched = next?.start < end;
    if (token === '<%%' || token === '%%>') {
      if (!depth && !touched) ranges.push({ start, end });
    } else if (token.startsWith('<%')) {
      if (touched) continue;
      if (depth++ === 0) {
        opening = start;
        boundary = next?.start ?? text.length;
      }
    } else if (depth && --depth === 0 && end <= boundary) {
      ranges.push({ start: opening, end });
    }
  }
  while (index < values.length) consumeValue();
  return ranges;
}

// A regex projection starts with reader text and no template privileges. Only
// complete tags survive each edit, including exact copies in later captures.
export function externalRuleTemplates() {
  let ranges = [], readVariable = false;
  function transfer(target, from, end, shift) {
    // Captures may be repeated, out of order, or outside the match itself.
    let lo = 0, hi = ranges.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (ranges[mid].start < from) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < ranges.length && ranges[i].end <= end; i++) {
      const range = ranges[i];
      target.push({ start: range.start + shift, end: range.end + shift });
    }
  }
  return {
    get hasRanges() { return ranges.length > 0; },
    get readVariable() { return readVariable; },
    replace(matches, substitutions) {
      if (!matches.length || !ranges.length && !substitutions?.size) return;
      const next = [];
      let cursor = 0, shift = 0;
      for (const hit of matches) {
        transfer(next, cursor, hit.start, shift);
        const origin = substitutions?.get(hit);
        if (origin?.variable) readVariable = true;
        if (origin?.fields && hit.replacement.includes('<%')) {
          const at = hit.start + shift;
          for (const { start, end } of authoredTemplateRanges(hit.replacement, origin.fields, transfer))
            next.push({ start: at + start, end: at + end });
        }
        cursor = hit.end;
        shift += hit.replacementLength - hit.inputLength;
      }
      transfer(next, cursor, Infinity, shift);
      ranges = next;
    },
    template(text, offset = 0) {
      const local = [];
      transfer(local, offset, offset + text.length, -offset);
      return authoredTemplate(text, local);
    },
  };
}

// No authored opener: return the text directly to its reader, without going
// through a renderer at all. Otherwise quote both ends in literal runs.
export function authoredTemplate(text, ranges) {
  if (!ranges.some(({ start }) => text.startsWith('<%', start))) return;
  const literal = fragment => fragment.replace(/<%|%>/g, token => token === '<%' ? '<%%' : '%%>');
  let from = 0, template = '';
  for (const { start, end } of ranges) {
    template += literal(text.slice(from, start)) + text.slice(start, end);
    from = end;
  }
  return template + literal(text.slice(from));
}

// Each pass uses String.replace's input offsets. Transfer previous value
// ranges once, in order, including values consumed by later legacy macros.
export function externalPromptReads(messageIds) {
  let values = [], imported = false;
  return {
    history(id) { imported = messageIds.has(id); },
    get used() { return values.length > 0; },
    template(text) {
      if (!values.length || !text.includes('<%')) return text;
      return authoredTemplate(text, authoredTemplateRanges(text, values));
    },
    replace(source, pattern, resolve, variable) {
      let shift = 0, index = 0;
      const next = [];
      function before(position) {
        while (index < values.length && values[index].end <= position) {
          const { start, end } = values[index++];
          next.push({ start: start + shift, end: end + shift });
        }
      }
      const result = source.replace(pattern, (...args) => {
        const start = args.at(-2), end = start + args[0].length;
        before(start);
        const text = resolve(...args);
        // Keep the parts on either side of a match inside a longer read.
        if (values[index]?.start < end) {
          if (values[index].start < start) next.push({ start: values[index].start + shift, end: start + shift });
          while (values[index]?.start < end && values[index].end <= end) index++;
          if (values[index]?.start < end) values[index].start = end;
          imported = true;
        }
        if (imported || variable) next.push({ start: start + shift, end: start + shift + text.length });
        imported = false;
        shift += text.length - args[0].length;
        return text;
      });
      before(source.length);
      values = next;
      return result;
    },
  };
}
