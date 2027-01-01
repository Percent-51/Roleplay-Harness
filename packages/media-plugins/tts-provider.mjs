import { hostError } from '../desktop-product/batch1-02-host-support.mjs';

export const TTS_PROVIDERS = Object.freeze(['openai-compatible','siliconflow','fish-audio','elevenlabs','gpt-sovits','http-tts','edge','azure']);
const optionalKey = new Set(['gpt-sovits','http-tts','edge']);
const xml = value => value.replace(/[&<>"']/gu,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[char]);
const catalog = { 'fish-audio':'/model', elevenlabs:'/v1/voices', azure:'/cognitiveservices/voices/list',
  edge:'/voices', siliconflow:'/audio/voice/list' };

function speech({provider,model,voice},text) {
  switch (provider) {
    case 'fish-audio': return {path:'/v1/tts',headers:{model},body:{text,reference_id:voice,format:'mp3'}};
    case 'elevenlabs': return {path:`/v1/text-to-speech/${encodeURIComponent(voice)}`,body:{text,model_id:model}};
    case 'gpt-sovits': return {path:'/tts',body:{text,text_lang:model,ref_audio_path:voice,prompt_lang:model,media_type:'wav',streaming_mode:false}};
    case 'http-tts': return {path:'',body:{text,model,voice}};
    case 'edge': return {path:'/audio/speech',body:{input:text,model,voice,response_format:'mp3'}};
    case 'azure': return {path:'/cognitiveservices/v1',headers:{'content-type':'application/ssml+xml','user-agent':'RoleplayHarness',
      'X-Microsoft-OutputFormat':'audio-24khz-48kbitrate-mono-mp3'},
      body:`<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${xml(model)}"><voice name="${xml(voice)}">${xml(text)}</voice></speak>`};
    default: return {path:'/audio/speech',body:{model,input:text,voice,response_format:'mp3'}};
  }
}

export function createSpeechAdapter({row,credentialReference,fetchMedia,providerError,mediaResult}) {
  const invalid = () => hostError('MEDIA_FORMAT_INVALID','语音服务未返回有效音色或音频');
  async function request(spec,signal) {
    signal?.throwIfAborted();
    const {provider,credentialReference:reference}=row;
    const init={method:spec.body===undefined?'GET':'POST',signal,redirect:'error',
      headers:{...(spec.body!==undefined?{'content-type':'application/json'}:{}),...spec.headers},
      body:typeof spec.body==='string'?spec.body:JSON.stringify(spec.body)};
    const send=authorized=>{
      const headers=new Headers(authorized.headers);
      if (provider==='azure'||provider==='elevenlabs') {
        const bearer=headers.get('authorization');
        if (!bearer?.startsWith('Bearer ')) throw hostError('MEDIA_AUTH_FAILED','未提供语音服务凭据');
        headers.delete('authorization');
        headers.set(provider==='azure'?'Ocp-Apim-Subscription-Key':'xi-api-key',bearer.slice(7));
      }
      return fetchMedia(row.endpoint+spec.path,{...authorized,headers,redirect:'error'});
    };
    const configured=credentialReference && (await credentialReference.describe(reference)).configured;
    if (!configured && !optionalKey.has(provider)) throw hostError('MEDIA_NOT_CONFIGURED','未配置语音服务');
    const response=await (configured?credentialReference.withAuthorizedRequest({reference,init},send):send(init));
    if (!response.ok) {
      const {detail}=response;
      if (detail?.status==='quota_exceeded') throw response.error(providerError(402,detail));
      if (response.status===404 && detail?.status==='voice_not_found') throw response.error(hostError('MEDIA_VOICE_NOT_FOUND','找不到所选音色'));
      throw response.error(providerError(response.status,detail));
    }
    return response;
  }
  return {
    async listVoices({signal}={}) {
      if (!row) throw hostError('MEDIA_NOT_CONFIGURED','未配置语音服务');
      const {provider,voice}=row, path=catalog[provider];
      if (!path) return {provider,source:'configured',voices:[{id:voice,name:voice}]};
      const response=await request({path},signal);
      const data=response.json();
      const list= data?.voices??data?.items??data?.result?.voices??data?.result??data?.data??data;
      if (!Array.isArray(list)) throw response.error(invalid());
      const voices=list.map(item=>{
        const id=typeof item==='string'?item:item?.voice_id??item?.ShortName??item?._id??item?.uri??item?.id??item?.short_name;
        if (typeof id!=='string'||!id.trim()) throw response.error(invalid());
        const name=item.name??item.LocalName??item.title??item.customName??id;
        return {id,name:typeof name==='string'?name:id,...(typeof item.Locale==='string'?{locale:item.Locale}:{})};
      });
      return {provider,source:'provider',voices};
    },
    async generate({text,signal}) {
      if (!row) throw hostError('MEDIA_NOT_CONFIGURED','未配置语音服务');
      const response=await request(speech(row,text),signal);
      return response.binary(data=>mediaResult('audio',data));
    },
  };
}
