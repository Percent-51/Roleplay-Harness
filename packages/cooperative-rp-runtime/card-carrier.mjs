import {crc32} from 'node:zlib';
import {CooperativeError} from './protocol.mjs';
import {validateWork} from './work.mjs';
import {createPngCardContainer} from '../compatibility/png-card-container.mjs';
import {createCardContainer} from '../compatibility/card-container.mjs';

export const LIVING_WORLD_RUNTIME='living-world';
export const LIVING_WORLD_DISPLAY_NAME='Living-World（活世界）';
export const LIVING_WORLD_SCHEMA_VERSION='living-world-pack/v1';
export const LIVING_WORLD_PNG_KEYWORD='rph-card';
const signature=Buffer.from([137,80,78,71,13,10,26,10]);
const fail=(code,message,path)=>{throw new CooperativeError(code,message,path?{path}:undefined);};
const invalid=(path,message)=>fail('CARD_INVALID',`${path}: ${message}`,path);
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
  [Object.prototype,null].includes(Object.getPrototypeOf(value));
function fields(value,allowed,path){
  if(!plain(value))invalid(path,'须为普通 JSON 对象');
  for(const key of Object.keys(value))if(!allowed.includes(key))invalid(`${path}.${key}`,'未定义字段');
}
function jsonValue(value,path,ancestors=new Set()){
  if(value===null||typeof value==='string'||typeof value==='boolean')return;
  if(typeof value==='number'&&Number.isFinite(value))return;
  if(!Array.isArray(value)&&!plain(value))invalid(path,'须为可无损携带的 JSON 值');
  if(ancestors.has(value))invalid(path,'不得循环引用');
  ancestors.add(value);
  if(Array.isArray(value)){
    if(Object.keys(value).length!==value.length||Reflect.ownKeys(value).length!==value.length+1)
      invalid(path,'数组不能含空洞或附加属性');
    for(let i=0;i<value.length;i++)jsonValue(value[i],`${path}[${i}]`,ancestors);
  }else{
    for(const key of Reflect.ownKeys(value)){
      if(typeof key!=='string'||!Object.getOwnPropertyDescriptor(value,key).enumerable)invalid(path,'仅支持可枚举字符串字段');
      jsonValue(value[key],`${path}.${key}`,ancestors);
    }
  }
  ancestors.delete(value);
}
// 标准 JSON 的负零亦保留；其余 JSON 原文与顺序不做规范化改写。
function stringify(value){
  if(typeof value==='number'&&Object.is(value,-0))return '-0';
  if(Array.isArray(value))return `[${value.map(stringify).join(',')}]`;
  if(plain(value))return `{${Object.keys(value).map(key=>`${JSON.stringify(key)}:${stringify(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
export function validateLivingWorldCard(card){
  jsonValue(card,'card');fields(card,['rphRuntime','displayName','schemaVersion','work','media'],'card');
  if(card.rphRuntime!==LIVING_WORLD_RUNTIME)fail('CARD_RUNTIME_MISMATCH','作品卡运行系统不属于 Living-World');
  if(card.schemaVersion!==LIVING_WORLD_SCHEMA_VERSION)fail('CARD_SCHEMA_UNSUPPORTED','不支持该作品卡 schemaVersion');
  if(card.displayName!==LIVING_WORLD_DISPLAY_NAME)invalid('card.displayName',`须为 ${LIVING_WORLD_DISPLAY_NAME}`);
  validateWork(card.work); // 校验原合同，不采用其补默认值后的返回值。
  if(!Array.isArray(card.media))invalid('card.media','须为数组');
  const ids=new Set();
  card.media.forEach((row,index)=>{
    const path=`card.media[${index}]`;fields(row,['id','kind','url','mimeType'],path);
    if(typeof row.id!=='string'||!row.id.trim()||ids.has(row.id))invalid(`${path}.id`,'须为唯一非空字符串');ids.add(row.id);
    if(!['image','audio','video'].includes(row.kind))invalid(`${path}.kind`,'仅支持 image/audio/video');
    let url;try{url=new URL(row.url);}catch{invalid(`${path}.url`,'须为 HTTPS 媒体地址');}
    if(typeof row.url!=='string'||url.protocol!=='https:'||url.username||url.password)invalid(`${path}.url`,'只接受无凭据 HTTPS 媒体地址');
    let pathname;try{pathname=decodeURIComponent(url.pathname);}catch{invalid(`${path}.url`,'路径编码无效');}
    if(/\.(?:[cm]?js|jsx|ts|tsx|css|html?|xhtml|php)(?:\/|$)/i.test(pathname))invalid(`${path}.url`,'不得将脚本、样式或文档声明为媒体');
    if(row.mimeType!==undefined&&(typeof row.mimeType!=='string'||!new RegExp(`^${row.kind}/[a-z0-9.+-]+$`,'i').test(row.mimeType)))
      invalid(`${path}.mimeType`,'须为与 kind 相符的媒体 MIME');
  });
  return JSON.parse(stringify(card));
}
export function createLivingWorldCard(work,{media=[],unifiedContainer=false}={}){
  if(unifiedContainer)return cardContainer.validate({rphRuntime:LIVING_WORLD_RUNTIME,displayName:LIVING_WORLD_DISPLAY_NAME,
    schemaVersion:LIVING_WORLD_SCHEMA_VERSION,work,media});
  return validateLivingWorldCard({rphRuntime:LIVING_WORLD_RUNTIME,displayName:LIVING_WORLD_DISPLAY_NAME,
    schemaVersion:LIVING_WORLD_SCHEMA_VERSION,work,media});
}
export const exportLivingWorldJson=(card,{unifiedContainer=false}={})=>unifiedContainer?cardContainer.write(card):stringify(validateLivingWorldCard(card));
function bytes(input){
  if(!(input instanceof Uint8Array))fail('CARD_INVALID','PNG/JSON 字节须为 Uint8Array 或 Buffer');
  return Buffer.from(input.buffer,input.byteOffset,input.byteLength);
}
const pngErrors={signature:'PNG 签名无效',truncatedHeader:'PNG 块头截断',frame:'PNG 块长度或类型无效',
  initialHeader:'PNG IHDR 无效',duplicateHeader:'PNG IHDR 重复',imageHeader:'PNG IHDR 像素参数无效',
  palette:'PNG PLTE 无效',dataOrder:'PNG IDAT 顺序或调色板无效',critical:'未知 PNG critical 块',
  end:'PNG IEND/IDAT 或尾部无效',missingEnd:'PNG 缺 IEND'};
const pngContainer=createPngCardContainer({crc32,readBytes:bytes,maxChunkLength:0x7fffffff,maxDimension:Infinity,
  combinedFrameError:true,combinedInitialHeader:true,
  invalid(reason,type){fail('CARD_PNG_INVALID',reason==='crc'?`PNG ${type} CRC 无效`:pngErrors[reason]);}});
const pngChunks=pngContainer.chunks;
function cardChunks(chunks){
  return chunks.filter(row=>row.type==='iTXt'&&row.payload.subarray(0,LIVING_WORLD_PNG_KEYWORD.length+1)
    .equals(Buffer.from(LIVING_WORLD_PNG_KEYWORD+'\0')));
}
const chunk=pngContainer.chunk;
function writePng(coverPng,encodeJson){
  const chunks=pngChunks(coverPng);
  if(cardChunks(chunks).length)fail('CARD_PNG_INVALID','封面已有 rph-card，不能覆盖');
  const payload=Buffer.concat([Buffer.from(LIVING_WORLD_PNG_KEYWORD+'\0\0\0\0\0','latin1'),Buffer.from(encodeJson(),'utf8')]);
  return Buffer.concat([signature,...chunks.flatMap(row=>row.type==='IEND'?[chunk('iTXt',payload),row.raw]:[row.raw])]);
}
export function exportLivingWorldPng(coverPng,card,{unifiedContainer=false}={}){
  if(unifiedContainer)return cardContainer.write(card,{coverPng});
  return writePng(coverPng,()=>exportLivingWorldJson(card));
}
function utf8(data){
  try{return new TextDecoder('utf-8',{fatal:true}).decode(data);}catch{fail('CARD_INVALID','作品卡 UTF-8 无效');}
}
function parseJson(text){
  try{return JSON.parse(text);}catch(error){throw new CooperativeError('CARD_INVALID','作品卡 JSON 无效',undefined,error);}
}
const cardContainer=createCardContainer({validate:validateLivingWorldCard,
  json:{bytes,decode:utf8,parse:parseJson,serialize:stringify},
  png:{matches:data=>data.subarray(0,8).equals(signature),write:writePng,
    read(data){
      const found=cardChunks(pngChunks(data));
      if(!found.length)fail('CARD_NOT_FOUND','普通 PNG 没有 rph-card 作品卡');
      if(found.length!==1)fail('CARD_PNG_INVALID','PNG 包含重复作品卡块');
      const payload=found[0].payload,start=LIVING_WORLD_PNG_KEYWORD.length+1;
      if(payload.length<start+4||payload.subarray(start,start+4).some(value=>value!==0))
        fail('CARD_PNG_INVALID','仅支持未压缩、无语言标签的 rph-card iTXt');
      return {text:utf8(payload.subarray(start+4))};
    }},
});
export function importLivingWorldCard(input,{unifiedContainer=false}={}){
  if(unifiedContainer){if(typeof input!=='string')bytes(input);return cardContainer.read(input).card;}
  let text;
  if(typeof input==='string')text=input;
  else{
    const data=bytes(input);
    if(data.subarray(0,8).equals(signature)){
      const found=cardChunks(pngChunks(data));
      if(!found.length)fail('CARD_NOT_FOUND','普通 PNG 没有 rph-card 作品卡');
      if(found.length!==1)fail('CARD_PNG_INVALID','PNG 包含重复作品卡块');
      const payload=found[0].payload,start=LIVING_WORLD_PNG_KEYWORD.length+1;
      if(payload.length<start+4||payload.subarray(start,start+4).some(value=>value!==0))
        fail('CARD_PNG_INVALID','仅支持未压缩、无语言标签的 rph-card iTXt');
      text=utf8(payload.subarray(start+4));
    }else text=utf8(data);
  }
  let card;try{card=JSON.parse(text);}catch(error){throw new CooperativeError('CARD_INVALID','作品卡 JSON 无效',undefined,error);}
  return validateLivingWorldCard(card);
}
