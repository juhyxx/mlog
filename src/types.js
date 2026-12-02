// Practice time by type: a horizontal bar for each type of practice, the longest first, over the
// chart's range (the last 30 days, the last 12 months, or every year). Each bar is split by instrument,
// in the instruments' colours, like the chart's columns.
import { state, entries, spent, colorOfId } from './store.js';
import { today, addDays, dayOf, monthKey, addMonths } from './dates.js';
import { t } from './i18n.js';
import { esc, duration } from './dom.js';
import { TYPES, COLOR_KEYS } from './presets.js';

// the first day of the chart's range ('' for every year), and its label
function range() {
  const t0 = today();
  if (state.chartBy === 'month') return { from: addMonths(monthKey(t0), -11) + '-01', label: t('ch.lastMonths', { n: 12 }) };
  if (state.chartBy === 'year') return { from: '', label: t('ty.allTime') };
  return { from: addDays(t0, -29), label: t('ch.lastDays', { n: 30 }) };
}

// [{ type, min, parts: [[instrument id, minutes]] }], the longest first
function sums(from) {
  const byType = {};
  for (const e of entries()) {
    const ms = spent(e);
    if (!ms || dayOf(e.start) < from) continue;
    const type = TYPES.includes(e.type) ? e.type : 'other';
    const s = (byType[type] ||= { type, min: 0, parts: {} });
    s.min += ms / 60000;
    s.parts[e.instrumentId] = (s.parts[e.instrumentId] || 0) + ms / 60000;
  }
  // the parts in the order of the instruments' colours, as in the chart
  const slot = id => COLOR_KEYS.indexOf(state.data.instrument[id]?.color) + 1 || 99;
  return Object.values(byType)
    .map(s => ({ ...s, parts: Object.entries(s.parts).sort((a, b) => slot(a[0]) - slot(b[0])) }))
    .sort((a, b) => b.min - a.min);
}

export function renderTypes(el) {
  const { from, label } = range();
  const list = sums(from);
  el.hidden = !entries().length;
  const max = list[0]?.min || 1;
  const rows = list.map(s => `
    <li class="ty-row">
      <span class="ty-name">${esc(t('type.' + s.type))}</span>
      <span class="ty-bar" aria-hidden="true"><span class="ty-fill" style="width:max(2px, ${(s.min / max) * 100}%)">${s.parts
        .map(([id, min]) => `<i style="--c:${colorOfId(id)};flex-grow:${min.toFixed(2)}"></i>`).join('')}</span></span>
      <b class="ty-min">${esc(duration(s.min))}</b>
    </li>`).join('');
  el.innerHTML = `
    <div class="block-head">
      <h3 class="module-label">${esc(t('ty.title'))} <span class="dim">· ${esc(label)}</span></h3>
    </div>
    <div class="screen ty-screen">
      ${rows ? `<ul class="ty-list">${rows}</ul>` : `<p class="empty">${esc(t('log.none'))}</p>`}
    </div>`;
}
