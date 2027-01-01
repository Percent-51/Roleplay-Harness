export function applySavedPerson({ people, personId, motive }) {
  const person = people.find(item => item.id === personId);
  if (!person) throw new Error('saved person not found');
  person.motive = motive;
  return person;
}
