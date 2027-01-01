api.image.prompt(({ text, style, characters, worldHint }) => ({
  prompt: [
    'Paint the single visible moment in this roleplay text as an expressive editorial illustration. Preserve the stated people, actions, setting and props; do not continue the story:',
    text,
    characters.length ? `Character appearance supplied by the author: ${characters.join('; ')}` : '',
    worldHint ? `World and setting supplied by the author: ${worldHint}` : '',
    style ? `Additional art direction supplied by the author: ${style}` : '',
    'Painterly illustration, confident visible brushwork, forms built from layered color masses rather than outlines, a harmonious limited color palette with one restrained accent, varied soft and hard edges, subtle impasto and dry-brush texture, atmospheric depth, composition led by value and color rhythm. Retain readable faces and the concrete action and spatial relationships stated in the text.',
  ].filter(Boolean).join('\n'),
  negativePrompt: 'photorealistic photography, anime cel shading, hard uniform ink outlines, flat unmodulated color, plastic 3D rendering, neon rainbow palette, airbrushed waxy skin, extra limbs, malformed hands, text, watermark',
  style: 'painterly',
  notes: '厚涂插画；以可见笔触、色块塑形、统一色调和虚实边缘表现画面，不改为摄影或赛璐璐动画。',
}));
