/** Pure AG view projection. No file/network/build side effects. */
const clone = value => JSON.parse(JSON.stringify(value));

export function buildMaterialViews({ content, initial }) {
  if (!content || typeof content !== 'object' || !initial || typeof initial !== 'object') throw new TypeError('content and initial are required');
  const publicView = {
    scene: content.scene,
    location: content.location,
    weather: initial.weather,
    day: initial.day,
    place: initial.place,
    initial: {
      weather: initial.weather,
      day: initial.day,
      place: initial.place,
      people: Object.fromEntries(Object.entries(initial.people).map(([key, value]) => [key, { present: value.present }])),
    },
  };
  return {
    front: clone({ ...publicView, people: content.people.map(person => ({ id: person.id, name: person.name })) }),
    curator: clone({ ...publicView, materials: content.materials }),
    crew: clone({ ...publicView, people: content.people, initial }),
    historian: clone({ ...publicView, oldPromises: content.people.map(person => ({ id: person.id, oldPromise: person.oldPromise })) }),
  };
}
