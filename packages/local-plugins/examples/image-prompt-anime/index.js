api.image.prompt(({ text, style, characters, worldHint }) => ({
  prompt: [
    'Draw the single visible moment in this roleplay text as a polished Japanese anime key visual. Preserve the stated people, actions, setting and props; do not continue the story:',
    text,
    characters.length ? `Character appearance supplied by the author: ${characters.join('; ')}` : '',
    worldHint ? `World and setting supplied by the author: ${worldHint}` : '',
    style ? `Additional art direction supplied by the author: ${style}` : '',
    'Anime key visual composition, clean expressive line art with deliberate line-weight variation, crisp silhouettes, cel shading in two or three clearly separated tones, flat controlled color shapes, expressive eyes, carefully designed light and shadow shapes, a readable foreground and background, polished hand-drawn animation finish. Keep established character designs and the physical relationships in the text unchanged.',
  ].filter(Boolean).join('\n'),
  negativePrompt: 'photorealistic skin, photographic film grain, visible oil-paint brush strokes, canvas texture, muddy gradients, inconsistent line art, realistic pores, extra limbs, malformed hands, text, watermark',
  style: 'anime key visual',
  notes: '日系动画主视觉；变化清晰的线条、二至三层赛璐璐上色、平面色块与可读轮廓。人物外观仅采用已提供的信息。',
}));
