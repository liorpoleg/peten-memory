(() => {
  'use strict';

  const TRAINEES = window.TRAINEES || [];
  const byId = new Map(TRAINEES.map(t => [t.id, t]));
  const complete = TRAINEES.filter(t => !t.incomplete);

  const AVATAR_COLORS = ['#0f766e', '#b45309', '#7c3aed', '#be185d', '#0369a1', '#15803d', '#c2410c', '#4338ca'];
  const MODE_KEY = 'patan_v_mode';

  const MODES = [
    { key: 'quick', label: 'מהיר', pool: () => sample(complete, 8) },
    { key: 'medium', label: 'בינוני', pool: () => sample(complete, 12) },
    { key: 'all', label: 'כל החניכים', pool: () => complete.slice() },
  ];
  if (complete.length < TRAINEES.length) {
    MODES.push({ key: 'everyone', label: 'כולל חסרי פרטים', pool: () => TRAINEES.slice() });
  }
  const modeSize = m => ({ quick: Math.min(8, complete.length), medium: Math.min(12, complete.length), all: complete.length, everyone: TRAINEES.length }[m.key]);

  // ── State ─────────────────────────────────────────────
  let mode = MODES.find(m => m.key === localStorage.getItem(MODE_KEY)) || MODES[1];
  let deck = [];
  let first = null;
  let lock = false;
  let matches = 0;
  let attempts = 0;
  let seconds = 0;
  let timerId = null;
  let unlocked = [];          // trainee ids in the order they were matched
  let slideList = [];
  let slideIndex = 0;

  const $ = id => document.getElementById(id);
  const board = $('board');

  // ── Helpers ───────────────────────────────────────────
  function sample(arr, n) { return shuffle(arr).slice(0, Math.min(n, arr.length)); }
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function initials(name) {
    const parts = name.replace(/['"׳״]/g, '').trim().split(/\s+/);
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).trim();
  }
  function color(t) { return AVATAR_COLORS[(t.id - 1) % AVATAR_COLORS.length]; }
  function fmtTime(s) { return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
  function accuracy() { return attempts ? Math.round((matches / attempts) * 100) + '%' : '—'; }

  function photoHtml(t, cls = 'initials') {
    return t.photo
      ? `<img src="${esc(t.photo)}" alt="${esc(t.name)}" loading="lazy" />`
      : `<div class="${cls}" style="background:${color(t)}">${esc(initials(t.name))}</div>`;
  }

  let toastT;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => el.classList.remove('show'), 2400);
  }

  const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const ICON_PIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
  const ICON_CAKE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21h16M5 21v-7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7M5 16c2 1.5 3.5 1.5 5 0s3.5-1.5 5 0 3.5 1.5 4 0M12 12V8M12 5.5c-.8-.8-.8-1.7 0-2.5.8.8.8 1.7 0 2.5z"/></svg>';
  const ICON_INFO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>';

  // ── Mode selector ─────────────────────────────────────
  function renderModes() {
    $('modeSeg').innerHTML = MODES.map(m =>
      `<button data-mode="${m.key}" aria-pressed="${m === mode}">${m.label}<span class="count">${modeSize(m)}</span></button>`
    ).join('');
  }
  $('modeSeg').addEventListener('click', e => {
    const b = e.target.closest('button[data-mode]');
    if (!b) return;
    mode = MODES.find(m => m.key === b.dataset.mode);
    localStorage.setItem(MODE_KEY, mode.key);
    renderModes();
    newGame();
  });

  // ── Game ──────────────────────────────────────────────
  function newGame() {
    const pool = mode.pool();
    deck = shuffle(pool.flatMap(t => [
      { id: t.id, kind: 'name' },
      { id: t.id, kind: 'photo' },
    ]));
    first = null;
    lock = false;
    matches = 0;
    attempts = 0;
    unlocked = [];
    stopTimer();
    seconds = 0;
    $('timerVal').textContent = '00:00';
    renderBoard();
    updateHud();
  }

  function renderBoard() {
    board.classList.toggle('dense', deck.length > 30);
    board.innerHTML = deck.map((c, i) => {
      const t = byId.get(c.id);
      const front = c.kind === 'name'
        ? `<div class="face front name"><div class="ghost">${esc(initials(t.name))}</div><div class="nm">${esc(t.name)}</div><span class="check">${ICON_CHECK}</span></div>`
        : `<div class="face front photo">${photoHtml(t)}<div class="caption">${esc(t.name)}</div><span class="check">${ICON_CHECK}</span></div>`;
      return `
        <button class="card" data-i="${i}" aria-label="קלף ${c.kind === 'name' ? 'שם' : 'תמונה'}">
          <div class="card-inner">
            <div class="face back"><img src="assets/logo.png" alt="" /><span class="kind">${c.kind === 'name' ? 'שם' : 'תמונה'}</span></div>
            ${front}
          </div>
        </button>`;
    }).join('');
  }

  board.addEventListener('click', e => {
    const el = e.target.closest('.card');
    if (!el) return;
    const card = deck[+el.dataset.i];

    if (el.classList.contains('matched')) { openProfile(card.id, unlocked); return; }
    if (lock || el.classList.contains('flipped')) return;

    if (!timerId && matches < deck.length / 2) startTimer();
    el.classList.add('flipped');

    if (!first) { first = { el, card }; return; }

    const second = { el, card };
    attempts++;

    if (first.card.id === second.card.id) {
      [first.el, second.el].forEach(x => { x.classList.remove('flipped'); x.classList.add('matched'); });
      matches++;
      unlocked.push(card.id);
      first = null;
      updateHud();
      const done = matches === deck.length / 2;
      if (done) stopTimer();
      setTimeout(() => openProfile(card.id, unlocked, done), 550);
    } else {
      lock = true;
      updateHud();
      const pair = [first.el, second.el];
      setTimeout(() => pair.forEach(x => x.classList.add('wrong')), 420);
      setTimeout(() => {
        pair.forEach(x => x.classList.remove('flipped', 'wrong'));
        first = null;
        lock = false;
      }, 1150);
    }
  });

  function updateHud() {
    $('matchesVal').textContent = `${matches}/${deck.length / 2}`;
    $('attemptsVal').textContent = attempts;
    $('accuracyVal').textContent = accuracy();
  }
  function startTimer() {
    stopTimer();
    timerId = setInterval(() => { seconds++; $('timerVal').textContent = fmtTime(seconds); }, 1000);
  }
  function stopTimer() { clearInterval(timerId); timerId = null; }

  // ── Profile / slideshow ───────────────────────────────
  let winPending = false;

  function openProfile(id, list, showWinAfter = false) {
    slideList = list && list.length ? list.slice() : TRAINEES.map(t => t.id);
    slideIndex = Math.max(0, slideList.indexOf(id));
    winPending = showWinAfter;
    renderSlide();
    open('profileOverlay');
  }

  function renderSlide() {
    const t = byId.get(slideList[slideIndex]);
    if (!t) return;
    $('profile').classList.toggle('incomplete', !!t.incomplete);
    $('pPhoto').innerHTML = photoHtml(t) + `<span class="num">${slideIndex + 1} / ${slideList.length}</span>`;
    $('pName').textContent = t.name;

    const meta = [];
    if (t.city) meta.push(`<span>${ICON_PIN}${esc(t.city)}</span>`);
    if (t.bday) meta.push(`<span>${ICON_CAKE}${esc(t.bday)}</span>`);
    if (t.incomplete) meta.push(`<span>${ICON_INFO}טרם מילא שאלון</span>`);
    $('pMeta').innerHTML = meta.join('');

    $('pTags').innerHTML = (t.tags || []).map(x => `<span class="tag">${esc(x)}</span>`).join('');
    $('pFacts').innerHTML = (t.facts || []).map(f => `<li>${esc(f)}</li>`).join('');

    const ofWhat = slideList.length === TRAINEES.length ? 'חניכים' : 'שנפתחו';
    $('pCounter').textContent = `${slideIndex + 1} מתוך ${slideList.length} ${ofWhat}`;
    const multi = slideList.length > 1;
    $('prevBtn').disabled = $('nextBtn').disabled = !multi;
    $('prevBtn').style.visibility = $('nextBtn').style.visibility = multi ? '' : 'hidden';
  }

  function step(d) {
    if (slideList.length < 2) return;
    slideIndex = (slideIndex + d + slideList.length) % slideList.length;
    renderSlide();
  }

  function closeProfile() {
    close('profileOverlay');
    if (winPending) { winPending = false; showWin(); }
  }

  $('prevBtn').addEventListener('click', () => step(-1));
  $('nextBtn').addEventListener('click', () => step(1));
  $('closeProfile').addEventListener('click', closeProfile);
  $('galleryBtn').addEventListener('click', () => openProfile(TRAINEES[0].id, null));

  // ── Win ───────────────────────────────────────────────
  function showWin() {
    $('winSub').textContent = `התאמתם את כל ${deck.length / 2} החניכים`;
    $('winTime').textContent = fmtTime(seconds);
    $('winAttempts').textContent = attempts;
    $('winAcc').textContent = accuracy();
    open('winOverlay');
  }
  $('winAgain').addEventListener('click', () => { close('winOverlay'); newGame(); });
  $('winGallery').addEventListener('click', () => { close('winOverlay'); openProfile(unlocked[0], unlocked); });

  // ── Overlay plumbing ──────────────────────────────────
  function open(id) { $(id).classList.add('open'); }
  function close(id) { $(id).classList.remove('open'); }
  const isOpen = id => $(id).classList.contains('open');

  $('profileOverlay').addEventListener('click', e => { if (e.target.id === 'profileOverlay') closeProfile(); });
  $('winOverlay').addEventListener('click', e => { if (e.target.id === 'winOverlay') close('winOverlay'); });

  document.addEventListener('keydown', e => {
    if (isOpen('profileOverlay')) {
      if (e.key === 'Escape') closeProfile();
      // RTL: left arrow moves forward
      else if (e.key === 'ArrowLeft') step(1);
      else if (e.key === 'ArrowRight') step(-1);
    } else if (isOpen('winOverlay') && e.key === 'Escape') {
      close('winOverlay');
    }
  });

  $('restartBtn').addEventListener('click', () => { newGame(); toast('הקלפים עורבבו מחדש'); });

  renderModes();
  newGame();
})();
