import test from 'node:test';
import assert from 'node:assert/strict';
import {imageBoundary} from '../services/devImageBoundary';
function mock() {
  const calls:any[]=[];
  const sdk:any={config:()=>({cloud_name:'fixture',api_key:'mock',api_secret:'mock'}),url:()=>'',uploader:{
    upload:async (_:string,o:any)=>{calls.push(o);return {...o,secure_url:'https://example.invalid/fixture'}},
    destroy:async (id:string)=>calls.push(id),rename:()=>calls.push('rename'),move:()=>calls.push('move')}};
  return {sdk,calls,c:imageBoundary(sdk,{NODE_ENV:'development'})};
}
test('legacy destinations become unique preview-only uploads and cleanup',async()=>{
  const {c,calls}=mock();
  for(const folder of ['scan_uploads','dev_scan_review/1/2','marvel-cards/image-admin','user_uploads/22/33']) {
    const result=await c.uploader.upload('mock',{folder,public_id:'front',overwrite:false});
    assert.match(result.public_id,/^dev_scan_review\/mcv-preview\//);
    assert.equal(calls.at(-1).overwrite,false);
    await c.uploader.destroy(result.public_id);
  }
  assert.equal(new Set(calls.filter(x=>typeof x==='string')).size,4);
});
test('unsafe modifications never reach provider',async()=>{
  const {c,calls,sdk}=mock();
  for(const id of ['user_uploads/1/2','dev_scan_review/../x','dev_scan_review/mcv-preview/%2F','/dev_scan_review/x','dev_scan_review/mcv-preview/not-a-uuid']) await assert.rejects(c.uploader.destroy(id));
  for(const o of [{overwrite:true},{public_id:'production/existing-image'},{folder:'../prod'},{public_id:'foo%2F..'},{public_id_prefix:'prod'},{folder:'a\\b'},{resource_type:'raw'},{upload_preset:'unsafe'}]) await assert.rejects(c.uploader.upload('mock',o as any));
  assert.throws(()=>c.uploader.rename('test','other'));
  assert.throws(()=>(c.uploader as any).move('test','other'));
  sdk.config=()=>({});await assert.rejects(c.uploader.upload('mock'));
  assert.equal(calls.length,0);
});
test('deployed production retains original provider, invalid development config fails closed',async()=>{
  const {sdk,calls}=mock();
  assert.equal(imageBoundary(sdk,{NODE_ENV:'production',REPLIT_DEPLOYMENT:'1'}),sdk);
  assert.equal(imageBoundary(sdk,{NODE_ENV:'production'}),sdk);
  assert.equal(imageBoundary(sdk,{NODE_ENV:'production',REPLIT_DEPLOYMENT:'1',MCV_PREVIEW_ROLES:'true'}),sdk);
  await assert.rejects(imageBoundary(sdk,{NODE_ENV:'production',MCV_PREVIEW_ROLES:'true'}).uploader.upload('mock'));
  await assert.rejects(imageBoundary(sdk,{}).uploader.upload('mock'));
  assert.equal(calls.length,0);
});
