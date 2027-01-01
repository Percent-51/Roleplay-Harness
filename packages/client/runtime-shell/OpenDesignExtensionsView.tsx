import type { Ref } from 'react';
import { RuntimeExtensions } from './RuntimeExtensions.tsx';

type Props = {
  page: 'systems' | 'shares' | 'plugins';
  subtabsRef: Ref<HTMLDivElement>;
  contentRef: Ref<HTMLDivElement>;
  view: any;
  service: any;
  installer: any;
  installation: any;
  heading: Ref<HTMLHeadingElement>;
  refresh: () => void;
};

export function OpenDesignExtensionsView({ page, subtabsRef, contentRef, view, service, installer, installation, heading, refresh }: Props) {
  return <>
    <div ref={subtabsRef} className="rph-slot-contents">
    </div>
    <div ref={contentRef} className="rph-slot-contents">
      <div className="od-player-slice od-standalone-client rph-scoped-feature" hidden={page !== 'systems'}>
        <RuntimeExtensions
          view={view}
          service={service}
          installer={installer}
          installation={installation}
          heading={heading}
          refresh={refresh}
          standalone
          managedHeader
        />
      </div>
    </div>
  </>;
}
