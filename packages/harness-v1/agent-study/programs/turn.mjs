export function planTurn({ input, config }) { return { input: String(input), configId: config.id, people: config.people, tools: config.tools }; }
