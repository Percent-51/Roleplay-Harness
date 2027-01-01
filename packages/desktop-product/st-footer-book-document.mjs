import { randomUUID } from 'node:crypto';
import { safeBoundBookEntries } from '../client/runtime-shell/custom-ui/protocol.mjs';
import { readAuthorPath } from '../compatibility/st-compat/author-state-map.mjs';
import { projectAuthorAppBook } from '../compatibility/st-compat/bridge/author-app-book.mjs';
import { fixedBookDocument } from '../compatibility/st-compat/bridge/fixed-book-document.mjs';
import { publishStTemplate } from './author-template-roots.mjs';
import { hostError } from './batch1-02-host-support.mjs';

// Sessions own their tickets. Do not cache a projected book, page or snapshot.
const issued = new WeakMap();
const matches = (entry, row, grant) => entry && entry.compiled === row.session.compiled &&
  entry.grant === grant && entry.head === row.session.bookHead && entry.cardRevision === row.cardIdentity.cardRevision;

export function publishFooterDocument(row, compiled, grant) {
  return publishStTemplate(compiled, () => {
    if (compiled !== row.session.compiled || grant === undefined) return null;
    const previous = issued.get(row);
    if (matches(previous, row, grant)) return previous.ticket;
    const ticket = randomUUID();
    issued.set(row, { ticket, compiled, grant, head: row.session.bookHead, cardRevision: row.cardIdentity.cardRevision });
    return ticket;
  });
}

// Called only after the ST stage has checked the active archive, revision,
// original source and grant. No await between the read and projection.
export function readFooterDocument(row, input, grant) {
  const { session } = row, { compiled } = session;
  const { ticket, expectedRevision, templateId, slot } = input;
  const entry = issued.get(row);
  if (grant === undefined) throw hostError('CUSTOM_UI_CAPABILITY_DENIED', '当前底栏未获准装配');
  if (!matches(entry, row, grant) || entry.ticket !== ticket || compiled.sessionTemplate.id !== templateId ||
      publishStTemplate(compiled).characterBinding.slot !== slot)
    throw hostError('ST_STAGE_APP_STALE', '底栏或绑定书已变化，请重新打开');

  const source = compiled.original?.data ?? compiled.original?.character ?? compiled.original;
  const book = session.readWorldbook(compiled.book.name ?? compiled.card.data.name);
  const readable = projectAuthorAppBook(safeBoundBookEntries(book.entries));
  const page = fixedBookDocument(compiled.sessionTemplate.html, source.character_book?.entries, readable);
  const state = session.readPublicSnapshot().state;
  if (!page || page.paths.some(path => (path.includes('.') && Object.hasOwn(state, path)) ||
      readAuthorPath(state, path.split('.')) === undefined))
    throw hostError('ST_FOOTER_DOCUMENT_UNAVAILABLE', '本档无法读取同版底栏页面或指定的展示值');
  return { ticket, expectedRevision, templateId, slot, html: page.html, paths: page.paths };
}
