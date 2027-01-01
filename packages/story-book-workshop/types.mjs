/**
 * @typedef {{id: string, role: 'user'|'assistant', name: string, content: string, floor: number}} StoryMessage
 * @typedef {{id: string, title: string, content: string, sourceFloors: number[], kind: 'story'|'appendix'}} StoryChapter
 * @typedef {{title: string, author?: string, description?: string, language?: string, identifier?: string, modified?: string, cover?: Buffer|string}} StoryMetadata
 * @typedef {{code: string, chapterId?: string, message: string}} StoryWarning
 * @typedef {{metadata: StoryMetadata, chapters: StoryChapter[], warnings?: StoryWarning[]}} StoryBook
 * @typedef {(request: {system: string, prompt: string, signal?: AbortSignal}) => Promise<string>} RunModel
 * @typedef {{description: string, chapterIds: string[], evidence: string}} TimelineIssue
 * @typedef {{thread: string, introducedIn: string[], evidence: string}} UnresolvedThread
 * @typedef {{name: string, finalState: string, evidence: string}} CharacterArc
 * @typedef {{uid: number, key: string[], comment: string, content: string, constant: boolean, selective: boolean, order: number, position: number, enabled: boolean}} SequelWorldbookEntry
 * @typedef {{timelineIssues: TimelineIssue[], unresolvedThreads: UnresolvedThread[], characterArcs: CharacterArc[], sequelWorldbook: SequelWorldbookEntry[]}} ContinuityAudit
 */
export {};
