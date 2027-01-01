import {historyOnce} from './workshop-history-director-projection.mjs';
/** Keep the original exact turn gate; surface its local failure before the
 * panel catches the rejected Promise. No read/generation action is issued. */
export function projectWorkshopHistoryTurnFeedback(source,target='product/runtime/dsh-tavern/story-assets/workshop-history-director-view.mjs'){
 return historyOnce(source,"const turn=()=>{const value=Number(state.turn);if(!Number.isSafeInteger(value)||value<=0)throw fail('DSHT_DIRECTOR_ACTION_SCOPE','请选择准确历史轮次');return value;};",
 "const turn=()=>{const value=Number(state.turn);if(!Number.isSafeInteger(value)||value<=0){const error=fail('DSHT_DIRECTOR_ACTION_SCOPE','请选择准确历史轮次');emit({error});throw error;}return value;};",target);
}
