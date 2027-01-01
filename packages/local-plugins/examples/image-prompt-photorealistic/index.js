api.image.prompt(({ text, style, characters, worldHint }) => ({
  prompt: [
    'Create a photorealistic still image of the single visible moment in this roleplay text. Preserve the stated people, actions, setting and props; do not continue the story:',
    text,
    characters.length ? `Character appearance supplied by the author: ${characters.join('; ')}` : '',
    worldHint ? `World and setting supplied by the author: ${worldHint}` : '',
    style ? `Additional art direction supplied by the author: ${style}` : '',
    'Photorealistic cinematic photography, natural 50mm lens perspective at eye level, a clearly motivated key light with restrained fill and a controlled lighting ratio, lifelike skin and material texture, subtle fine film grain, natural color rendition, physically coherent light and shadow. Do not invent a time of day, weather, clothing or light source that contradicts the text.',
  ].filter(Boolean).join('\n'),
  negativePrompt: 'anime, cel shading, visible brush strokes, painterly canvas texture, plastic skin, excessive HDR, oversaturated colors, harsh on-camera flash, fisheye distortion, extra limbs, malformed hands, text, watermark',
  style: 'photorealistic',
  notes: '写实摄影；50mm 自然视角、明确主辅光、克制光比、真实材质和细腻胶片颗粒。仅依据输入补充人物与世界信息。',
}));
