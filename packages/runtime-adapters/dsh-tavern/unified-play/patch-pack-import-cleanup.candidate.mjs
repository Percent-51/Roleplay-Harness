// Fixed native ConflictDialog seam. Keep its original install, CAS, post-import
// colour fill and errors. A consumed inspection has nothing left to cancel.
const seams=[
  ["    const cancel=()=>binding.service.applyImport({inspectionId:preview.inspectionId,expectedRevision:preview.expectedRevision,decision:'cancel'});",
   "    const publication=React.useMemo(()=>({current:null}),[binding,preview.inspectionId]);\n"+
   "    const cancellation=React.useMemo(()=>({done:false,result:null,pending:null}),[binding,preview.inspectionId]);\n"+
   "    const cancel=()=>{if(publication.current)return Promise.resolve(publication.current.saved);if(cancellation.done)return Promise.resolve(cancellation.result);\n"+
   "      if(cancellation.pending)return cancellation.pending;\n"+
   "      const task=Promise.resolve().then(()=>binding.service.applyImport({inspectionId:preview.inspectionId,expectedRevision:preview.expectedRevision,decision:'cancel'}));\n"+
   "      cancellation.pending=task;void task.then(result=>{cancellation.done=true;cancellation.result=result;},()=>{}).finally(()=>{cancellation.pending=null;});return task;};"],
  ["const publication=React.useRef(null);",
   "/* publication belongs to this exact inspection above. */"],
];
function replace(source,before,after){
  if(source.split(before).length!==2)throw new Error('DSHT_NATIVE_PACK_IMPORT_CLEANUP_SEAM');
  return source.replace(before,after);
}
export function patchNativePackImportCleanup(source){
  for(const [before,after] of seams)source=replace(source,before,after);
  return source;
}
export function restoreNativePackImportCleanup(source){
  for(const [before,after] of [...seams].reverse())source=replace(source,after,before);
  return source;
}
