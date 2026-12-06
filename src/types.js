// Practice time by type: a horizontal bar for each type of practice, the longest first, over the
// chart's range (the last 30 days, the last 12 months, or every year). Each bar is split by instrument,
// in the instruments' colours, like the chart's columns. Tapping a type picks it: under the types, the
// same bars for its practices, one per description (practices without one share a bar). Tapping it
// again, or the close key, puts the list away.
import { state, entries, spent, colorOfId } from './store.js';
import { today, addDays, dayOf, monthKey, addMonths } from './dates.js';
import { t } from './i18n.js';
import { esc, duration, icon } from './dom.js';
import { TYPES, COLOR_KEYS } from './presets.js';

let picked = null; // the type whose practices are listed, for this visit only

// the first day of the chart's range ('' for every year), and its label
function range() {
  const t0 = today();
  if (state.chartBy === 'month') return { from: addMonths(monthKey(t0), -11) + '-01', label: t('ch.lastMonths', { n: 12 }) };
  if (state.chartBy === 'year') return { from: '', label: t('ty.allTime') };
  return { from: addDays(t0, -29), label: t('ch.lastDays', { n: 30 }) };
}

const typeOf = e => (TYPES.includes(e.type) ? e.type : 'other');
// practices with the same description, give or take case and spaces, are one; '' is "no description"
const titleKey = e => (e.text || '').trim().replace(/\s+/g, ' ').toLowerCase();

// The entries in the range grouped by key(e): [{ key, name, min, parts: [[instrument id, minutes]] }],
// the longest first. name is the newest entry's description, as it was last written.
function sums(from, key, only = () => true) {
  const groups = {};
  for (const e of entries()) {
    const ms = spent(e);
    if (!ms || dayOf(e.start) < from || !only(e)) continue;
    const k = key(e);
    const s = (groups[k] ||= { key: k, name: '', at: 0, min: 0, parts: {} });
    if (e.start > s.at) Object.assign(s, { at: e.start, name: (e.text || '').trim().replace(/\s+/g, ' ') });
    s.min += ms / 60000;
    s.parts[e.instrumentId] = (s.parts[e.instrumentId] || 0) + ms / 60000;
  }
  // the parts in the order of the instruments' colours, as in the chart
  const slot = id => COLOR_KEYS.indexOf(state.data.instrument[id]?.color) + 1 || 99;
  return Object.values(groups)
    .map(s => ({ ...s, parts: Object.entries(s.parts).sort((a, b) => slot(a[0]) - slot(b[0])) }))
    .sort((a, b) => b.min - a.min);
}

const fill = (s, max) =>
  `<span class="ty-bar" aria-hidden="true"><span class="ty-fill" style="width:max(2px, ${(s.min / max) * 100}%)">${s.parts
    .map(([id, min]) => `<i style="--c:${colorOfId(id)};flex-grow:${min.toFixed(2)}"></i>`).join('')}</span></span>`;

// the types: each row a key that picks the type
function typeRows(list) {
  const max = list[0]?.min || 1;
  return list.map(s => `
    <li class="ty-row">
      <button type="button" class="ty-key" data-act="tyPick" data-val="${esc(s.key)}" aria-pressed="${s.key === picked}">
        <span class="ty-name">${esc(t('type.' + s.key))}</span>
        ${fill(s, max)}
        <b class="ty-min">${esc(duration(s.min))}</b>
      </button>
    </li>`).join('');
}

// the picked type's practices, by description
function titleRows(list) {
  const max = list[0]?.min || 1;
  return list.map(s => {
    const name = s.key ? s.name : t('ty.untitled');
    return `
    <li class="ty-row">
      <span class="ty-name${s.key ? '' : ' dim'}" title="${esc(name)}">${esc(name)}</span>
      ${fill(s, max)}
      <b class="ty-min">${esc(duration(s.min))}</b>
    </li>`;
  }).join('');
}

export function renderTypes(el) {
  const { from, label } = range();
  const list = sums(from, typeOf);
  el.hidden = !entries().length;
  if (!list.some(s => s.key === picked)) picked = null; // none of it in this range
  const titles = picked ? sums(from, titleKey, e => typeOf(e) === picked) : [];
  el.innerHTML = `
    <div class="block-head">
      <h3 class="module-label">${esc(t('ty.title'))} <span class="dim">· ${esc(label)}</span></h3>
    </div>
    <div class="screen ty-screen">
      ${list.length ? `<ul class="ty-list types">${typeRows(list)}</ul>` : `<p class="empty">${esc(t('log.none'))}</p>`}
      ${picked ? `
      <section class="ty-titles" aria-label="${esc(t('ty.titles', { type: t('type.' + picked) }))}">
        <div class="ty-titles-head">
          <h4 class="module-label">${esc(t('type.' + picked))} <span class="dim">· ${esc(t('ty.byTitle'))}</span></h4>
          <button type="button" class="btn icon flat" data-act="tyClose" aria-label="${esc(t('ty.close'))}" title="${esc(t('ty.close'))}">${icon.close}</button>
        </div>
        <ul class="ty-list titles">${titleRows(titles)}</ul>
      </section>` : ''}
    </div>`;
}

export function mountTypes(el, rerender) {
  el.addEventListener('click', ev => {
    const b = ev.target.closest('[data-act="tyPick"], [data-act="tyClose"]');
    if (!b) return;
    const was = picked;
    picked = b.dataset.act === 'tyPick' && picked !== b.dataset.val ? b.dataset.val : null;
    rerender();
    // closed with the close key: the focus goes back to the type it listed
    if (b.dataset.act === 'tyClose') el.querySelector(`[data-act="tyPick"][data-val="${CSS.escape(was)}"]`)?.focus();
  });
}
