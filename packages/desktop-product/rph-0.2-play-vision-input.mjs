/**
 * 游玩页图片输入后端（本次新增模块的行为契约）。
 *
 * createPlayVisionInput({ attachmentsRoot, maxAttachmentBytes = 10 * 1024 * 1024, maxAttachments = 4, fsOps? })
 * - 纯 base64 或无图调用不需要 attachmentsRoot。只有附件使用 localReference 时才要求 attachmentsRoot 为绝对目录。
 * - localReference 只能是该根目录内的相对普通文件，拒绝绝对路径、drive-relative、`..` 穿越、空段、`.`、ADS 冒号、
 *   控制字符、Windows 保留设备名和符号链接；根自身及全部祖先也逐个 lstat，禁止从链接目录进入。
 * - 本地文件用 open 后对 handle stat，确认是普通文件再读取；并比较打开前 lstat 与 handle stat 的 dev/ino/size/mtime，
 *   文件在打开前被替换时拒绝。lstat 只负责路径检查，最终文件身份由已打开 handle 决定。
 * - fsOps 可注入 lstat/open（Mock 边界）；默认使用 node:fs/promises。open 结果须提供 stat/readFile/close。
 * - normalizeAttachments({ attachments, modelInfo }) 返回 [{ mimeType, base64, byteLength, url }]，其中 url 是 data URL。
 *   附件只接受 { mimeType, base64 } 或 { mimeType, localReference } 二选一；base64 是不带 data: 前缀的原始内容。
 *   MIME 仅 image/png、image/jpeg、image/webp、image/gif；会校验实际文件签名，单图不超过 maxAttachmentBytes，数量不超过 maxAttachments。
 *   base64 在解码前按编码长度估算解码字节数，超过上限直接拒绝，避免先复制超大 Buffer。
 * - buildUserMessage({ text, attachments, modelInfo, api = 'openai-completions' }) 返回标准 OpenAI 多模态 user 消息：
 *   { role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url } }, ...] }。
 *   没有图片时保持 { role: 'user', content: text }，不改变纯文本调用方的消息形状。api 仅校验为三种受支持协议之一；
 *   需要协议特定载荷时由调用方继续调用 imageBlocksForApi。
 * - imageBlocksForApi(content, api) 只接受规范块：{ type: 'text', text } 或 { type: 'image_url', image_url: { url } }。
 *   图片 url 必须是受支持的 data URL，校验 MIME、base64 与实际文件签名；远程 URL、任意 scheme、额外字段一律拒绝，
 *   避免把隐式网络拉取交给供应商。normalize 生成的 url 复用同一校验。
 *   openai-completions：保持 canonical 块；openai-responses：input_text/input_image；anthropic：text/image source(base64)。
 * - assertVisionSupport(modelInfo, hasImages)：有图片时，vision === false 或明确 inputModalities 不含 image 会抛出
 *   PLAY_VISION_UNSUPPORTED；元数据未知时不臆测为不支持，也不为未知模型声明 inputModalities，交给供应商返回真实错误。
 *
 * 错误均带稳定 code：PLAY_VISION_INPUT、PLAY_VISION_MIME、PLAY_VISION_TOO_LARGE、PLAY_VISION_COUNT、
 * PLAY_VISION_PATH、PLAY_VISION_UNSUPPORTED、PLAY_VISION_API。
 */
import * as fs from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { hostError } from './batch1-02-host-support.mjs';

const MIME = Object.freeze({
  'image/png': bytes => bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': bytes => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/gif': bytes => bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii')),
  'image/webp': bytes => bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
    && bytes.subarray(8, 12).toString('ascii') === 'WEBP',
});
const APIS = Object.freeze(['openai-completions', 'openai-responses', 'anthropic']);
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

const fail = (code, message) => { throw hostError(code, message); };
const positive = (value, name) => {
  if (!Number.isSafeInteger(value) || value < 1) fail('PLAY_VISION_INPUT', `${name}须为正整数`);
  return value;
};
const apiName = value => {
  if (!APIS.includes(value)) fail('PLAY_VISION_API', `不支持的模型协议：${String(value)}；仅支持 ${APIS.join('、')}`);
  return value;
};
const mediaType = value => {
  const mimeType = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!Object.hasOwn(MIME, mimeType)) fail('PLAY_VISION_MIME', '图片仅支持 PNG、JPEG、WebP、GIF');
  return mimeType;
};
const isBase64Char = code => code >= 0x41 && code <= 0x5a || code >= 0x61 && code <= 0x7a
  || code >= 0x30 && code <= 0x39 || code === 0x2b || code === 0x2f;
// 线性扫描避免多兆字节输入触发重复分组正则的栈溢出。
const decodedLength = (value, limit = Infinity) => {
  if (typeof value !== 'string' || !value || value.length % 4 !== 0)
    fail('PLAY_VISION_INPUT', '图片 base64 必须是完整、无空白的原始 base64 内容，不要带 data: 前缀');
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const length = value.length / 4 * 3 - padding;
  if (length > limit) fail('PLAY_VISION_TOO_LARGE', `单张图片不能超过 ${limit} 字节`);
  const end = value.length - padding;
  for (let index = 0; index < end; index++) if (!isBase64Char(value.charCodeAt(index)))
    fail('PLAY_VISION_INPUT', '图片 base64 必须是完整、无空白的原始 base64 内容，不要带 data: 前缀');
  for (let index = end; index < value.length; index++) if (value.charCodeAt(index) !== 0x3d)
    fail('PLAY_VISION_INPUT', '图片 base64 必须是完整、无空白的原始 base64 内容，不要带 data: 前缀');
  return length;
};
const decodeBase64 = (value, limit) => {
  decodedLength(value, limit);
  return Buffer.from(value, 'base64');
};
const checkSignature = (mimeType, bytes) => {
  if (!bytes.length || !MIME[mimeType](bytes)) fail('PLAY_VISION_MIME', `图片内容不是有效的 ${mimeType} 文件`);
  return bytes;
};
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.getPrototypeOf(value) === Object.prototype;
const onlyKeys = (value, keys) => plainObject(value) && Object.keys(value).every(key => keys.includes(key));
const fileIdentity = info => ['dev', 'ino', 'size', 'mtimeMs'].every(key => info?.[key] !== undefined)
  ? `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}` : null;

function parseImageDataUrl(value) {
  if (typeof value !== 'string' || !value.startsWith('data:'))
    fail('PLAY_VISION_INPUT', '图片必须是 data URL；不接受远程 URL 或其它 scheme');
  const comma = value.indexOf(',');
  const header = comma > 5 ? value.slice(5, comma) : '';
  const match = /^image\/(png|jpeg|webp|gif);base64$/.exec(header);
  if (!match) fail('PLAY_VISION_MIME', '图片仅支持 PNG、JPEG、WebP、GIF 的 base64 data URL');
  const mimeType = mediaType(`image/${match[1]}`);
  const base64 = value.slice(comma + 1);
  decodedLength(base64);
  const bytes = checkSignature(mimeType, Buffer.from(base64, 'base64'));
  return { mimeType, base64, byteLength: bytes.length };
}

function defaultOps() { return { lstat: fs.lstat, readFile: fs.readFile, open: fs.open }; }

export function assertVisionSupport(modelInfo, hasImages) {
  if (!hasImages) return;
  if (modelInfo?.vision === false) fail('PLAY_VISION_UNSUPPORTED', '当前模型不支持识图，请选择支持图片的模型');
  if (modelInfo?.vision === true) return;
  if (Array.isArray(modelInfo?.inputModalities) && !modelInfo.inputModalities.includes('image'))
    fail('PLAY_VISION_UNSUPPORTED', '当前模型的输入模态不包含图片，不能发送图片');
}

export function imageBlocksForApi(content, api = 'openai-completions') {
  api = apiName(api);
  if (typeof content === 'string') return content;
  if (!Array.isArray(content) || content.length === 0) fail('PLAY_VISION_INPUT', '多模态 content 必须是非空标准块数组');
  return content.map(block => {
    if (block?.type === 'text') {
      if (!onlyKeys(block, ['type', 'text']) || typeof block.text !== 'string')
        fail('PLAY_VISION_INPUT', 'text 块只接受 type 与 text 字符串');
      return { type: api === 'openai-responses' ? 'input_text' : 'text', text: block.text };
    }
    if (block?.type !== 'image_url') fail('PLAY_VISION_INPUT', '多模态 content 只接受 text 或 image_url 块');
    if (!onlyKeys(block, ['type', 'image_url']) || !onlyKeys(block.image_url, ['url']))
      fail('PLAY_VISION_INPUT', 'image_url 块只接受 { type, image_url: { url } }');
    const image = parseImageDataUrl(block.image_url.url);
    if (api === 'openai-completions') return { type: 'image_url', image_url: { url: block.image_url.url } };
    if (api === 'openai-responses') return { type: 'input_image', image_url: block.image_url.url };
    return { type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.base64 } };
  });
}

export function createPlayVisionInput({ attachmentsRoot, maxAttachmentBytes = 10 * 1024 * 1024, maxAttachments = 4, fsOps } = {}) {
  positive(maxAttachmentBytes, '单图大小上限');
  if (!Number.isSafeInteger(maxAttachments) || maxAttachments < 0) fail('PLAY_VISION_INPUT', '图片数量上限须为非负整数');
  const ops = { ...defaultOps(), ...(fsOps ?? {}) };
  if (typeof ops.lstat !== 'function' || typeof ops.open !== 'function') fail('PLAY_VISION_INPUT', 'fsOps 须提供 lstat 与 open');
  let root;
  if (attachmentsRoot !== undefined) {
    if (typeof attachmentsRoot !== 'string' || !attachmentsRoot.trim() || !isAbsolute(attachmentsRoot))
      fail('PLAY_VISION_PATH', '本地图片附件根目录必须是绝对路径');
    root = resolve(attachmentsRoot);
  }

  const checkedAncestors = async target => {
    let cursor = target;
    for (;;) {
      let info;
      try { info = await ops.lstat(cursor); }
      catch (error) { if (error.code === 'ENOENT') fail('PLAY_VISION_PATH', '本地图片路径不存在'); throw error; }
      if (info.isSymbolicLink()) fail('PLAY_VISION_PATH', '本地图片路径不能包含符号链接');
      const parent = resolve(cursor, '..'); if (parent === cursor) break; cursor = parent;
    }
  };

  const localFile = async reference => {
    if (root === undefined) fail('PLAY_VISION_PATH', '使用本地图片引用前须提供图片附件根目录');
    if (typeof reference !== 'string' || !reference || /[\x00-\x1f]/.test(reference) || reference.includes(':')
      || isAbsolute(reference))
      fail('PLAY_VISION_PATH', '本地图片引用必须是受控目录内的相对路径');
    const segments = reference.split(/[\\/]/);
    if (segments.some(segment => !segment || segment === '.' || segment === '..' || segment.includes(':')
      || /[\x00-\x1f]/.test(segment) || /[. ]$/.test(segment) || WINDOWS_DEVICE.test(segment)))
      fail('PLAY_VISION_PATH', '本地图片引用不能包含空段、`.`、`..`、保留名、冒号或控制字符');
    const target = join(root, ...segments);
    const rel = relative(root, target);
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))
      fail('PLAY_VISION_PATH', '本地图片引用越出受控目录');
    await checkedAncestors(root);
    let cursor = root;
    let rootInfo;
    try { rootInfo = await ops.lstat(root); }
    catch (error) { if (error.code === 'ENOENT') fail('PLAY_VISION_PATH', '本地图片路径不存在'); throw error; }
    if (!rootInfo.isDirectory()) fail('PLAY_VISION_PATH', '图片附件根目录不是目录');
    let before;
    for (const [index, segment] of segments.entries()) {
      cursor = join(cursor, segment);
      let info;
      try { info = await ops.lstat(cursor); }
      catch (error) { if (error.code === 'ENOENT') fail('PLAY_VISION_PATH', '本地图片文件不存在'); throw error; }
      if (info.isSymbolicLink()) fail('PLAY_VISION_PATH', '本地图片路径不能包含符号链接');
      if (index < segments.length - 1 && !info.isDirectory()) fail('PLAY_VISION_PATH', '本地图片路径包含非目录段');
      if (index === segments.length - 1 && !info.isFile()) fail('PLAY_VISION_PATH', '本地图片必须是普通文件');
      if (index === segments.length - 1 && info.size > maxAttachmentBytes)
        fail('PLAY_VISION_TOO_LARGE', `单张图片不能超过 ${maxAttachmentBytes} 字节`);
      if (index === segments.length - 1) before = info;
    }
    let handle;
    try {
      handle = await ops.open(target, 'r');
      const info = await handle.stat();
      if (!info.isFile()) fail('PLAY_VISION_PATH', '本地图片必须是普通文件');
      if (info.size > maxAttachmentBytes) fail('PLAY_VISION_TOO_LARGE', `单张图片不能超过 ${maxAttachmentBytes} 字节`);
      const expected = fileIdentity(before), actual = fileIdentity(info);
      if (expected !== null && actual !== null && expected !== actual)
        fail('PLAY_VISION_PATH', '本地图片文件在打开前被替换');
      await checkedAncestors(target);
      return await handle.readFile();
    } finally { if (handle) await handle.close(); }
  };

  const normalizeAttachments = async ({ attachments = [], modelInfo } = {}) => {
    if (!Array.isArray(attachments)) fail('PLAY_VISION_INPUT', 'attachments 必须是数组');
    if (attachments.length > maxAttachments) fail('PLAY_VISION_COUNT', `一次最多发送 ${maxAttachments} 张图片`);
    assertVisionSupport(modelInfo, attachments.length > 0);
    const normalized = [];
    for (const attachment of attachments) {
      const mimeType = mediaType(attachment?.mimeType);
      const hasBase64 = attachment?.base64 !== undefined;
      const hasLocal = attachment?.localReference !== undefined;
      if (hasBase64 === hasLocal) fail('PLAY_VISION_INPUT', '每个附件必须在 base64 与 localReference 中二选一');
      const bytes = hasBase64 ? decodeBase64(attachment.base64, maxAttachmentBytes) : await localFile(attachment.localReference);
      if (!Buffer.isBuffer(bytes)) fail('PLAY_VISION_INPUT', '本地图片读取结果必须是 Buffer');
      if (bytes.length > maxAttachmentBytes) fail('PLAY_VISION_TOO_LARGE', `单张图片不能超过 ${maxAttachmentBytes} 字节`);
      checkSignature(mimeType, bytes);
      const base64 = bytes.toString('base64');
      const url = `data:${mimeType};base64,${base64}`;
      const checked = parseImageDataUrl(url);
      normalized.push({ mimeType: checked.mimeType, base64: checked.base64, byteLength: checked.byteLength, url });
    }
    return normalized;
  };

  const buildUserMessage = async ({ text, attachments = [], modelInfo, api = 'openai-completions' } = {}) => {
    apiName(api);
    if (typeof text !== 'string') fail('PLAY_VISION_INPUT', '消息正文必须是字符串');
    const images = await normalizeAttachments({ attachments, modelInfo });
    if (!images.length) return { role: 'user', content: text };
    return { role: 'user', content: [{ type: 'text', text }, ...images.map(image => ({ type: 'image_url', image_url: { url: image.url } }))] };
  };

  return Object.freeze({ normalizeAttachments, buildUserMessage });
}
