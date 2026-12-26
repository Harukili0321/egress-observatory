/** Report bar: once the score has scrolled away, the score, the address and links to the report's sections stay at the top. */
const bar = document.getElementById('section-bar');
const list = bar.querySelector('.bar-links');
const links = [...list.querySelectorAll('a')];
const score = document.querySelector('.score-row');
let current = null;
let queued = false;

/** Where a link leads: the section around its target, so the title shows too, or the title right above the target. */
function sectionOf(link) {
  const target = document.getElementById(link.hash.slice(1));
  const title = target.previousElementSibling;
  return target.closest('.card:not(.hero), .block') || (title?.matches('.section-title') ? title : target);
}

function mark(link) {
  if (link === current) return;
  current?.removeAttribute('aria-current');
  link.setAttribute('aria-current', 'location');
  current = link;
  // Phones scroll the links sideways: keep the current one in sight.
  list.scrollTo({ left: link.offsetLeft - list.offsetLeft - (list.clientWidth - link.offsetWidth) / 2 });
}

function update() {
  queued = false;
  // The development banner of ?mock=1 also sticks to the top; the bar goes under it, and whatever is scrolled to, a
  // section or the control that Tab reaches, stops below both.
  const banner = `${document.querySelector('.mock-banner')?.offsetHeight || 0}px`;
  bar.style.top = banner;
  document.documentElement.style.scrollPaddingTop = `calc(${banner} + var(--topbar))`;
  const on = document.body.classList.contains('has-result') && score.getBoundingClientRect().bottom < 0;
  bar.classList.toggle('on', on);
  bar.inert = !on;
  if (!on) return;
  // The section being read is the last one that has reached the upper third of the window; at the very end, the last one.
  const shown = links.filter(link => link.offsetParent);
  const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
  mark(atEnd ? shown.at(-1) : shown.findLast(link => sectionOf(link).getBoundingClientRect().top <= innerHeight / 3) || shown[0]);
}

bar.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (!link) return;
  event.preventDefault();
  const section = sectionOf(link);
  section.scrollIntoView();
  // Keyboard and screen readers go on from the section, as they do after following an anchor.
  section.tabIndex = -1;
  section.focus({ preventScroll: true });
});
const queue = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
addEventListener('scroll', queue, { passive: true });
addEventListener('resize', queue);
// Results arriving above the reader move the page without a scroll event.
new ResizeObserver(queue).observe(document.getElementById('main'));
