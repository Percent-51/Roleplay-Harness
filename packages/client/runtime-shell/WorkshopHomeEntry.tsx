import { useMemo, useState } from 'react';
import type { ComponentProps } from 'react';
import { WorkshopHome } from './WorkshopHome.tsx';
import { WorkshopCardEditAgent } from './WorkshopCardEditAgent.tsx';
import { WorkshopCardAllInquiryAgent } from './WorkshopCardAllInquiryAgent.tsx';
import { WorkshopCardAutomaticAgent } from './WorkshopCardAutomaticAgent.tsx';
import homeCss from './workshop-home.css';
import editCss from './workshop-card-edit.css';

type HomeProps = ComponentProps<typeof WorkshopHome>;
type Work = Parameters<HomeProps['editHostFor']>[0];
export type WorkshopHomePorts = {
  createHost: HomeProps['createHost'];
  editHostFor: HomeProps['editHostFor'];
  allInquiryHostFor: (work: Work) => ComponentProps<typeof WorkshopCardAllInquiryAgent>['host'] | undefined;
  automaticHostFor: (work: Work) => ComponentProps<typeof WorkshopCardAutomaticAgent>['host'] | undefined;
  importHost?: HomeProps['importHost'];
};
const createMethods = ['generate', 'fill', 'saveDraft', 'loadDraft', 'publish', 'publicationOutcome', 'listDrafts'] as const;
const modes = [{ id: 'graded', label: '分级确认' }, { id: 'inquiry', label: '全询问' }, { id: 'automatic', label: '全自动' }] as const;
type Mode = typeof modes[number]['id'];

function WorkshopEditRoute({ work, ports, onStartTrialPlay }: { work: Work; ports: WorkshopHomePorts; onStartTrialPlay?: HomeProps['onStartTrialPlay'] }) {
  const hosts = useMemo(() => ({ graded: ports.editHostFor(work), inquiry: ports.allInquiryHostFor(work), automatic: ports.automaticHostFor(work) }), [ports, work]);
  const [mode, setMode] = useState<Mode>('graded');
  const [visited, setVisited] = useState<Mode[]>(['graded']);
  return <section data-region="workshop-edit-route" data-runtime-id={work.runtimeId} data-work-id={work.workId}>
    <nav className="ws-home-actions" aria-label="改卡方式">{modes.map(row => <button key={row.id} type="button"
      className={mode === row.id ? 'mrs-primary' : 'mrs-quiet'} aria-pressed={mode === row.id} disabled={!hosts[row.id]}
      title={hosts[row.id] ? '' : '此作品尚未开放这档改卡服务'} onClick={() => { setMode(row.id); setVisited(previous => previous.includes(row.id) ? previous : [...previous, row.id]); }}>{row.label}</button>)}</nav>
    {!hosts[mode] && <p role="status">此作品尚未开放分级确认，请选择已开放的改卡方式。</p>}
    {visited.includes('graded') && hosts.graded && <div hidden={mode !== 'graded'}><WorkshopCardEditAgent host={hosts.graded} workId={work.workId} /></div>}
    {visited.includes('inquiry') && hosts.inquiry && <div hidden={mode !== 'inquiry'}><WorkshopCardAllInquiryAgent host={hosts.inquiry} workId={work.workId} /></div>}
    {visited.includes('automatic') && hosts.automatic && <div hidden={mode !== 'automatic'}><WorkshopCardAutomaticAgent host={hosts.automatic} workId={work.workId}
      showStartPlay={typeof hosts.automatic.startPlay === 'function' && !!onStartTrialPlay} onStartTrialPlay={onStartTrialPlay} /></div>}
  </section>;
}

/** 只消费装配公告的既有端口；缺服务时不创建HTTP客户端或发出探测请求。 */
export function WorkshopHomeEntry({ ports, onLegacyWorkshop, ...home }: Omit<HomeProps, 'createHost' | 'editHostFor' | 'importHost' | 'renderEditor'> & {
  ports?: WorkshopHomePorts; onLegacyWorkshop: () => void;
}) {
  const ready = ports && createMethods.every(method => typeof ports.createHost?.[method] === 'function')
    && ['editHostFor', 'allInquiryHostFor', 'automaticHostFor'].every(method => typeof ports[method as keyof WorkshopHomePorts] === 'function');
  return <div className="multi-runtime-shell rph-scoped-feature" data-region="workshop-home-entry">
    <style>{homeCss}{editCss}</style>
    {ready ? <WorkshopHome {...home} createHost={ports.createHost} editHostFor={ports.editHostFor} importHost={ports.importHost}
      renderEditor={work => <WorkshopEditRoute key={`${work.runtimeId}:${work.workId}`} work={work} ports={ports} onStartTrialPlay={home.onStartTrialPlay} />} />
      : <section className="ws-home" data-region="workshop-home-unavailable"><h2>工坊暂未就绪（缺少服务）</h2>
        <p>建卡与三档改卡服务尚未接入。已连接的系统工坊仍可使用。</p>
        <button type="button" className="mrs-quiet" onClick={onLegacyWorkshop}>打开原有系统工坊</button></section>}
  </div>;
}
