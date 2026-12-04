import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  onSnapshot, query, where, writeBatch, serverTimestamp, deleteField
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';
import Sortable from './vendor/sortable.esm.js';

/* ───────────────── 상수 ───────────────── */

const CATEGORIES = ['장비', '의류', '세면·위생', '식료품', '방 비품', '기타'];

// 첫 주차용 기본 세트 [카테고리, 이름]
const PRESET = {
  personal: [
    ['장비', '시즌권'], ['장비', '고글'], ['장비', '헬멧'], ['장비', '장갑'],
    ['의류', '보드복 상·하의'], ['의류', '이너 상·하의'], ['의류', '보드 양말'],
    ['의류', '넥워머 / 바라클라바'], ['의류', '속옷 / 여벌 옷'],
    ['세면·위생', '세면도구'], ['세면·위생', '선크림 / 립밤'], ['세면·위생', '상비약 / 파스'],
    ['기타', '충전기 / 보조배터리'], ['기타', '지갑 / 신분증']
  ],
  shared: [
    ['방 비품', '휴지'], ['방 비품', '물티슈'], ['방 비품', '쓰레기봉투'],
    ['세면·위생', '샴푸 / 바디워시'], ['식료품', '생수'], ['식료품', '라면 / 햇반'],
    ['식료품', '커피 / 간식'], ['장비', '왁스 / 스크래퍼']
  ]
};

const SCOPE_LABEL = { personal: '내 물품', shared: '공용 물품' };

/* ───────────────── DOM ───────────────── */

const $app = document.getElementById('app');
const $title = document.getElementById('title');
const $back = document.getElementById('backBtn');
const $userBtn = document.getElementById('userBtn');
const $userPhoto = document.getElementById('userPhoto');
const $dialog = document.getElementById('dialog');
const $toast = document.getElementById('toast');

/* ───────────────── 설정 확인 ───────────────── */

if (!firebaseConfig.apiKey || firebaseConfig.apiKey.startsWith('YOUR')) {
  $app.innerHTML = `
    <div class="notice">
      <h2>Firebase 설정이 필요해요</h2>
      <p><code>js/firebase-config.js</code>에 Firebase 웹 앱 설정 값을 넣어 주세요.</p>
      <p>자세한 순서는 README.md를 참고하세요.</p>
    </div>`;
  throw new Error('firebaseConfig 미설정');
}

/* ───────────────── Firebase ───────────────── */

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = initializeFirestore(fbApp, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(err => console.warn('SW 등록 실패', err));
}

/* ───────────────── 공통 유틸 ───────────────── */

let user = null;
let unsubs = [];

const clearSubs = () => { unsubs.forEach(u => u()); unsubs = []; };
const myName = () => user.displayName || user.email || '나';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const tsValue = t => (t && typeof t.toMillis === 'function' ? t.toMillis() : 0);
const snapData = d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) });

const pad2 = n => String(n).padStart(2, '0');
const ymd = x => `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`;
const mondayOf = d => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
const addWeeks = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n * 7);
const thisWeekKey = () => ymd(mondayOf(new Date()));

/**
 * 이름 속 "(1207~1213)"의 시작 날짜를 읽어 그 주 월요일 'YYYY-MM-DD'로 바꿉니다.
 * 연도는 이름에 없으니 기준 날짜(만든 날)와 가장 가까운 해로 정합니다. 예: 12월에 만든 "(0111~0117)" → 다음 해 1월.
 */
function keyFromLabel(label, ref = new Date()) {
  const m = /\((\d{2})(\d{2})\s*~/.exec(label || '');
  if (!m) return null;
  const mo = Number(m[1]) - 1, da = Number(m[2]);
  if (mo < 0 || mo > 11 || da < 1 || da > 31) return null;
  const best = [-1, 0, 1]
    .map(dy => new Date(ref.getFullYear() + dy, mo, da))
    .sort((a, b) => Math.abs(a - ref) - Math.abs(b - ref))[0];
  return ymd(mondayOf(best));
}

/**
 * 주차 정렬 기준: 그 주 월요일 날짜('YYYY-MM-DD').
 * 1) 이름 속 날짜 → 2) 저장된 startDate → 3) 만든 날짜가 속한 주 순서로 정합니다.
 * 이름을 먼저 보는 이유: 이름을 바꾸면 화면에 보이는 대로 정렬되게 하려고요.
 */
const weekKey = w => {
  const created = w.createdAt && typeof w.createdAt.toDate === 'function' ? w.createdAt.toDate() : null;
  return keyFromLabel(w.label, created || new Date())
    || w.startDate
    || (created ? ymd(mondayOf(created)) : '9999-99-99');
};
const byWeek = (a, b) => weekKey(a).localeCompare(weekKey(b)) || (tsValue(a.createdAt) - tsValue(b.createdAt));

/**
 * 예: "12월1주 (1130~1206)"
 * 주는 월요일~일요일입니다. 몇 월 몇째 주인지는 그 주의 목요일 기준으로 정합니다.
 * 그래서 11/30~12/6 주는 목요일(12/3)이 12월이라 "12월1주"가 됩니다.
 */
function suggestWeekLabel(d = new Date()) {
  const mon = mondayOf(d);
  const addDays = n => new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + n);
  const thu = addDays(3);
  const sun = addDays(6);
  const mmdd = x => String(x.getMonth() + 1).padStart(2, '0') + String(x.getDate()).padStart(2, '0');
  return `${thu.getMonth() + 1}월${Math.ceil(thu.getDate() / 7)}주 (${mmdd(mon)}~${mmdd(sun)})`;
}

function formatDate(t) {
  if (!t || typeof t.toDate !== 'function') return '';
  const d = t.toDate();
  return `${d.getMonth() + 1}.${d.getDate()}`;
}

function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.getRandomValues(new Uint32Array(6)), n => chars[n % chars.length]).join('');
}

let toastTimer;
function toast(msg) {
  $toast.textContent = msg;
  $toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove('show'), 2400);
}

function errMsg(err) {
  if (err?.code === 'permission-denied') return '권한이 없어요.';
  if (err?.code === 'unavailable') return '오프라인이에요. 연결되면 다시 시도해 주세요.';
  if (err?.code === 'auth/popup-closed-by-user') return '로그인이 취소됐어요.';
  return err?.message || '문제가 생겼어요.';
}

function onErr(err) {
  console.error(err);
  toast(errMsg(err));
}

function setHeader(title, backHash) {
  $title.textContent = title;
  $back.hidden = !backHash;
  $back.onclick = backHash ? () => { location.hash = backHash; } : null;
}

/**
 * 폼 다이얼로그를 띄웁니다.
 * onSubmit(formData, action)이 false를 반환하면 닫지 않습니다.
 */
function openDialog(html, onSubmit) {
  $dialog.innerHTML = `<form method="dialog" class="dlg-form">${html}</form>`;
  const form = $dialog.querySelector('form');
  // 취소는 type="button"이라 엔터(암묵적 제출)에 걸리지 않습니다.
  form.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => $dialog.close()));
  form.addEventListener('submit', async e => {
    const action = e.submitter?.value;
    e.preventDefault();
    try {
      const keepOpen = (await onSubmit(new FormData(form), action)) === false;
      if (!keepOpen) $dialog.close();
    } catch (err) {
      onErr(err);
    }
  });
  $dialog.showModal();
  form.querySelector('input[type=text], input:not([type])')?.select();
}

const dlgActions = (okLabel, danger = false) => `
  <div class="dlg-actions">
    <button type="button" data-close class="btn">취소</button>
    <button type="submit" value="ok" class="btn ${danger ? 'danger' : 'primary'}">${okLabel}</button>
  </div>`;

/* ───────────────── 데이터 헬퍼 ───────────────── */

const roomRef = rid => doc(db, 'rooms', rid);
const weeksCol = rid => collection(db, 'rooms', rid, 'weeks');
const itemsCol = (rid, wid) => collection(db, 'rooms', rid, 'weeks', wid, 'items');

function itemsQuery(rid, wid, scope) {
  const col = itemsCol(rid, wid);
  return scope === 'shared'
    ? query(col, where('scope', '==', 'shared'))
    : query(col, where('scope', '==', 'personal'), where('ownerUid', '==', user.uid));
}

/**
 * 물품 순서 값. 작을수록 위입니다. 새 물품은 지금 시각이라 맨 아래로 갑니다.
 * 한 번에 여러 개를 넣을 때 순서가 유지되도록 아주 작은 값을 더합니다.
 * order가 없는 예전 물품은 만든 시각을 순서로 씁니다.
 */
let orderSeq = 0;
const nextOrder = () => Date.now() + (++orderSeq % 1000) / 1000;
const orderOf = i => (typeof i.order === 'number' ? i.order : tsValue(i.createdAt));
const byOrder = (a, b) => orderOf(a) - orderOf(b);

function newItem(name, category, scope) {
  return {
    name, category, scope,
    order: nextOrder(),
    ownerUid: user.uid,
    ownerName: myName(),
    checked: false,
    checkedByName: '',
    assigneeUid: '',
    assigneeName: '',
    createdAt: serverTimestamp()
  };
}

function memberData(code) {
  return {
    name: myName(),
    photo: user.photoURL || '',
    code,
    joinedAt: serverTimestamp()
  };
}

async function fetchItems(rid, wid, scope) {
  const snap = await getDocs(itemsQuery(rid, wid, scope));
  return snap.docs.map(d => d.data());
}

/** 같은 방에서 wid 바로 이전(날짜가 앞선) 주차를 찾습니다. wid가 없으면 가장 마지막 주차. */
async function findPrevWeek(rid, wid) {
  const snap = await getDocs(weeksCol(rid));
  const weeks = snap.docs.map(snapData).sort(byWeek);
  if (!wid) return weeks[weeks.length - 1] || null;
  const idx = weeks.findIndex(w => w.id === wid);
  return idx > 0 ? weeks[idx - 1] : null;
}

/** batch에 항목들을 추가합니다. src: 'prev' | 'preset' */
async function addSourceItems(batch, rid, wid, src, prevWid, scopes) {
  const add = (name, category, scope) =>
    batch.set(doc(itemsCol(rid, wid)), newItem(name, category, scope));
  let count = 0;

  for (const scope of scopes) {
    if (src === 'preset') {
      PRESET[scope].forEach(([cat, name]) => { add(name, cat, scope); count++; });
    } else if (src === 'prev' && prevWid) {
      const items = (await fetchItems(rid, prevWid, scope)).sort(byOrder);
      items.forEach(i => { add(i.name, i.category, scope); count++; });
    }
  }
  return count;
}

/* ───────────────── 라우터 ───────────────── */

function route() {
  clearSubs();
  $app.onclick = $app.onchange = $app.onsubmit = null;
  if (!user) return renderLogin();

  const [a, rid, b, wid] = location.hash.replace(/^#\/?/, '').split('/');
  if (a === 'room' && rid && b === 'week' && wid) return renderWeek(rid, wid);
  if (a === 'room' && rid) return renderRoom(rid);
  return renderHome();
}

window.addEventListener('hashchange', route);

onAuthStateChanged(auth, u => {
  user = u;
  $userBtn.hidden = !u;
  if (u) $userPhoto.src = u.photoURL || 'icon.svg';
  route();
});

$userBtn.addEventListener('click', () => {
  openDialog(`
    <h2>계정</h2>
    <p class="muted">${esc(myName())}<br>${esc(user.email || '')}</p>
    ${dlgActions('로그아웃', true)}`,
  async () => {
    await signOut(auth);
    location.hash = '#/';
  });
});

/* ───────────────── 화면: 로그인 ───────────────── */

function renderLogin() {
  setHeader('시즌방 짐 체크', null);
  $app.innerHTML = `
    <section class="view login">
      <div class="hero">
        <div class="hero-icon">🏂</div>
        <h2>매주 챙길 짐,<br>이제 까먹지 말자</h2>
        <p class="muted">내 물품은 나만, 공용 물품은 시즌방 메이트와 함께.</p>
      </div>
      <button type="button" class="btn primary block" data-act="login">Google로 시작하기</button>
    </section>`;

  $app.onclick = async e => {
    if (!e.target.closest('[data-act=login]')) return;
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (err) {
      onErr(err);
    }
  };
}

/* ───────────────── 화면: 내 방 목록 ───────────────── */

function renderHome() {
  setHeader('내 시즌방', null);
  $app.innerHTML = `
    <section class="view">
      <div class="list" id="roomList"><p class="empty">불러오는 중…</p></div>
      <div class="actions">
        <button type="button" class="btn primary" data-act="create-room">+ 방 만들기</button>
        <button type="button" class="btn" data-act="join-room">초대코드로 참여</button>
      </div>
    </section>`;

  const $list = document.getElementById('roomList');

  unsubs.push(onSnapshot(doc(db, 'users', user.uid), snap => {
    const rooms = Object.entries(snap.data()?.rooms || {});
    $list.innerHTML = rooms.length
      ? rooms.map(([id, name]) => `
          <a class="card" href="#/room/${esc(id)}">
            <span class="card-title">${esc(name)}</span>
            <span class="chev">›</span>
          </a>`).join('')
      : `<p class="empty">아직 방이 없어요.<br>방을 만들거나 초대코드로 참여하세요.</p>`;
  }, onErr));

  $app.onclick = e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'create-room') {
      openDialog(`
        <h2>방 만들기</h2>
        <label class="field"><span>방 이름</span>
          <input type="text" name="name" placeholder="예: 휘닉스 시즌방" required maxlength="30">
        </label>
        ${dlgActions('만들기')}`,
      async fd => {
        const rid = await createRoom(fd.get('name').trim());
        location.hash = `#/room/${rid}`;
      });
    }
    if (act === 'join-room') {
      openDialog(`
        <h2>초대코드로 참여</h2>
        <label class="field"><span>초대코드 6자리</span>
          <input type="text" name="code" required minlength="6" maxlength="6"
                 autocapitalize="characters" autocomplete="off" class="code-input">
        </label>
        ${dlgActions('참여')}`,
      async fd => {
        const rid = await joinRoom(fd.get('code'));
        location.hash = `#/room/${rid}`;
      });
    }
  };
}

async function createRoom(name) {
  // 초대코드가 겹치면 규칙에서 거부되므로 몇 번 재시도합니다.
  for (let i = 0; i < 3; i++) {
    const code = genCode();
    const ref = doc(collection(db, 'rooms'));
    const batch = writeBatch(db);
    batch.set(ref, { name, inviteCode: code, ownerUid: user.uid, createdAt: serverTimestamp() });
    batch.set(doc(db, 'invites', code), { roomId: ref.id });
    batch.set(doc(ref, 'members', user.uid), memberData(code));
    batch.set(doc(db, 'users', user.uid), { rooms: { [ref.id]: name } }, { merge: true });
    try {
      await batch.commit();
      return ref.id;
    } catch (err) {
      if (err.code !== 'permission-denied' || i === 2) throw err;
    }
  }
}

async function joinRoom(rawCode) {
  const code = rawCode.trim().toUpperCase();
  const inv = await getDoc(doc(db, 'invites', code));
  if (!inv.exists()) throw new Error('초대코드를 찾을 수 없어요.');

  const rid = inv.data().roomId;
  await setDoc(doc(db, 'rooms', rid, 'members', user.uid), memberData(code));
  const room = await getDoc(roomRef(rid));
  await setDoc(doc(db, 'users', user.uid), { rooms: { [rid]: room.data().name } }, { merge: true });
  toast(`'${room.data().name}'에 참여했어요.`);
  return rid;
}

/* ───────────────── 화면: 방 (주차 목록) ───────────────── */

function renderRoom(rid) {
  setHeader('', '#/');
  $app.innerHTML = `
    <section class="view">
      <div class="room-info">
        <div class="members" id="members"></div>
        <button type="button" class="code-chip" data-act="copy-code">
          초대코드 <b id="inviteCode">······</b>
        </button>
      </div>
      <div class="list" id="weekList"><p class="empty">불러오는 중…</p></div>
      <div class="actions">
        <button type="button" class="btn primary" data-act="new-week">+ 새 주차</button>
        <button type="button" class="btn" data-act="bulk-weeks">📅 여러 주 한번에</button>
      </div>
      <div class="footer-links">
        <button type="button" class="link-btn danger" data-act="leave-room">방 나가기</button>
      </div>
    </section>`;

  let room = null;
  let weeks = [];

  unsubs.push(onSnapshot(roomRef(rid), snap => {
    if (!snap.exists()) return;
    room = snap.data();
    $title.textContent = room.name;
    document.getElementById('inviteCode').textContent = room.inviteCode;
  }, err => {
    onErr(err);
    location.hash = '#/';
  }));

  unsubs.push(onSnapshot(collection(db, 'rooms', rid, 'members'), snap => {
    document.getElementById('members').innerHTML = snap.docs.map(d => {
      const m = d.data();
      return m.photo
        ? `<img class="avatar" src="${esc(m.photo)}" alt="${esc(m.name)}" title="${esc(m.name)}" referrerpolicy="no-referrer">`
        : `<span class="avatar" title="${esc(m.name)}">${esc((m.name || '?').slice(0, 1))}</span>`;
    }).join('');
  }, onErr));

  unsubs.push(onSnapshot(weeksCol(rid), snap => {
    // 최신(날짜가 늦은) 주차가 맨 위
    weeks = snap.docs.map(snapData).sort((a, b) => byWeek(b, a));
    const now = thisWeekKey();
    document.getElementById('weekList').innerHTML = weeks.length
      ? weeks.map(w => `
          <a class="card ${weekKey(w) === now ? 'current' : ''}" href="#/room/${esc(rid)}/week/${esc(w.id)}">
            <span class="card-title">${esc(w.label)}
              ${weekKey(w) === now ? '<span class="badge">이번 주</span>' : ''}</span>
            <span class="card-meta">${formatDate(w.createdAt)}·${esc(w.createdByName || '')}</span>
            <span class="chev">›</span>
          </a>`).join('')
      : `<p class="empty">아직 주차가 없어요.<br>첫 주차를 만들어 보세요.</p>`;
    $app.querySelector('.card.current')?.scrollIntoView({ block: 'center' });
  }, onErr));

  $app.onclick = async e => {
    const act = e.target.closest('[data-act]')?.dataset.act;

    if (act === 'copy-code' && room) {
      try {
        await navigator.clipboard.writeText(room.inviteCode);
        toast('초대코드를 복사했어요.');
      } catch {
        toast(`초대코드: ${room.inviteCode}`);
      }
    }

    if (act === 'bulk-weeks') {
      const have = new Set(weeks.map(weekKey));
      const mon = mondayOf(new Date());
      const options = Array.from({ length: 16 }, (_, i) => {
        const m = addWeeks(mon, i);
        return { i, key: ymd(m), label: suggestWeekLabel(m) };
      });
      openDialog(`
        <h2>여러 주 한번에 만들기</h2>
        <p class="muted">이번 주부터 고른 주까지 빈 목록으로 만들어요. 이미 있는 주는 건너뛰어요.</p>
        <label class="field"><span>어디까지</span>
          <select name="until">
            ${options.map(o => `<option value="${o.i}" ${o.i === 6 ? 'selected' : ''}>
              ${esc(o.label)}${have.has(o.key) ? ' · 있음' : ''}</option>`).join('')}
          </select>
        </label>
        ${dlgActions('만들기')}`,
      fd => {
        const until = Number(fd.get('until'));
        const todo = options.filter(o => o.i <= until && !have.has(o.key));
        if (!todo.length) { toast('새로 만들 주차가 없어요.'); return; }
        const batch = writeBatch(db);
        todo.forEach(o => batch.set(doc(weeksCol(rid)), weekData(o.label, o.key)));
        batch.commit().catch(onErr);
        toast(`${todo.length}개 주차를 만들었어요.`);
      });
    }

    if (act === 'new-week') {
      const prev = weeks[0];
      openDialog(`
        <h2>새 주차</h2>
        <label class="field"><span>이름</span>
          <input type="text" name="label" value="${esc(suggestWeekLabel())}" required maxlength="30">
        </label>
        <fieldset class="radios">
          <legend>목록 시작 방법</legend>
          <label><input type="radio" name="src" value="empty" checked> 빈 목록</label>
          ${prev ? `<label><input type="radio" name="src" value="prev">
                      지난 주차(${esc(prev.label)}) 목록 복사</label>` : ''}
          <label><input type="radio" name="src" value="preset">
            스노보드 기본 세트</label>
        </fieldset>
        <p class="hint">내 물품과 공용 물품을 함께 채워요. 다른 메이트의 개인 물품은 각자 가져올 수 있어요.</p>
        ${dlgActions('만들기')}`,
      async fd => {
        const wid = await createWeek(rid, fd.get('label').trim(), fd.get('src'), prev?.id);
        location.hash = `#/room/${rid}/week/${wid}`;
      });
    }

    if (act === 'leave-room') {
      if (!confirm('이 방에서 나갈까요? 초대코드로 다시 참여할 수 있어요.')) return;
      try {
        await deleteDoc(doc(db, 'rooms', rid, 'members', user.uid));
        await updateDoc(doc(db, 'users', user.uid), { [`rooms.${rid}`]: deleteField() });
        location.hash = '#/';
      } catch (err) {
        onErr(err);
      }
    }
  };
}

function weekData(label, startDate) {
  return {
    label,
    startDate,
    createdAt: serverTimestamp(),
    createdBy: user.uid,
    createdByName: myName()
  };
}

async function createWeek(rid, label, src, prevWid) {
  const weekRef = doc(weeksCol(rid));
  const batch = writeBatch(db);
  batch.set(weekRef, weekData(label, keyFromLabel(label) || thisWeekKey()));
  await addSourceItems(batch, rid, weekRef.id, src, prevWid, ['personal', 'shared']);
  // 오프라인에서도 바로 이동할 수 있게 commit을 기다리지 않습니다.
  batch.commit().catch(onErr);
  return weekRef.id;
}

/* ───────────────── 화면: 주차 상세 ───────────────── */

function renderWeek(rid, wid) {
  setHeader('', `#/room/${rid}`);
  const tab = sessionStorage.getItem('tab') || 'personal';

  $app.innerHTML = `
    <section class="view week" data-tab="${tab}">
      <button type="button" class="btn block carry-btn" data-act="carry">↩️ 지난주에 못 챙긴 물품 불러오기</button>
      <div class="tabs" role="tablist">
        ${['personal', 'shared'].map(s => `
          <button type="button" role="tab" data-act="tab" data-tab="${s}">
            ${SCOPE_LABEL[s]} <span class="count" id="cnt-${s}"></span>
          </button>`).join('')}
      </div>

      <div class="cols">
        ${['personal', 'shared'].map(s => `
          <div class="col" data-scope="${s}">
            <h2 class="col-title">${SCOPE_LABEL[s]}</h2>
            <div class="progress">
              <div class="bar"><i id="bar-${s}"></i></div>
              <span id="prog-${s}"></span>
            </div>
            <div class="groups" id="list-${s}"><p class="empty">불러오는 중…</p></div>
            <div class="col-actions">
              <button type="button" class="link-btn danger" data-act="clear-all" data-scope="${s}"
                      id="clear-all-${s}" disabled>🗑️ 목록 전체 비우기</button>
            </div>
            <form class="add-form" data-scope="${s}">
              <select name="category" aria-label="카테고리">
                ${CATEGORIES.map(c => `<option>${c}</option>`).join('')}
              </select>
              <input type="text" name="name" placeholder="${SCOPE_LABEL[s]} 추가"
                     autocomplete="off" maxlength="50" required enterkeyhint="done">
              <button type="submit" class="btn primary">추가</button>
            </form>
          </div>`).join('')}
      </div>

      <div class="footer-links">
        <button type="button" class="btn" data-act="rename-week">✏️ 주차 이름 변경</button>
        <button type="button" class="btn danger-line" data-act="delete-week">🗑️ 주차 삭제</button>
      </div>
    </section>`;

  const $view = $app.querySelector('.week');
  const state = { personal: null, shared: null };
  let week = null;

  unsubs.push(onSnapshot(doc(weeksCol(rid), wid), snap => {
    if (!snap.exists()) {
      if (!snap.metadata.fromCache) {
        toast('삭제된 주차예요.');
        location.hash = `#/room/${rid}`;
      }
      return;
    }
    week = snap.data();
    $title.textContent = week.label;
  }, onErr));

  // 드래그로 옮긴 물품 저장: 순서 값과(카테고리를 넘어갔으면) 카테고리를 바꿉니다.
  const moveItem = (id, data) => updateDoc(itemRef(id), data).catch(onErr);

  for (const scope of ['personal', 'shared']) {
    unsubs.push(onSnapshot(itemsQuery(rid, wid, scope), snap => {
      state[scope] = snap.docs.map(snapData);
      renderItems(scope, state[scope], moveItem);
    }, onErr));
  }

  const itemRef = id => doc(itemsCol(rid, wid), id);
  const findItem = id => [...(state.personal || []), ...(state.shared || [])].find(i => i.id === id);

  $app.onchange = e => {
    if (e.target.dataset.act !== 'toggle') return;
    const id = e.target.closest('[data-id]').dataset.id;
    const checked = e.target.checked;
    updateDoc(itemRef(id), { checked, checkedByName: checked ? myName() : '' }).catch(onErr);
  };

  $app.onsubmit = e => {
    const form = e.target.closest('.add-form');
    if (!form) return;
    e.preventDefault();
    const input = form.elements.name;
    const name = input.value.trim();
    if (!name) return;
    setDoc(doc(itemsCol(rid, wid)), newItem(name, form.elements.category.value, form.dataset.scope))
      .catch(onErr);
    input.value = '';
    input.focus();
  };

  $app.onclick = async e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const id = btn.closest('[data-id]')?.dataset.id;

    switch (act) {
      case 'tab':
        $view.dataset.tab = btn.dataset.tab;
        sessionStorage.setItem('tab', btn.dataset.tab);
        break;

      case 'assign':
        updateDoc(itemRef(id), { assigneeUid: user.uid, assigneeName: myName() }).catch(onErr);
        break;

      case 'unassign':
        updateDoc(itemRef(id), { assigneeUid: '', assigneeName: '' }).catch(onErr);
        break;

      case 'delete': {
        const item = findItem(id);
        if (item && confirm(`'${item.name}' 항목을 삭제할까요?`)) {
          deleteDoc(itemRef(id)).catch(onErr);
        }
        break;
      }

      case 'import': {
        const src = btn.dataset.src;
        try {
          let prevWid = null;
          if (src === 'prev') {
            const prev = await findPrevWeek(rid, wid);
            if (!prev) return toast('이전 주차가 없어요.');
            prevWid = prev.id;
          }
          const batch = writeBatch(db);
          const count = await addSourceItems(batch, rid, wid, src, prevWid, ['personal']);
          if (!count) return toast('가져올 항목이 없어요.');
          batch.commit().catch(onErr);
          toast(`${count}개 항목을 추가했어요.`);
        } catch (err) {
          onErr(err);
        }
        break;
      }

      case 'carry': {
        // 바로 이전 주차에서 체크 안 된 항목만 가져옵니다. 이미 같은 이름·카테고리가 있으면 건너뜁니다.
        btn.disabled = true;
        try {
          const prev = await findPrevWeek(rid, wid);
          if (!prev) return toast('이전 주차가 없어요.');
          const batch = writeBatch(db);
          let added = 0, skipped = 0;
          for (const scope of ['personal', 'shared']) {
            const have = new Set((state[scope] || []).map(i => `${i.category}|${i.name}`));
            const left = (await fetchItems(rid, prev.id, scope)).filter(i => !i.checked).sort(byOrder);
            for (const i of left) {
              const key = `${i.category}|${i.name}`;
              if (have.has(key)) { skipped++; continue; }
              have.add(key);
              batch.set(doc(itemsCol(rid, wid)), newItem(i.name, i.category, scope));
              added++;
            }
          }
          if (!added) {
            return toast(skipped
              ? `${prev.label}에서 못 챙긴 물품은 이미 모두 들어와 있어요.`
              : `${prev.label}에서 못 챙긴 물품이 없어요. 👍`);
          }
          batch.commit().catch(onErr);
          toast(`${prev.label}에서 ${added}개를 불러왔어요.${skipped ? ` (이미 있는 ${skipped}개 제외)` : ''}`);
        } catch (err) {
          onErr(err);
        } finally {
          btn.disabled = false;
        }
        break;
      }

      case 'clear-all': {
        const scope = btn.dataset.scope;
        const targets = state[scope] || [];
        if (!targets.length) return toast('지울 물품이 없어요.');
        openDialog(`
          <h2>목록 전체 비우기</h2>
          <p>${SCOPE_LABEL[scope]} ${targets.length}개를 모두 삭제할까요?<br>
             <span class="muted">${scope === 'shared' ? '공용 물품이라 메이트 화면에서도 같이 사라져요. ' : ''}되돌릴 수 없어요.</span></p>
          ${dlgActions('모두 삭제', true)}`,
        () => {
          const batch = writeBatch(db);
          targets.forEach(i => batch.delete(itemRef(i.id)));
          batch.commit().catch(onErr);
          toast(`${targets.length}개 항목을 삭제했어요.`);
        });
        break;
      }

      case 'rename-week':
        openDialog(`
          <h2>주차 이름 변경</h2>
          <label class="field"><span>이름</span>
            <input type="text" name="label" value="${esc(week?.label || '')}" required maxlength="30">
          </label>
          ${dlgActions('저장')}`,
        fd => {
          updateDoc(doc(weeksCol(rid), wid), { label: fd.get('label').trim() }).catch(onErr);
        });
        break;

      case 'delete-week':
        openDialog(`
          <h2>주차 삭제</h2>
          <p>'${esc(week?.label || '')}' 주차와 체크리스트를 모두 삭제할까요?<br>
             <span class="muted">되돌릴 수 없어요.</span></p>
          ${dlgActions('삭제', true)}`,
        () => {
          const batch = writeBatch(db);
          [...(state.personal || []), ...(state.shared || [])]
            .forEach(i => batch.delete(itemRef(i.id)));
          batch.delete(doc(weeksCol(rid), wid));
          batch.commit().catch(onErr);
          location.hash = `#/room/${rid}`;
        });
        break;
    }
  };
}

// 드래그 중에 메이트의 변경이 들어오면 화면을 다시 그리지 않고 기다렸다가, 놓은 뒤에 그립니다.
let dragging = false;
const pendingRender = new Map();

function renderItems(scope, items, onMove) {
  if (dragging) { pendingRender.set(scope, [items, onMove]); return; }
  const total = items.length;
  const done = items.filter(i => i.checked).length;
  const pct = total ? Math.round((done / total) * 100) : 0;

  document.getElementById(`cnt-${scope}`).textContent = total ? `${done}/${total}` : '';
  document.getElementById(`prog-${scope}`).textContent = total ? `${done} / ${total} 챙김` : '';
  const bar = document.getElementById(`bar-${scope}`);
  bar.style.width = `${pct}%`;
  bar.classList.toggle('complete', total > 0 && done === total);

  const $list = document.getElementById(`list-${scope}`);
  const $clear = document.getElementById(`clear-all-${scope}`);
  $clear.disabled = !total;
  $clear.textContent = total ? `🗑️ 목록 전체 비우기 (${total})` : '🗑️ 목록 전체 비우기';

  if (!total) {
    $list.innerHTML = scope === 'personal'
      ? `<div class="empty">
           <p>이번 주 내 물품이 비어 있어요.</p>
           <div class="empty-actions">
             <button type="button" class="btn small" data-act="import" data-src="prev">지난 주차에서 가져오기</button>
             <button type="button" class="btn small" data-act="import" data-src="preset">기본 세트 채우기</button>
           </div>
         </div>`
      : `<p class="empty">공용 물품이 없어요.<br>아래에서 추가해 보세요.</p>`;
    return;
  }

  const groups = new Map(CATEGORIES.map(c => [c, []]));
  items.forEach(i => (groups.get(i.category) || groups.get('기타')).push(i));

  $list.innerHTML = [...groups].filter(([, list]) => list.length).map(([cat, list]) => {
    // 체크 안 한 물품이 위, 그 안에서는 드래그로 정한 순서
    list.sort((a, b) => (a.checked - b.checked) || byOrder(a, b));
    const catDone = list.filter(i => i.checked).length;
    return `
      <div class="group ${catDone === list.length ? 'all-done' : ''}">
        <h3 class="group-title">${esc(cat)} <span>${catDone}/${list.length}</span></h3>
        <ul data-cat="${esc(cat)}">${list.map(i => itemHtml(i, scope)).join('')}</ul>
      </div>`;
  }).join('');

  // ☰ 손잡이로 드래그. 같은 구역(내 물품/공용 물품) 안에서는 다른 카테고리로도 옮길 수 있습니다.
  $list.querySelectorAll('ul[data-cat]').forEach(ul => {
    Sortable.create(ul, {
      group: `items-${scope}`,
      handle: '.handle',
      animation: 150,
      ghostClass: 'drag-ghost',
      chosenClass: 'drag-chosen',
      onStart: () => { dragging = true; },
      onEnd: evt => {
        dragging = false;
        const el = evt.item;
        const moved = evt.from !== evt.to || evt.oldIndex !== evt.newIndex;
        if (moved) {
          const num = n => (n ? Number(n.dataset.order) : null);
          const prev = num(el.previousElementSibling);
          const next = num(el.nextElementSibling);
          const order = prev != null && next != null ? (prev + next) / 2
            : prev != null ? prev + 1
            : next != null ? next - 1
            : Date.now();
          const data = { order };
          const cat = evt.to.dataset.cat;
          if (cat !== el.dataset.cat) data.category = cat;
          onMove(el.dataset.id, data);
        }
        // 기다리던 화면 갱신 처리 (저장 결과도 곧 스냅샷으로 다시 들어옵니다)
        for (const [s, args] of pendingRender) { pendingRender.delete(s); renderItems(s, ...args); }
      }
    });
  });
}

function itemHtml(i, scope) {
  let extra = '';
  if (scope === 'shared') {
    if (!i.assigneeUid) {
      extra = `<button type="button" class="assign" data-act="assign">내가 챙길게</button>`;
    } else if (i.assigneeUid === user.uid) {
      extra = `<button type="button" class="assign mine" data-act="unassign" title="취소하려면 누르세요">내가 챙김</button>`;
    } else {
      extra = `<span class="assign other">${esc(i.assigneeName)}</span>`;
    }
  }
  return `
    <li class="item ${i.checked ? 'done' : ''}" data-id="${esc(i.id)}"
        data-order="${orderOf(i)}" data-cat="${esc(i.category)}">
      <label class="check">
        <input type="checkbox" data-act="toggle" ${i.checked ? 'checked' : ''}>
        <span class="box" aria-hidden="true"></span>
        <span class="name">${esc(i.name)}</span>
      </label>
      ${extra}
      <span class="item-tools">
        <button type="button" class="del" data-act="delete" aria-label="${esc(i.name)} 삭제">×</button>
        <span class="handle" aria-label="끌어서 순서 바꾸기" title="끌어서 순서 바꾸기">☰</span>
      </span>
    </li>`;
}
