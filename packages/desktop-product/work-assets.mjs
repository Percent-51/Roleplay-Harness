import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fields, hostError, required } from './batch1-02-host-support.mjs';
import { checkedPath } from './rph-0.2-real-host-files.mjs';
import { inlineImage } from './inline-attachment.mjs';

const invalid = () => hostError('LIBRARY_ASSET_INPUT','请提供有效的素材名称、分类和 PNG、JPEG 或 WebP 图片');
const missing = () => hostError('LIBRARY_ASSET_NOT_FOUND','该作品中找不到此素材');
const columns = 'id AS assetId,name,category,media AS mediaType,width,height,length(data) AS bytes';
export function createWorkAssets({ root, assertWork, assertAccess }) {
  async function access(input, keys, operation) {
    fields(input,['runtimeId','workId',...keys],'LIBRARY_ASSET_INPUT');
    const { runtimeId,workId } = input;
    const target = { runtimeId:required(runtimeId,'runtimeId'), workId:required(workId,'workId') };
    assertAccess('workshop',target);
    await assertWork(target);
    let db;
    try {
      const file = await checkedPath(join(root,'work-assets.sqlite'));
      assertAccess('workshop',target);
      db = openSqlite(file);
      db.exec(`CREATE TABLE IF NOT EXISTS assets(runtime TEXT,work TEXT,id TEXT,name TEXT,category TEXT,
        media TEXT,width INTEGER,height INTEGER,data BLOB NOT NULL,PRIMARY KEY(runtime,work,id))`);
      return operation(db,[runtimeId,workId]);
    } catch (error) {
      if (error.code?.startsWith('LIBRARY_ASSET_') || error.code === 'HOST_02_ACCESS') throw error;
      throw hostError('LIBRARY_ASSET_STORAGE','无法读写作品素材库，请检查数据目录与剩余空间');
    } finally { db?.close(); }
  }
  return {
    addAsset(input) {
      return access(input,['category','name','base64'],(db,scope)=>{
        const { name,category,base64 } = input;
        if (!['portrait','expression','background'].includes(category) || typeof name !== 'string' || !name.trim()
          || name.length > 128 || /[\x00-\x1f]/.test(name)) throw invalid();
        const { data,mediaType,width,height } = inlineImage(base64,invalid,()=>hostError('LIBRARY_ASSET_LIMIT','单张素材不能超过 5 MiB'));
        const asset = db.prepare(`INSERT INTO assets VALUES(?,?,?,?,?,?,?,?,?) RETURNING ${columns}`)
          .get(...scope,randomUUID(),name.trim(),category,mediaType,width,height,data);
        return { asset:{...asset} };
      });
    },
    listAssets(input) {
      return access(input,['assetId'],(db,scope)=>{
        if (input.assetId === undefined) return { assets:db.prepare(`SELECT ${columns} FROM assets WHERE runtime=? AND work=? ORDER BY rowid`).all(...scope) };
        if (typeof input.assetId !== 'string') throw invalid();
        const row = db.prepare(`SELECT ${columns},data FROM assets WHERE runtime=? AND work=? AND id=?`).get(...scope,input.assetId);
        if (!row) throw missing();
        const {data,...asset} = row;
        return { assets:[{...asset,base64:Buffer.from(data).toString('base64')}] };
      });
    },
    removeAsset(input) {
      return access(input,['assetId'],(db,scope)=>{
        if (typeof input.assetId !== 'string') throw invalid();
        if (!db.prepare('DELETE FROM assets WHERE runtime=? AND work=? AND id=?').run(...scope,input.assetId).changes) throw missing();
        return { removed:true };
      });
    },
  };
}
