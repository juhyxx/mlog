// Cloud sync, for one log on several devices: sign in with Google and the records are kept in Firestore
// too, as users/<uid>/records/<kind>.<id>. localStorage stays the app's own copy, so everything works
// offline and signed out. Firebase's SDK is loaded from its CDN, and only for those who use it.
//
// A sync first pulls what was saved in the cloud since the last one (savedAt, the server's clock) and
// merges it in, newest change winning (store.js); then it pushes the records whose version the cloud
// lacks. firestore.rules refuses to replace a record by an older one: then another device was faster,
// and the sync starts over.
import { state, setCloud, allRecords, merge, KINDS, validId } from './store.js';
import { firebaseConfig, googleClientId } from './firebase.js';
import { t } from './i18n.js';
import { toast } from './dom.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1';
const KEY = 'mlog:cloud';
const PAGE = 500;
const BATCH = 200;
const MAX_DATA = 65536; // as in firestore.rules
const OVERLAP = 10; // seconds

export const cloudSupported = () => Boolean(firebaseConfig);

// What this device knows of the cloud: whose log it is, the savedAt it has read up to ([s, ns]), the
// version (updatedAt) of each record there, and when it last read something new.
const blank = (uid = '', email = '') => ({ uid, email, cursor: null, seen: {}, newAt: 0 });
let meta = blank();
try {
  meta = { ...meta, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
} catch { /* unreadable: a full sync */ }

function saveMeta() {
  try {
    if (meta.uid) localStorage.setItem(KEY, JSON.stringify(meta));
    else localStorage.removeItem(KEY);
  } catch { /* storage full: the next start syncs more than it had to */ }
}

// ---------------------------------------------------------------- the SDK and signing in

let sdk = null; // { auth, fs, db, authObj } once loaded
let loading = null;
let user = null;

function load() {
  loading ||= (async () => {
    const [app, auth, fs] = await Promise.all(['app', 'auth', 'firestore-lite'].map(m => import(`${SDK}/firebase-${m}.js`)));
    const a = app.initializeApp(firebaseConfig);
    sdk = { auth, fs, db: fs.getFirestore(a), authObj: auth.getAuth(a) };
    auth.onAuthStateChanged(sdk.authObj, onUser);
  })().catch(e => {
    loading = null; // tried again later
    throw e;
  });
  return loading;
}

function onUser(u) {
  user = u;
  if (!u) {
    // signed out here (signOut cleared meta), or the sign-in expired
    setCloud({ status: meta.uid ? 'paused' : 'off', email: meta.email, error: '' });
    return;
  }
  if (meta.uid !== u.uid) meta = blank(u.uid);
  meta.email = u.email || '';
  saveMeta();
  setCloud({ email: meta.email });
  cloudSync();
}

// Signing in leaves for Google's page, which comes back here with an ID token in the URL's hash
// (OpenID Connect's implicit flow). Not Firebase's signInWithPopup: in an app on the iPhone's Home
// Screen the popup is cut off from the app, so its result never arrives. The address of the app has to be
// among the OAuth client's authorized redirect URIs.
const PENDING = 'mlog:signin'; // { state, nonce } of the sign-in under way
const random = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');

export function signIn() {
  const pending = { state: random(), nonce: random() };
  try {
    localStorage.setItem(PENDING, JSON.stringify(pending));
  } catch (e) {
    toast(t('cloud.signInFailed', { e: reason(e) }));
    return;
  }
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: googleClientId,
    redirect_uri: new URL('./', location.href).href,
    response_type: 'id_token',
    scope: 'openid email',
    prompt: 'select_account',
    ...pending,
  }));
}

// At start: finishes the sign-in if this is the way back from Google. Reads the hash right away; the
// caller then clears it.
export async function finishSignIn() {
  const q = new URLSearchParams(location.hash.slice(1));
  if (!q.has('state') || !(q.has('id_token') || q.has('error'))) return;
  try {
    let pending = null;
    try {
      pending = JSON.parse(localStorage.getItem(PENDING));
      localStorage.removeItem(PENDING);
    } catch { /* unreadable: refused below */ }
    // only an answer to a sign-in started here
    if (!pending || pending.state !== q.get('state')) throw { code: 'auth/invalid-state' };
    if (q.has('error')) {
      if (q.get('error') === 'access_denied') return; // cancelled
      throw { code: q.get('error') };
    }
    const token = q.get('id_token');
    const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (claims.nonce !== pending.nonce) throw { code: 'auth/invalid-nonce' };
    if (!sdk) await load();
    await sdk.auth.signInWithCredential(sdk.authObj, sdk.auth.GoogleAuthProvider.credential(token)); // then onUser
  } catch (e) {
    toast(t('cloud.signInFailed', { e: reason(e) }));
  }
}

// The log stays on this device, and in the cloud.
export async function signOut() {
  await cloudSync().catch(() => {});
  meta = blank();
  user = null;
  saveMeta();
  clearTimeout(timer);
  setCloud({ status: 'off', email: '', error: '' });
  try {
    if (!sdk) await load();
    await sdk.auth.signOut(sdk.authObj);
  } catch {
    toast(t('cloud.signOutFailed'));
  }
}

// ---------------------------------------------------------------- syncing

const isOffline = e => !navigator.onLine || e instanceof TypeError || ['unavailable', 'auth/network-request-failed'].includes(e.code);
const code = e => e.code || e.name || 'error';
const reason = e => {
  if (isOffline(e)) return t('cloud.offline');
  const key = 'cloud.err.' + code(e);
  return t(key) === key ? code(e) : t(key);
};
export const cloudError = () => {
  const key = 'cloud.err.' + state.cloud.error;
  return t(key) === key ? state.cloud.error : t(key);
};

const keyOf = r => `${r.kind}.${r.id}`;

async function pull(m) {
  const { fs, db } = sdk;
  // Something the cloud had is missing or older here (another tab saved over it): read everything again.
  for (const k of Object.keys(m.seen)) {
    const dot = k.indexOf('.');
    if (state.data[k.slice(0, dot)]?.[k.slice(dot + 1)]?.updatedAt >= m.seen[k]) continue;
    delete m.seen[k];
    m.cursor = null;
  }

  const col = fs.collection(db, 'users', m.uid, 'records');
  // Writes made at the same moment may show up out of order, so reading starts a little before the
  // cursor, until that has once brought nothing new.
  const settling = Boolean(m.newAt);
  const from = m.cursor && new fs.Timestamp(m.cursor[0] - (settling ? OVERLAP : 0), m.cursor[1]);
  const began = Date.now();
  let fresh = false;
  let last = null;
  for (;;) {
    const page = await fs.getDocs(fs.query(
      col,
      fs.orderBy('savedAt'),
      ...(last ? [fs.startAfter(last)] : from ? [fs.where('savedAt', '>', from)] : []),
      fs.limit(PAGE),
    ));
    if (meta !== m) return; // signed out meanwhile
    const records = [];
    for (const d of page.docs) {
      const r = d.data();
      last = d;
      m.cursor = [r.savedAt.seconds, r.savedAt.nanoseconds];
      if (!KINDS.includes(r.kind) || !validId(r.id) || m.seen[keyOf(r)] >= r.updatedAt) continue;
      let data = {};
      try {
        data = JSON.parse(r.data);
      } catch { continue; }
      records.push({ kind: r.kind, id: r.id, updatedAt: r.updatedAt, deleted: r.deleted, data });
    }
    if (records.length) {
      fresh = true;
      merge(records, { ties: true });
      for (const r of records) m.seen[keyOf(r)] = r.updatedAt;
    }
    if (page.docs.length < PAGE) break;
  }
  if (fresh) m.newAt = began;
  else if (began - m.newAt > OVERLAP * 1000) m.newAt = 0;
  saveMeta();
}

async function push(m) {
  const { fs, db } = sdk;
  const todo = allRecords()
    .filter(r => validId(r.id) && r.updatedAt > (m.seen[keyOf(r)] || 0))
    .map(r => ({ ...r, data: JSON.stringify(r.data) }))
    .filter(r => r.data.length <= MAX_DATA);
  for (let i = 0; i < todo.length; i += BATCH) {
    const part = todo.slice(i, i + BATCH);
    const batch = fs.writeBatch(db);
    for (const r of part) batch.set(fs.doc(db, 'users', m.uid, 'records', keyOf(r)), { ...r, savedAt: fs.serverTimestamp() });
    await batch.commit();
    if (meta !== m) return;
    for (const r of part) m.seen[keyOf(r)] = r.updatedAt;
    m.newAt = Date.now();
    saveMeta();
  }
}

let running = null;
let again = false;
let timer = 0;

export function cloudSync() {
  if (!cloudSupported() || !meta.uid) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  clearTimeout(timer);
  const m = meta;
  running = (async () => {
    try {
      if (!sdk) await load();
      await sdk.authObj.authStateReady();
      user = sdk.authObj.currentUser;
      if (!user || user.uid !== m.uid) return; // onUser says so
      setCloud({ status: 'busy' });
      for (let tries = 1; ; tries++) {
        await pull(m);
        if (meta !== m) return;
        try {
          await push(m);
          break;
        } catch (e) {
          // another device saved a newer version meanwhile: pull it, then push the rest
          if (e.code !== 'permission-denied' || tries >= 3) throw e;
        }
      }
      if (meta === m) setCloud({ status: 'ok', at: Date.now(), error: '' });
    } catch (e) {
      if (meta === m) setCloud(isOffline(e) ? { status: 'offline', error: '' } : { status: 'error', error: code(e) });
    } finally {
      running = null;
      if (again) {
        again = false;
        scheduleCloud(300);
      }
    }
  })();
  return running;
}

export function scheduleCloud(delay = 2000) {
  if (!meta.uid) return;
  clearTimeout(timer);
  timer = setTimeout(cloudSync, delay);
}

export function startCloud() {
  if (!cloudSupported()) return;
  window.addEventListener('online', () => cloudSync());
  if (!meta.uid) return;
  setCloud({ status: 'busy', email: meta.email });
  cloudSync();
}
