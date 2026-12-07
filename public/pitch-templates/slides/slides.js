const slides = [...document.querySelectorAll('.slide')];
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const list = document.getElementById('slide-list');
let current = 0;
let transition = 0;
let animations = [];

function settle() {
  transition++;
  animations.forEach(animation => animation.cancel());
  animations = [];
  slides.forEach((slide, index) => {
    slide.hidden = index !== current;
    slide.inert = index !== current;
    slide.setAttribute('aria-hidden', String(index !== current));
  });
}

function show(index, animate = true) {
  const next = Math.max(0, Math.min(slides.length - 1, index));
  const previous = current;
  settle();
  current = next;
  const incoming = slides[current];
  const outgoing = slides[previous];
  incoming.hidden = false;
  incoming.inert = false;
  incoming.setAttribute('aria-hidden', 'false');
  document.getElementById('counter').textContent = `${current + 1} / ${slides.length}`;
  document.getElementById('previous').disabled = current === 0;
  document.getElementById('next').disabled = current === slides.length - 1;
  try { history.replaceState(null, '', `#slide-${current + 1}`); } catch { /* Sandboxed private previews may not allow history changes. */ }

  if (next === previous || !animate || motion.matches || typeof incoming.animate !== 'function') {
    settle();
    return;
  }
  outgoing.hidden = false;
  outgoing.inert = true;
  outgoing.setAttribute('aria-hidden', 'true');
  const direction = next > previous ? 1 : -1;
  const id = ++transition;
  const options = { duration: 320, easing: 'cubic-bezier(.22,.61,.36,1)' };
  animations = [
    outgoing.animate([
      { transform: 'translateX(0)' },
      { transform: `translateX(${-direction * 100}%)` },
    ], options),
    incoming.animate([
      { transform: `translateX(${direction * 100}%)` },
      { transform: 'translateX(0)' },
    ], options),
  ];
  Promise.all(animations.map(animation => animation.finished)).then(() => {
    if (id === transition) settle();
  }).catch(() => { /* A new navigation safely cancels an earlier animation. */ });
}

function hashIndex() { return Number(location.hash.match(/^#slide-(\d+)$/)?.[1] || 1) - 1; }
document.getElementById('previous').onclick = () => show(current - 1);
document.getElementById('next').onclick = () => show(current + 1);
document.getElementById('overview').onclick = () => list.showModal();
list.querySelector('.close').onclick = () => list.close();
document.querySelectorAll('[data-slide]').forEach(button => {
  button.onclick = () => { list.close(); show(Number(button.dataset.slide)); };
});
document.getElementById('present').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { document.getElementById('present').textContent = 'Use browser full screen'; }
};
document.addEventListener('keydown', event => {
  if (list.open || event.target.closest('input,textarea,select,[contenteditable]')) return;
  if (['ArrowRight', 'PageDown', 'ArrowLeft', 'PageUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    show(event.key === 'Home' ? 0 : event.key === 'End' ? slides.length - 1 : current + (['ArrowLeft', 'PageUp'].includes(event.key) ? -1 : 1));
  }
});
motion.addEventListener('change', () => { if (motion.matches) settle(); });
window.addEventListener('hashchange', () => show(hashIndex()));
show(hashIndex(), false);
