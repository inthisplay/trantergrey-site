// Mixed main-flow compositions, with no client data or external assets.
const titleMoments = new Set([5, 10, 13]);
const galleryPoints = new Map([[2, ['strip', 3]], [6, ['mosaic', 3]], [9, ['quad', 4]]]);
const image = (n, label = 'Abstract image placeholder') => `<img src="../media/scene-${n % 6}.svg" alt="${label}">`;

export function renderTimelinePoint(section, index) {
  const titleOnly = titleMoments.has(index);
  const gallery = galleryPoints.get(index);
  const openButton = (offset = 0) => `<button data-open="${index}" aria-label="Explore ${section.name}${gallery ? `, image ${offset + 1}` : ''}" aria-expanded="false" aria-controls="copy-${index}">${image(index + offset, gallery ? `Abstract image placeholder ${offset + 1} for ${section.name}` : 'Abstract image placeholder')}<span class="photo-corner">＋</span></button>`;
  const media = titleOnly ? '' : gallery
    ? `<div class="photo photo-gallery gallery-${gallery[0]}" role="group" aria-label="${section.name} image gallery">${Array.from({ length: gallery[1] }, (_, offset) => openButton(offset)).join('')}</div>`
    : `<div class="photo">${openButton()}</div>`;
  return `<article class="station ${index % 2 ? 'below' : 'above'} ${index === 0 ? 'intro' : ''} ${titleOnly ? 'title-moment' : ''}" id="point-${index}" data-composition="${titleOnly ? 'title' : gallery ? 'gallery-' + gallery[0] : 'single-image'}">${media}<button class="point" data-open="${index}" aria-label="Expand ${section.name}" aria-expanded="false" aria-controls="copy-${index}"><span class="dot"></span><span class="point-name">${section.name}</span></button><div class="copy" id="copy-${index}">${titleOnly ? '<div class="title-heading">' : ''}<span class="kicker">${section.category}</span><h2>${section.title}</h2>${titleOnly ? '</div><div class="title-summary">' : ''}<div class="original-copy"><p>${section.text}</p></div><div class="extra" hidden><h3>More detail</h3><p>Use this expanded space for the complete content supplied in your new proposal. It opens inline, keeps neighboring points visible, and leaves the continuous path in place.</p><p>Add context, supporting material, and approved next steps here. This extra paragraph demonstrates vertical overflow and comfortable reading space.</p>${titleOnly ? '' : image(index + 1)}</div><button class="read" data-open="${index}" aria-expanded="false" aria-controls="copy-${index}">Explore <span>＋</span></button>${titleOnly ? '</div>' : ''}</div></article>`;
}

export function renderWikiSection(section, index) {
  const titleOnly = titleMoments.has(index);
  const gallery = galleryPoints.get(index);
  const media = titleOnly ? '' : gallery
    ? `<div class="wiki-gallery wiki-gallery-${gallery[0]}" role="group" aria-label="${section.name} image gallery">${Array.from({ length: gallery[1] }, (_, offset) => `<button class="wiki-image" data-wiki-image="../media/scene-${(index + offset) % 6}.svg" aria-label="Enlarge ${section.name} image ${offset + 1}">${image(index + offset, `Abstract image placeholder ${offset + 1} for ${section.name}`)}<span>Image study ${String(offset + 1).padStart(2, '0')}</span></button>`).join('')}</div>`
    : image(index);
  return `<section class="wiki-section ${titleOnly ? 'wiki-title-moment' : ''} ${index === 13 ? 'wiki-closing-moment' : ''}" id="${section.id}" data-composition="${titleOnly ? 'title' : gallery ? 'gallery-' + gallery[0] : 'single-image'}"><span class="eyebrow">${section.category}</span><h${index === 0 ? '1' : '2'}>${section.title}</h${index === 0 ? '1' : '2'}><p>${section.text}</p>${media}${index >= 6 && index <= 9 ? '<div class="wiki-note"><h3>Creative direction</h3><p>Describe this concept using the new project brief. Use original copy, imagery, and video supplied or approved for the new proposal.</p></div>' : ''}</section>`;
}
