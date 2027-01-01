import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import { SETTINGS_FILE } from '../constants.js';
import { readCharacterData,writeCharacterData } from '../endpoints/characters.js';
import { getStEditingAuthority,recordStCommitted,assertStWriteCurrent } from './authority.mjs';
import { createNativeEditingService } from './service.mjs';
import { preserveStMemoryV2Controls } from './settings-owner.mjs';

export function createStNativeEditingHandler(method){return async(request,response,next)=>{
  const authority=getStEditingAuthority();
  if(!authority)return response.sendStatus(404);
  const scope=request.body?.scope;
  let service;
  try{
    authority.validateScope(request,scope);
    const read=async()=>scope.kind==='settings'
      ?JSON.parse(await fs.promises.readFile(path.join(request.user.directories.root,SETTINGS_FILE),'utf8'))
      :JSON.parse(await readCharacterData(path.join(request.user.directories.characters,scope.workId)));
    const write=async native=>{
      if(scope.kind==='card')return writeCharacterData(path.join(request.user.directories.characters,scope.workId),JSON.stringify(native),scope.workId.slice(0,-4),request);
      assertStWriteCurrent(request,'settings');
      writeFileAtomicSync(path.join(request.user.directories.root,SETTINGS_FILE),JSON.stringify(preserveStMemoryV2Controls(request,native,SETTINGS_FILE),null,4),'utf8');
      recordStCommitted(request,'settings');return true;
    };
    service=createNativeEditingService({owner:{readNative:value=>authority.readNative(request,value,read),
      commitNative:input=>authority.commitNative(request,input,write,read),isCommittedFailure:error=>authority.isCommittedFailure(error)}});
    const result=method==='read'?await service.read(scope):await service.save(request.body);
    response.send({ok:true,value:result});
  }catch(error){
    // Original IO/code retained; this API reports failed, never an HTTP200 err.
    if(response.headersSent)return next(error);
    const committed=service?.isCommittedFailure(error)===true||authority.isCommittedFailure(error);
    response.status(error.code==='NATIVE_EDIT_CONFLICT'?409:400).send({ok:false,error:{code:error.code||'ST_NATIVE_EDIT_ERROR',message:error.message,...(committed?{committed:true}:{})}});
  }
};}
export const router=express.Router();
router.post('/read',createStNativeEditingHandler('read'));
router.post('/save',createStNativeEditingHandler('save'));
