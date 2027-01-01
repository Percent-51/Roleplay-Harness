/** Mount the original published prose/bubble component from the Session's
 * existing Gal runtime. React, voices, native scopes and stage state are shared
 * with that owner. The caller owns native IO/save/retirement, not this mount. */
export function mountNativeGalPublication({window:host,root,sessionId,runtime,React,ReactDOM,report}) {
  if(!host?.document||root?.ownerDocument!==host.document||typeof sessionId!=='string'||!sessionId||
    typeof runtime?.bubblePublicationType!=='function'||typeof ReactDOM?.createRoot!=='function'||typeof report!=='function')
    throw new TypeError('DSHT_GAL_PUBLICATION_INPUT');
  const Publication=runtime.bubblePublicationType();let disposed=false;
  class Boundary extends React.Component {
    constructor(props){super(props);this.state={error:null};}
    static getDerivedStateFromError(error){return {error};}
    componentDidCatch(error){report(error);}
    render(){return this.state.error?React.createElement('p',{role:'alert'},this.state.error.message):this.props.children;}
  }
  const renderer=ReactDOM.createRoot(root);
  return {
    update(props){
      if(disposed)throw new Error('DSHT_GAL_PUBLICATION_RETIRED');
      if(props?.sessionId!==sessionId||typeof props.text!=='string'||typeof props.voiceScope!=='string'||!props.voiceScope)
        throw new Error('DSHT_GAL_PUBLICATION_IDENTITY');
      ReactDOM.flushSync(()=>renderer.render(React.createElement(Boundary,null,React.createElement(Publication,props))));
    },
    dispose(){if(disposed)return;ReactDOM.flushSync(()=>renderer.unmount());disposed=true;},
    getSnapshot:()=>({sessionId,disposed}),
  };
}
