import { inlineBytes, inlineImage } from './inline-attachment.mjs';
import { crc32 } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scrubDiagnosticText } from '../compatibility/charx-and-portable-backup.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';
import { checkedPath, withBoundFile } from './rph-0.2-real-host-files.mjs';

// ZIP STORE, same layout as compatibility/charx-and-portable-backup. Names are fixed by the host.
function feedbackZip(entries) {
  const local = [], central = [];
  let offset = 0;
  for (const {name, data} of entries) {
    const filename = Buffer.from(name), header = Buffer.alloc(30), index = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20,4);
    header.writeUInt16LE(0x21,12); // DOS epoch, no user file timestamps
    header.writeUInt32LE(crc32(data),14);
    header.writeUInt32LE(data.length,18); header.writeUInt32LE(data.length,22);
    header.writeUInt16LE(filename.length,26);
    index.writeUInt32LE(0x02014b50); index.writeUInt16LE(20,4);
    header.copy(index,6,4); index.writeUInt32LE(offset,42);
    local.push(header,filename,data); central.push(index,filename);
    offset += header.length + filename.length + data.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length,8); end.writeUInt16LE(entries.length,10);
  end.writeUInt32LE(directory.length,12); end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,directory,end]);
}

const attachmentError = () => hostError('FEEDBACK_ATTACHMENT', '请选择有效的 UTF-8 文本、日志或 PNG、JPEG、WebP 图片');
const MiB = 1024 * 1024;
const limitError = () => hostError('FEEDBACK_LIMIT', '最多 10 份，压缩包不超过 24 MiB；图片单张 10 MiB，日志单份 2 MiB、合计 6 MiB');
const sensitive = /^(?:(?:api|access|private|secret)[ _-]?keys?|(?:access|refresh|auth|id|bearer)?[ _-]?token|authorization|auth|(?:set-)?cookies?|credentials?|password|passwd|(?:client[ _-]?)?secret|user[ _-]?(?:id|name)|e-?mail|phone|密钥|令牌|密码|凭据|手机号|邮箱)$/i;
const session = /^session[ _-]?id$/i;
function feedbackRedactor() {
  const aliases = new Map();
  let count = 0;
  const hide = () => { count++; return '[已隐藏]'; };
  function alias(value) {
    count++;
    if (!aliases.has(value)) aliases.set(value, `session-${aliases.size+1}`);
    return aliases.get(value);
  }
  function inline(value) {
    const text = value
      .replace(/\b(?:set-)?cookie\s*[:=][^\r\n]*/gi, hide)
      .replace(/\b(?:authorization|auth)\s*[:=]\s*(?:basic\s+|bearer\s+)?[^\s,;]+/gi, hide)
      .replace(/(?:^|(?<=[^\w-]))([\w-]{1,40}|api key|session id|密钥|令牌|密码|凭据|手机号|邮箱)["']?[ \t]*[:=][ \t]*(?:"([^"\n]*)"|'([^'\n]*)'|([^\s,;}&]+))/gi,
        (raw,key,dq,sq,v) => session.test(key) ? `${key}=${alias(dq??sq??v)}` : sensitive.test(key) ? hide() : raw)
      .replace(/https?:\/\/[^\s"'<>]+|[\w.+-]{1,128}@[\w.-]+\.[a-z]+|\b1[3-9]\d{9}\b/gi, hide)
      .replace(/(?:\b[a-z]:[\\/]Users[\\/]|\/(?:Users|home)\/)[^\\/\r\n"<>]+(?=[\\/])/gi, () => hide());
    return scrubDiagnosticText(text, hide);
  }
  function structured(item, depth=0) {
    if (depth>64) throw attachmentError();
    if (typeof item==='string') return inline(item);
    if (Array.isArray(item)) return item.map(v=>structured(v,depth+1));
    if (!item || typeof item!=='object') return item;
    return Object.fromEntries(Object.entries(item).map(([key,value])=>[inline(key),
      session.test(key) ? alias(String(value)) : sensitive.test(key) ? hide() : structured(value,depth+1)]));
  }
  function redact(value, json=false) {
    if (json || /^[\s]*[\[{]/.test(value)) {
      try { return JSON.stringify(structured(JSON.parse(value))); }
      catch (error) { if (json || !(error instanceof SyntaxError)) throw attachmentError(); }
    }
    const text=value.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi,hide);
    return text.split(/(\r?\n)/).map(line=>{
      if (/^\s*[{[]/.test(line)) {
        try { return JSON.stringify(structured(JSON.parse(line))); }
        catch (error) { if (!(error instanceof SyntaxError)) throw error; }
      }
      return inline(line);
    }).join('');
  }
  return {redact,get count(){return count;}};
}
async function attachment(folder, name, budget) {
  if (typeof name !== 'string' || !/^[^<>:"/\\|?*\x00-\x1f]{1,160}\.(?:log|txt|json|md)$/iu.test(name)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\s*\./i.test(name)) throw attachmentError();
  try {
    return await withBoundFile(folder, name, async handle => {
      const { size, nlink } = await handle.stat();
      if (nlink !== 1) throw attachmentError();
      if (size > Math.min(budget, 2 * MiB)) throw limitError();
      const data = Buffer.alloc(size + 1);
      const { bytesRead } = await handle.read(data, 0, data.length, 0);
      if (bytesRead !== size || data.subarray(0,size).includes(0)) throw attachmentError();
      return { size, text: new TextDecoder('utf8',{fatal:true}).decode(data.subarray(0,size)) };
    });
  } catch (error) {
    if (error.code === 'FEEDBACK_LIMIT') throw error;
    throw attachmentError();
  }
}

function inlineAttachment(input, budget) {
  fields(input,['name','base64'],'FEEDBACK_ATTACHMENT');
  const { name,base64 } = input;
  if (typeof name !== 'string' || !/^[^<>:"/\\|?*\x00-\x1f]{1,160}\.(?:txt|log|json|md|png|jpe?g|webp)$/i.test(name)) throw attachmentError();
  const suffix = name.split('.').at(-1).toLowerCase();
  if (['txt','log','json','md'].includes(suffix)) {
    const data = inlineBytes(base64,Math.min(budget,2*MiB),attachmentError,limitError);
    if (data.includes(0)) throw attachmentError();
    try { return { size:data.length,text:new TextDecoder('utf8',{fatal:true}).decode(data) }; }
    catch { throw attachmentError(); }
  }
  const { data,mediaType } = inlineImage(base64,attachmentError,limitError,10*MiB);
  const ext = suffix === 'jpg' ? 'jpeg' : suffix;
  if (mediaType !== 'image/'+ext) throw attachmentError();
  return { size:data.length, data, ext };
}

// Read only at export. Windows relocates the product below the Electron resources;
// Android places the exact same modules at the root of its unpacked payload.
async function packagedRelease() {
  const product = new URL('../../', import.meta.url);
  const desktop = product.pathname.endsWith('/resources/app/product/');
  const root = fileURLToPath(desktop ? new URL('../../../', product) : product);
  try {
    const manifest = await withBoundFile(root, 'release-02.json', async file => JSON.parse(await file.readFile('utf8')));
    const { kind, version, sourceRevision } = manifest.product;
    if (manifest.format !== 'release-compliance-02/v1' ||
        !(desktop ? ['per-user-installed', 'portable-electron'].includes(kind) : kind === 'source-candidate') ||
        typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version) ||
        typeof sourceRevision !== 'string' || !/^[0-9a-f]{40}$/.test(sourceRevision)) return;
    return { kind, version, sourceRevision };
  } catch {
    // Missing or damaged release metadata must not prevent reporting the problem.
    return undefined;
  }
}

export function createFeedbackPackage({ root, media, translation, assertAccess }) {
  const folder = join(root, 'feedback');
  return async input => {
    fields(input, ['type','description','attachments'], 'FEEDBACK_INPUT');
    const { type, description, attachments = [] } = input;
    if (!['bug','suggestion','other'].includes(type) || typeof description !== 'string' || !description.trim()
      || description.length > 4000 || !Array.isArray(attachments) || new Set(attachments).size !== attachments.length)
      throw hostError('FEEDBACK_INPUT', '请选择反馈类型并填写 1–4000 字说明，附件不能重复');
    if (attachments.length > 10) throw limitError();
    assertAccess('feedback', {});
    // Allowlist only: do not fetch catalogs, settings, history, files or raw errors for diagnostics.
    const diagnostics = { product:'Roleplay Harness', platform:process.platform, arch:process.arch,
      node:process.versions.node, mediaEnabled:media?.read().mediaPlugins === 'on', translationEnabled:translation?.read().translation === 'on',
      release:await packagedRelease() };
    const json = value => Buffer.from(JSON.stringify(value,null,2));
    const filter = feedbackRedactor();
    const entries = [{ name:'feedback.json', data:json({type,description:filter.redact(description)}) },
      { name:'diagnostics.json', data:json(diagnostics) }];
    let remaining = 6 * MiB, total = 0, images = 0;
    for (const [index,item] of attachments.entries()) {
      const {size,text,data,ext} = typeof item === 'string' ? await attachment(join(folder,'inbox'),item,remaining)
        : inlineAttachment(item,remaining);
      if (!data) remaining -= size; else images++;
      total += size;
      if (total > 24 * MiB) throw limitError();
      const suffix=(typeof item==='string'?item:item.name).split('.').at(-1).toLowerCase();
      const format=ext ?? (['json','md'].includes(suffix)?suffix:'txt');
      entries.push({name:`attachment-${index+1}.${format}`,data:data ?? Buffer.from(filter.redact(text,format==='json'))});
    }
    assertAccess('feedback', {});
    const zip=feedbackZip(entries);
    if (zip.length>24*MiB) throw limitError();
    const path = join(folder, `feedback-${randomUUID()}.zip`);
    try {
      await checkedPath(folder);
      await mkdir(folder, { recursive:true });
      await writeFile(path,zip,{flag:'wx',mode:0o600,flush:true});
    } catch { throw hostError('FEEDBACK_STORAGE','无法保存反馈包，请检查数据目录与剩余空间'); }
    return { path, attachmentCount:attachments.length, redactionCount:filter.count,
      imageWarning:images?'图片未脱敏，请在分享前检查画面和元数据。':'', entries:entries.map(({name,data})=>({name,bytes:data.length})) };
  };
}
