// 无封面时只保留原 CSS 背景；图片带有效源后才进入 DOM。
export function syncAmbientCover(container, { id, url, visible, retainHiddenCover = false, width, height }) {
  if (!container) return null;
  let image = container.querySelector(`#${id}`);
  const hasCover = typeof url === 'string' && url.trim().length > 0;
  if (visible && hasCover) {
    if (!image) {
      image = container.ownerDocument.createElement('img');
      image.id = id;
      image.alt = '';
      if (width) image.width = width;
      if (height) image.height = height;
      image.setAttribute('src', url);
      container.insertBefore(image, container.firstChild);
    } else if (image.getAttribute('src') !== url) {
      image.setAttribute('src', url);
    }
  } else if (image && (!hasCover || !retainHiddenCover || image.getAttribute('src') !== url)) {
    image.remove();
    image = null;
  }
  return image;
}
