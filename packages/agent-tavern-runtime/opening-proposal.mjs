import { packForSession, validateState } from './pack.mjs';
import { openingTransaction } from '../compatibility/opening-transaction.mjs';

// Called only on a compose command from the original opening, never on player/model text.
export function previewOpeningState(pack, session, draft) {
  if (session.turns.length || session.pendingInput || session.helperOpeningState || session.commandMessages?.length) return;
  const { stateSchema } = packForSession(pack, session);
  const proposal = openingTransaction(session.state, draft, root => Object.hasOwn(stateSchema, root) && !stateSchema[root].readonly);
  if (!proposal) return;
  try { validateState(stateSchema, proposal.candidate); }
  catch (error) {
    if (error.code === 'STATE_INVALID' || error.code?.startsWith('ST_MVU_')) return;
    throw error;
  }
  return proposal;
}
