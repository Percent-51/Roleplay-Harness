/** Prepare the reviewed native WB caller on its inert document payload. */
export function prepareHelperWorldbookDocument(content, Parser) {
  const methods = ['getCharWorldbookNames', 'getWorldbook', 'updateWorldbookWith'];
  if (!methods.some(name => content.includes('window.top?.TavernHelper?.' + name + '?.'))) return content;
  const tree = new Parser().parseFromString(content, 'text/html');
  const scripts = [...tree.querySelectorAll('script:not([src])')].filter(script => script.textContent.includes('const WB = {')
    && script.textContent.includes('世界书通信层') && script.textContent.includes('var DIFF_TABLE = ['));
  const fail = message => Object.assign(new Error(message), { code: 'ST_HELPER_MESSAGE_CONTENT_DRIFT' });
  if (scripts.length !== 1) throw fail('Reviewed original WB opening script is missing or ambiguous');
  const original = scripts[0].textContent;
  let prepared = original;
  for (const name of methods) {
    const site = 'window.top?.TavernHelper?.' + name + '?.';
    if (original.split(site).length !== 2 || content.split(site).length !== 2) throw fail('Reviewed original WB method site changed: ' + name);
    prepared = prepared.replace(site, 'window.TavernHelper?.' + name + '?.');
  }
  if (content.split(original).length !== 2) throw fail('WB original script text is not a unique payload range');
  return content.replace(original, prepared);
}
