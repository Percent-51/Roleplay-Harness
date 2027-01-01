// AGPL-3.0; local host adaptation of the fixed dsh-tavern frame reporter.
// Apply only at a cold build boundary. The native load/Helper/DOM gate and
// its exact message token remain unchanged; paint callbacks are best effort.
export function patchFrameReadyReporter(source) {
  const before = 'if(typeof requestAnimationFrame==="function")requestAnimationFrame(function(){requestAnimationFrame(finish);});else setTimeout(finish,0);';
  const after = 'var delivered=false,paintTimer=setTimeout(finishOnce,1000);function finishOnce(){if(delivered)return;delivered=true;clearTimeout(paintTimer);finish();}if(typeof requestAnimationFrame==="function")requestAnimationFrame(function(){requestAnimationFrame(finishOnce);});else setTimeout(finishOnce,0);';
  if (source.split(before).length !== 2) throw new Error('DSHT_FRAME_READY_REPORTER_SEAM_CHANGED');
  return source.replace(before, after);
}
