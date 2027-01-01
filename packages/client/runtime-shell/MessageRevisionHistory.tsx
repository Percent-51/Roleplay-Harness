export function MessageRevisionHistory({revisions}:{revisions?:Array<{requestId:string;operation:string;text:string}>}){
  if(!revisions?.length)return null;
  return <details className="rph-play-diag" data-region="message-revision-history">
    <summary>{revisions.at(-1)?.operation==='edit'?'已编辑':'已重新生成'} · 查看 {revisions.length} 个旧版本</summary>
    {revisions.map((revision,index)=><section key={`${revision.requestId}:${index}`} aria-label={`旧版本 ${index+1}`}>
      <p>{revision.text}</p>
    </section>)}
  </details>;
}
