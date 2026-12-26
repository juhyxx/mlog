// Backups, for a log that lives only in this browser:
// - asking the browser to keep the data (navigator.storage.persist), and saying in Settings whether it will;
// - a backup file to export and import. On phones Export opens the share sheet, so the file can go
//   straight to iCloud Drive, Files or AirDrop; elsewhere it downloads. Import merges, newest record wins;
// - a reminder once a day when changes have waited a week with nothing keeping them (no cloud sync).
import { state, setBackup, allRecords, merge } from './store.js';
import { t, current } from './i18n.js';
import { today } from './dates.js';
import { toast } from './dom.js';

const DAY = 864e5;
const REMIND_AFTER = 7 * DAY;

// ---------------------------------------------------------------- the file

const backupJson = () => JSON.stringify({ app: 'mlog', format: 1, exported: new Date().toISOString(), records: allRecords() }, null, 1);

function readBackup(text) {
  const data = JSON.parse(text);
  if (data?.app !== 'mlog' || !Array.isArray(data.records)) throw new Error('format');
  return data.records;
}

function newest() {
  let n = 0;
  for (const recs of Object.values(state.data)) for (const r of Object.values(recs)) n = Math.max(n, r.updatedAt || 0);
  return n;
}

// the oldest change that isn't in a backup yet; 0 when everything is
function unsavedSince() {
  let oldest = 0;
  for (const recs of Object.values(state.data)) {
    for (const r of Object.values(recs)) if (r.updatedAt > state.backup.last && (!oldest || r.updatedAt < oldest)) oldest = r.updatedAt;
  }
  return oldest;
}

const backedUp = () => setBackup({ last: Math.max(Date.now(), newest()) });

// "today 14:05", "yesterday", "3 days ago", in the app's language
export function ago(ms) {
  const midnight = x => new Date(x).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(Date.now()) - midnight(ms)) / DAY);
  const rel = new Intl.RelativeTimeFormat(current(), { numeric: 'auto' }).format(-days, 'day');
  return days ? rel : `${rel} ${new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; // the clock as the sync line shows it
}

export const lastText = () => (state.backup.last ? t('backup.last', { when: ago(state.backup.last) }) : t('backup.never'));

// ---------------------------------------------------------------- keeping the data

let asked = false;

// Asks once there's something to keep. Chrome decides by itself; Firefox asks the user, once.
export async function keepData() {
  if (asked || !navigator.storage?.persist || !Object.keys(state.data.instrument).length) return;
  asked = true;
  try {
    if (!(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* not allowed here */ }
}

const ios = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// Safari deletes a site's storage after 7 days without a visit, except for apps on the Home Screen.
export async function storageNote() {
  if (ios() && !installed()) return t('backup.ios');
  try {
    if (await navigator.storage?.persisted?.()) return t('backup.kept');
  } catch { /* unknown */ }
  return t('backup.mayClear');
}

// ---------------------------------------------------------------- export, import, reminder

const cloudOn = () => ['ok', 'busy'].includes(state.cloud.status);

// Nothing else keeps the data (no cloud sync) and a change has waited a week.
export function overdue() {
  if (cloudOn()) return false;
  const since = unsavedSince();
  return Boolean(since) && Date.now() - since > REMIND_AFTER;
}

// the LED in Settings' Backup: yellow when a backup is due
export const backupLed = () => (overdue() ? 'warn' : 'off');

// the LED on the Settings button: how the sync is doing, or yellow when a backup is due
export function statusLed() {
  const c = state.cloud.status;
  if (c === 'error') return 'error';
  if (['paused', 'offline'].includes(c)) return 'warn';
  return cloudOn() ? 'ok' : backupLed();
}

export const shares = () => matchMedia('(pointer: coarse)').matches && Boolean(navigator.canShare);

function download(text, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Runs from a click: the share sheet needs one.
export async function exportBackup() {
  const text = backupJson();
  const name = `mlog-${today()}.json`;
  if (shares()) {
    // Chrome on Android won't share JSON files, but takes them as text
    for (const type of ['application/json', 'text/plain']) {
      const file = new File([text], name, { type });
      if (!navigator.canShare({ files: [file] })) continue;
      try {
        await navigator.share({ files: [file] });
        backedUp();
        toast(t('backup.done'));
        return;
      } catch (e) {
        if (e.name === 'AbortError') return; // the share sheet was closed
        break; // download it instead
      }
    }
  }
  download(text, name);
  backedUp();
  toast(t('backup.done'));
}

export async function importBackup(file) {
  try {
    const n = merge(readBackup(await file.text()));
    toast(t('backup.imported', { n }));
  } catch {
    toast(t('backup.bad'));
  }
}

// After start and when the app comes back to the front.
export function remind() {
  if (state.backup.nagged === today() || !overdue()) return;
  setBackup({ nagged: today() }, { quiet: true });
  toast(lastText(), t('backup.now'), exportBackup);
}

export function startBackup() {
  keepData();
  // earlier versions could save to a file and kept its handle here
  try {
    indexedDB.deleteDatabase('mlog');
  } catch { /* unavailable: nothing to remove */ }
}
