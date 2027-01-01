/** Discovery only. Session enumeration/resume are the original functions. */
export function createWorkshopAvailabilityLibrary({ libraryService, registry }) {
  if (typeof libraryService?.listWorks !== 'function' || typeof registry?.isListed !== 'function') throw new TypeError('需要原作品库与同一作者登记状态');
  const listWorks = libraryService.listWorks.bind(libraryService);
  return { ...libraryService, async listWorks(input) {
    const rows = await listWorks(input);
    return input.runtimeId === 'cooperative-rp-runtime' ? rows.filter(row => registry.isListed(row.workId)) : rows;
  } };
}
