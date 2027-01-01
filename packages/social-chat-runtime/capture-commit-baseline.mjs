// 仅在实施前运行；wx 防止后续实现重新定义基线。
import { writeFileSync } from 'node:fs';
import { createSocialChatRuntime } from './index.mjs';
import { fixturePack, sessionOptions, options, naturalReply } from './commit-proposals.fixture.mjs';
const requests = [];
const app = createSocialChatRuntime({ pack: fixturePack(), sessionOptions, options, modelClient: {
  async complete(input) { requests.push({ ...input, signal: undefined }); return { text: JSON.stringify(naturalReply) }; },
} });
const results = [];
for (const text of ['给了一瓶水，花了 3 枚钱', '讲了个笑话']) results.push(await app.sendPlayerMessage({
  roomId: 'main', text, maxResponders: 1, allowAutonomousFollowup: false,
}));
writeFileSync(new URL('./commit-proposals.baseline.json', import.meta.url),
  JSON.stringify({ requests, results, state: app.getState() }), { flag: 'wx' });
