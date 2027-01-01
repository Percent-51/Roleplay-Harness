// Also serialized into isolated applications. The address identifies a wire
// format only. Neither it nor the public marker is a provider or a grant.
export function authorAppImageProtocol() {
  const endpoint = 'https://std.loliyc.com/generate';
  const marker = '<host-image>';
  const gallery = '<local-gallery>';
  const directions = new Map([
    ['竖图', 'portrait'], ['竖图(-1)', 'portrait'], ['-1', 'portrait'],
    ['横图(-2)', 'landscape'], ['-2', 'landscape'], ['正方(-3)', 'square'], ['-3', 'square'],
  ]);
  const common = ['tag', 'token', 'size', 'seed', 'artist', 'negative', 'model', 'steps', 'sampler', 'scale'];
  const picture = new Set([...common, 'prompt', 'key', 'apikey']);
  const file = new Set([...common, 'cfg', 'noise_schedule', 'nocache', 'retry']);

  function settings(options) {
    if (options?.readOnly === true) return { imageGenKey: gallery, imageReadOnly: true };
    return { imageGenKey: marker };
  }

  function invalid() {
    throw new TypeError('不支持的应用图片请求');
  }

  function number(value, integer = false) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || String(n) !== value || (integer && !Number.isSafeInteger(n))) invalid();
    return n;
  }

  function parse(urlString) {
    if (typeof urlString !== 'string') invalid();
    if (!urlString.startsWith(endpoint + '?')) {
      let url;
      try { url = new URL(urlString); } catch { return; }
      if (url.hostname === 'std.loliyc.com' && /^\/generate\/?$/.test(url.pathname)) invalid();
      return;
    }
    // URLSearchParams would silently repair malformed UTF-8. Read the raw
    // fields once, accepting both encodeURIComponent and form-encoded spaces.
    if (!urlString.isWellFormed() || /[#\x00-\x20]/.test(urlString)) invalid();
    const fields = Object.create(null);
    for (const part of urlString.slice(endpoint.length + 1).split('&')) {
      const at = part.indexOf('=');
      const key = part.slice(0, at);
      if (at < 1 || Object.hasOwn(fields, key)) invalid();
      try { fields[key] = decodeURIComponent(part.slice(at + 1).replace(/\+/g, ' ')); }
      catch { invalid(); }
    }
    const readOnly = fields.token === gallery;
    if ((!readOnly && fields.token !== marker) || !fields.tag?.trim() || !fields.size) invalid();
    const direct = fields.prompt !== undefined;
    const allowed = direct ? picture : file;
    if (Object.keys(fields).some(key => !allowed.has(key))) invalid();
    const intent = { prompt: fields.tag, size: fields.size };
    if (direct) {
      if (fields.prompt !== fields.tag || fields.key !== fields.token || fields.apikey !== fields.token || fields.seed === undefined) invalid();
      if (!/^[1-9]\d*x[1-9]\d*$/.test(fields.size) || fields.size.split('x').some(v => number(v, true) % 64)) invalid();
    } else {
      if (!directions.has(fields.size) || !fields.model?.trim() || !fields.sampler?.trim() || !fields.noise_schedule?.trim() ||
          ['artist', 'negative', 'steps', 'scale'].some(key => fields[key] === undefined) || !['0', '1'].includes(fields.nocache)) invalid();
      intent.size = directions.get(fields.size);
      intent.cfg = number(fields.cfg);
      intent.noiseSchedule = fields.noise_schedule;
      intent.noCache = fields.nocache === '1';
      if (fields.retry !== undefined) {
        intent.retry = number(fields.retry, true);
        if (!intent.noCache || !intent.retry) invalid();
      }
    }
    if (fields.seed !== undefined) {
      intent.seed = number(fields.seed, true);
      if (intent.seed > 0xffffffff) invalid();
    }
    if (fields.artist !== undefined) intent.artist = fields.artist;
    if (fields.negative !== undefined) intent.negativePrompt = fields.negative;
    for (const key of ['model', 'sampler']) if (fields[key] !== undefined) {
      if (!fields[key].trim()) invalid();
      intent[key] = fields[key];
    }
    if (fields.steps !== undefined) intent.steps = number(fields.steps, true);
    if (fields.scale !== undefined) intent.scale = number(fields.scale);
    if (intent.steps === 0 || intent.scale === 0) invalid();
    if (readOnly) intent.readOnly = true;
    return intent;
  }

  return { settings, parse };
}
