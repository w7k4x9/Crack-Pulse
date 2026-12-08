// 펄스 대시보드
(function () {
  'use strict';
  const H = window.HH, C = window.HC, esc = C.esc, DAY = H.DAY;
  const $ = s => document.querySelector(s);
  const fmt = n => n == null || !isFinite(n) ? '–' : Math.round(n).toLocaleString('ko-KR');
  const sfmt = n => n == null || !isFinite(n) ? '–' : (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(Math.round(n)).toLocaleString('ko-KR');
  const won = n => fmt(n) + '원';
  const ago = t => { if (!t) return '없음'; const m = (Date.now() - t) / 60000; if (m < 1) return '방금'; if (m < 60) return Math.floor(m) + '분 전'; if (m < 1440) return Math.floor(m / 60) + '시간 전'; return Math.floor(m / 1440) + '일 전'; };
  const COL = k => getComputedStyle(document.documentElement).getPropertyValue('--s-' + k).trim();
  const METRICS = { msg: '대화', like: '좋아요', comment: '댓글', chat: '대화방' };

  // ---------- 상태 ----------
  let DATA = { snaps: [], ledger: null, settings: { auto: 0, theme: 'system' }, meta: {} };
  let STATUS = { run: { busy: false }, loggedIn: null, meta: {}, lock: null };
  const UI = Object.assign({ page: 'overview', period: '7d', metric: 'msg', dview: 'day', rtab: 'month', group: true, vis: 'public', q: '', sortKey: 'inc', sortDir: -1, dMetric: 'msg' }, (() => { try { return JSON.parse(localStorage.getItem('hh_ui') || '{}'); } catch (e) { return {}; } })());
  const saveUI = () => { try { const { page, sheet, q, cq, cmore, ...keep } = UI; localStorage.setItem('hh_ui', JSON.stringify(keep)); } catch (e) {} };
  let SHEET = null; // 열려 있는 작품 key

  const hasChrome = !!(window.chrome && chrome.storage && chrome.storage.local);
  const send = msg => hasChrome && chrome.runtime && chrome.runtime.sendMessage ? chrome.runtime.sendMessage(msg) : Promise.resolve(null);

  async function load() {
    const o = await chrome.storage.local.get(['snaps', 'ledger', 'settings', 'meta', 'grantDates', 'payout', 'cmt', 'aiCfg', 'aiKeys', 'cmtSugg']);
    DATA.snaps = (o.snaps || []).slice().sort((a, b) => a.t - b.t);
    // 계산 방식이 바뀌어도 바로 맞게: 지금 기록으로 장부를 다시 계산해서 씀 (저장은 다음 스냅샷 때)
    DATA.ledger = H.rebuildLedger(DATA.snaps, o.ledger || null);
    DATA.settings = Object.assign({ auto: 0, theme: 'system' }, o.settings || {});
    DATA.meta = o.meta || {};
    DATA.grantDates = o.grantDates || {};
    DATA.payout = o.payout || null;
    DATA.cmt = o.cmt || null;
    DATA.aiCfg = Object.assign({ provider: '', model: {}, style: '' }, o.aiCfg || {}); DATA.aiKeys = o.aiKeys || {};
    DATA.ai = { on: !!(DATA.aiCfg.provider && DATA.aiKeys[DATA.aiCfg.provider]), len: DATA.aiCfg.length || window.PulseCmtCore.DEFAULT_LEN, autoDraft: DATA.aiCfg.autoDraft !== false, recent: DATA.aiCfg.recent || [] }; DATA.sugg = o.cmtSugg || {};
    window.hhApplyTheme(DATA.settings.theme);
  }
  let UPD = null;
  async function refreshStatus() { try { const s = await send({ type: 'status' }); if (s) STATUS = s; } catch (e) {} try { UPD = await send({ type: 'updateStatus' }); } catch (e) {} drawSide(); }

  // ---------- 계산 ----------
  let MODEL = null;
  function build() {
    const S = DATA.snaps, R = H.periodRange(S, UI.period);
    if (!S.length) return { S, R: null, fams: [] };
    const allIds = S[S.length - 1].works.map(w => w.id);
    // 하루 단위 그래프는 기간이 짧아도 최소 14일(목록 안 막대는 7일)을 보여 줌
    R.view = Math.min(R.start, R.end - 14 * DAY); R.spark = Math.min(R.start, R.end - 7 * DAY);
    const lf = H.ledgerFor(DATA.ledger, R.start, R.end), lfAll = H.ledgerFor(DATA.ledger, 0, Infinity);
    const fams = H.families(S, UI.group).map(f => {
      const last = {}; ['msg', 'like', 'comment', 'chat'].forEach(k => last[k] = f.members.reduce((s, w) => s + (w[k] || 0), 0));
      const pts = H.workPoints(S, f.ids, 'msg');
      const d = H.delta(pts, R.start, R.end);
      const dl = k => { const x = H.delta(H.workPoints(S, f.ids, k), R.start, R.end); return x ? x.v : null; };
      const rev = f.ids.reduce((a, id) => { const c = lf.per[id]; if (c) { a[0] += c[0]; a[1] += c[1]; } return a; }, [0, 0]);
      const revAll = f.ids.reduce((a, id) => { const c = lfAll.per[id]; if (c) { a[0] += c[0]; a[1] += c[1]; } return a; }, [0, 0]);
      return Object.assign(f, { last, pts, inc: d ? d.v : null, perDay: d ? d.perDay : null, mom: H.momentum(pts, R),
        spark: H.daily(pts, R.spark, R.end), dLike: dl('like'), dComment: dl('comment'), dChat: dl('chat'),
        rev: f.original ? rev[1] : rev[0], revAll: f.original ? revAll[1] : revAll[0], unit: f.original ? '원' : '캐시',
        rroom: last.chat ? last.msg / last.chat : null });
    });
    const totals = {};
    ['msg', 'like', 'comment', 'chat'].forEach(k => { totals[k] = H.workPoints(S, allIds, k); });
    const acct = { money: H.accountPoints(S, 'expectedMoney'), cash: H.accountPoints(S, 'expectedCash') };
    return { S, R, fams, totals, acct, lf, fcMoney: H.forecast(S, 'expectedMoney'), fcCash: H.forecast(S, 'expectedCash'), grant: H.grants(S, Object.assign({}, DATA.settings.grant, { dates: DATA.grantDates })) };
  }
  function seriesFor(key, R) {
    const M = MODEL;
    if (key === 'money') return M.acct.money; if (key === 'cash') return M.acct.cash;
    return M.totals[key];
  }
  const visFilter = f => (UI.vis === 'all' || f.visibility === 'public') && (!UI.q || f.name.toLowerCase().includes(UI.q.toLowerCase()) || f.members.some(m => m.name.toLowerCase().includes(UI.q.toLowerCase())));

  // ---------- 공통 조각 ----------
  const tagsOf = f => [f.original ? '<span class="tag or">오리지널</span>' : '', f.only ? '<span class="tag on">온리</span>' : '', f.visibility === 'linkonly' ? '<span class="tag lk">링크 공개</span>' : f.visibility === 'private' ? '<span class="tag ad">비공개</span>' : '',
    f.hasSafe && f.hasUnsafe ? '' : f.hasUnsafe ? `<span class="tag ad">${UI.group ? '언세이프만' : '언세이프'}</span>` : `<span class="tag ad">${UI.group ? '세이프만' : '세이프'}</span>`].join('');
  const momHtml = o => { if (!o) return '<span class="faint">–</span>'; const m = o.v; return Math.abs(m) < 0.03 ? '<span class="sub">비슷</span>' : m > 0 ? `<span class="up">▲ ${Math.round(m * 100)}%</span>` : `<span class="down">▼ ${Math.round(-m * 100)}%</span>`; };
  const momTitle = o => !o ? '기록이 짧거나 대화가 적어서 비교하지 않았어요' : `${o.mode === 'prev' ? `하루 평균 대화가 바로 앞 ${H.PERIODS[UI.period].label}보다` : '기간 후반의 하루 평균 대화가 전반보다'} ${Math.abs(Math.round(o.v * 100))}% ${o.v >= 0 ? '많아요' : '적어요'}`;
  const revHtml = f => f.rev > 0.5 ? `≈ ${fmt(f.rev)}<span class="sub small">${f.unit}</span>` : '<span class="faint">–</span>';
  const seg = (name, opts, cur) => `<div class="seg" role="group" data-seg="${name}">${opts.map(([v, t]) => `<button data-v="${v}" class="${String(cur) === String(v) ? 'on' : ''}" aria-pressed="${String(cur) === String(v)}">${t}</button>`).join('')}</div>`;
  const periodSeg = () => seg('period', Object.entries(H.PERIODS).map(([k, p]) => [k, p.label]), UI.period);
  function periodSub() {
    const R = MODEL.R; if (!R) return '';
    const a = C.tlong(R.start), b = C.tlong(R.end);
    return `${a} → ${b}` + (R.short ? ` · 기록 ${R.days < 1 ? Math.round(R.days * 24) + '시간' : (Math.round(R.days * 10) / 10) + '일'}치` : '');
  }

  // ---------- 사이드바 상태 ----------
  function drawSide() {
    const m = STATUS.meta || DATA.meta || {}, run = STATUS.run || {};
    const auto = DATA.settings.auto;
    const L = STATUS.lock;
    let btn = '스냅샷 받기';
    if (run.busy) btn = '받는 중…'; else if (L && L.hard) btn = `쉬는 중 (${Math.ceil(L.ms / 60000)}분)`;
    $('#sideStatus').innerHTML = (UPD && UPD.available ? `<button class="btn" id="sUpd" style="justify-content:flex-start;gap:7px;color:var(--accent)"><span class="dot" style="background:var(--accent)"></span>새 버전 ${esc(UPD.latest)} 업데이트</button>` : '') + `
      <button class="st link-like" id="sLogin" style="background:none;border:0;cursor:pointer;text-align:left" title="${STATUS.loggedIn ? '크랙에 로그인되어 있어요' : '눌러서 크랙 열기'}"><span class="dot ${STATUS.loggedIn == null ? 'idle' : STATUS.loggedIn ? 'ok' : 'no'}"></span>${STATUS.loggedIn == null ? '확인 중' : STATUS.loggedIn ? '크랙 로그인됨' : '크랙 로그인 필요'}</button>
      <div class="st"><svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="10" cy="10" r="7"/><path d="M10 6v4.3l2.8 1.8"/></svg>마지막 기록 ${ago(m.lastTaken || (DATA.snaps.length ? DATA.snaps[DATA.snaps.length - 1].t : 0))}</div>
      <div class="st"><svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 10a6 6 0 0 1 10.2-4.3L16 7.5M16 3.5v4h-4M16 10a6 6 0 0 1-10.2 4.3L4 12.5M4 16.5v-4h4"/></svg>자동 ${auto ? '하루 ' + auto + '번' : '꺼짐'}</div>
      ${m.lastError ? `<div class="err">${esc(m.lastError.text)}</div>` : ''}`;
    $('#sLogin').onclick = () => send({ type: 'openCrack' });
    drawNavCount();
    const tb = $('#tbSnap');
    if (tb) { tb.disabled = !!(run.busy || (L && L.hard)); tb.classList.toggle('busy', !!run.busy); tb.querySelector('span').textContent = run.busy ? (run.text || '받는 중') : L && L.hard ? `쉬는 중 ${Math.ceil(L.ms / 60000)}분` : '스냅샷'; tb.title = run.busy ? '받는 중이에요' : '크랙에서 지금 기록 받기'; }
    const su = $('#sUpd'); if (su) su.onclick = () => send({ type: 'openUpdate' });
  }

  function drawNavCount() {
    const el = $('#navCmt'); if (!el) return;
    const st = window.PulseCmtCore.stats(DATA.cmt);
    el.textContent = st.need ? String(st.need) : ''; el.classList.toggle('fresh', !!st.fresh); el.hidden = !st.need;
    el.title = st.need ? `답글이 필요한 댓글 ${st.need}개${st.react ? ` · 내 답글 뒤 반응 ${st.react}개` : ''}${st.fresh ? ` · 새로 온 것 ${st.fresh}개` : ''}` : '';
    if (!st.need && st.fresh) { el.hidden = false; el.textContent = '•'; el.title = `새 반응 ${st.fresh}개`; }
  }
  // ---------- 댓글 ----------
  const CM = () => window.PulseCmt.S;
  const cmtCtx = () => ({ C: DATA.cmt, UI, seg, settings: DATA.settings, sugg: DATA.sugg, ai: DATA.ai });
  let seenT = null, cqT = null, LAST_SIG = '';
  const fitTa = ta => { if (!ta) return; ta.style.height = 'auto'; ta.style.height = Math.min(Math.max(ta.scrollHeight + 2, 64), 320) + 'px'; };
  // 보이는 내용이 바뀌었는지: 확인 시각, 스레드마다 답글 수·좋아요·넘기기·내 답글 (seenAt만 바뀐 건 무시)
  const cmtSig = () => { const C = DATA.cmt; if (!C) return ''; return C.checkedAt + '|' + Object.values(C.threads || {}).map(T => T.id + ':' + (T.replies || []).length + ':' + T.likes + ':' + (T.liked ? 1 : 0) + ':' + (T.done || 0) + ':' + (T.repliedAt || 0)).join(','); };
  // 새로 온 게 있을 때만 "여기까지 봤어요"를 저장 (없으면 저장하지 않아서 화면이 다시 그려지지 않음)
  function markSeen() { clearTimeout(seenT); seenT = setTimeout(() => { if (UI.page === 'comments' && document.visibilityState === 'visible' && DATA.cmt && DATA.cmt.checkedAt && window.PulseCmtCore.stats(DATA.cmt).fresh) send({ type: 'cmtSeen', at: Date.now() }); }, 1500); }
  function drawComments() {
    if (UI.page !== 'comments') return;
    const ctx = cmtCtx(), keepTools = document.activeElement && document.activeElement.id === 'cq';
    $('#content').innerHTML = window.PulseCmt.page(ctx);
    if (!keepTools) $('#tbTools').innerHTML = window.PulseCmt.tools(ctx);
    $('#pageSub').textContent = window.PulseCmt.sub(ctx);
    bindCmtInputs(); window.PulseCmt.fold(); drawNavCount(); LAST_SIG = cmtSig(); markSeen();
  }
  // 카드 한 개만 부분 교체 (스크롤·포커스·레이아웃 유지)
  function patchCard(id) {
    if (UI.page !== 'comments' || !id) return false;
    const old = document.querySelector(`[data-cm="${CSS.escape(id)}"]`);
    const T = DATA.cmt && DATA.cmt.threads && DATA.cmt.threads[id];
    if (!old || !T) { drawComments(); return false; }
    CM().ctx = cmtCtx();
    const wrap = document.createElement('div');
    wrap.innerHTML = window.PulseCmt.card(T, CM().seenView || 0);
    const next = wrap.firstElementChild;
    old.replaceWith(next);
    bindCmtInputs(next); window.PulseCmt.fold(next);
    return true;
  }
  function syncCmtCounts() {
    if (UI.page !== 'comments' || !DATA.cmt) return;
    const st = window.PulseCmtCore.stats(DATA.cmt);
    const sum = $('.cm-sum');
    if (sum) sum.innerHTML = `${st.need ? `<b class="num">${st.need}</b>개가 답글을 기다려요` : '<span class="up">✓</span> 답글 기다리는 댓글이 없어요'}${st.react ? ` · 내 답글 뒤 반응 ${st.react}개` : ''}${st.fresh ? ` · <span class="accent">새로 온 것 ${st.fresh}개</span>` : ''}`;
    const nb = document.querySelector('[data-seg="cview"] button[data-v="need"]');
    if (nb) nb.textContent = `답글 기다림${st.need ? ' ' + st.need : ''}`;
  }
  function bindCmtInputs(root = document) {
    if (root === document) {
      const q = $('#cq'); if (q) q.oninput = () => { UI.cq = q.value; clearTimeout(cqT); cqT = setTimeout(() => { if (UI.page !== 'comments') return; $('#content').innerHTML = window.PulseCmt.page(cmtCtx()); bindCmtInputs($('#content')); window.PulseCmt.fold($('#content')); }, 120); };
    }
    const w = root.querySelector('#cWork'); if (w) w.onchange = () => { UI.cwork = w.value; saveUI(); drawComments(); };
    root.querySelectorAll('[data-cask]').forEach(inp => {
      inp.oninput = () => { CM().ask[inp.dataset.cask] = inp.value; };
      inp.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (inp.value.trim()) askAI(inp.dataset.cask, '', inp.value); } };
    });
    root.querySelectorAll('[data-cdraft]').forEach(ta => {
      fitTa(ta);
      ta.oninput = () => {
        const id = ta.dataset.cdraft, S = CM();
        S.drafts[id] = ta.value;
        fitTa(ta);
        // AI가 생성 중일 때 작가가 직접 쓰기 시작하면, 늦게 온 AI 답이 글을 덮어쓰지 않게 취소
        if (S.ai[id] && S.ai[id].busy) {
          S.req[id] = (S.req[id] || 0) + 1; S.ai[id] = {};
          const bar = ta.closest('.cm-box') && ta.closest('.cm-box').querySelector('.cm-ai');
          if (bar) bar.innerHTML = `<button class="btn small" data-cai="${esc(id)}" data-hint="">✨ 추천 답글</button>`;
        }
        const c = root.querySelector(`[data-ccount="${CSS.escape(id)}"]`) || document.querySelector(`[data-ccount="${CSS.escape(id)}"]`);
        if (c) c.textContent = ta.value.length;
        const w = root.querySelector(`[data-cph="${CSS.escape(id)}"]`) || document.querySelector(`[data-cph="${CSS.escape(id)}"]`);
        if (w) { const has = /【[^】]*】/.test(ta.value); w.hidden = !has; const bar = w.closest('.cm-warn'); if (bar) bar.hidden = !has && !bar.querySelector('.down'); }
      };
      ta.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendReply(ta.dataset.cdraft); } };
    });
  }
  async function checkComments() {
    const S = CM(); if (S.checking) return; S.checking = true; S.prog = '확인 중'; drawComments();
    let r = null; try { r = await send({ type: 'checkComments' }); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
    S.checking = false; S.prog = '';
    await load(); drawComments();
    if (!r) { needReload(); return; }
    if (r.ok) toast(r.added ? `새 댓글 ${r.added}개 · 답글 기다리는 댓글 ${r.need}개` : `작품 ${r.works}개 확인 · 답글 기다리는 댓글 ${r.need}개`);
    else if (r.login) { if (await dialog('크랙 로그인이 필요해요', '크랙을 열어 로그인한 뒤 다시 눌러 주세요.', '크랙 열기')) send({ type: 'openCrack' }); }
    else toast(r.error || '확인하지 못했어요');
  }
  // 파일만 바뀌고 펄스를 다시 켜지 않으면, 백그라운드는 예전 코드라 댓글 요청에 대답이 없음 → 다시 켜기
  async function needReload() {
    if (!(await dialog('펄스를 한 번 다시 켜야 해요', '새 버전 파일은 들어왔는데, 펄스가 아직 예전 버전으로 돌고 있어요. 다시 켜면 댓글 화면이 다시 열려요. 기록과 설정은 그대로예요.', '다시 켜기'))) return;
    await chrome.storage.local.set({ reopen: 'comments' });
    chrome.runtime.reload();
  }
  const HINTS = {
    max: '공백 포함 800~950자 분량으로 꽉 채워 써 줘. 뜬구름 잡는 추상 칭찬이나 인사 반복은 빼고, 독자가 말한 장면·캐릭터 이야기랑 작품 설정 속 실제 디테일·성격 근거·플레이 팁을 작가 말투 그대로 촘촘하게 풀어 써 줘.',
    natural: '과한 감탄사·추상적 칭찬·상투어를 덜어 내고, 내 실제 댓글 말투 그대로 자연스럽게 다듬어 줘.',
    ooc: '독자의 상황에 맞춰, 독자가 바로 복사해 쓸 수 있는 OOC 문구나 유저노트 문구를 작품 설정에 맞게 만들어서 답글에 넣어 줘. 작가의 예전 답글처럼 "아래 내용을 유저노트에 넣어 보세요" 식으로 안내하고, 문구는 따로 줄을 나눠서 보여 줘.',
    short: '방금 쓴 초안에서 군더더기를 빼고, 같은 말투로 1~2줄로 간결하게 줄여 줘.',
    warm: '과장된 감탄사나 상투어는 쓰지 말고, 같은 말투로 조금 더 부드럽고 따뜻하게 다듬어 줘.',
    long: '공백 포함 600~800자 분량으로 독자가 언급한 포인트와 작품 설정 디테일을 구체적으로 풀어 써 줘. 뻔한 감사·응원으로 늘리지 마.',
    answer: '독자가 물어본 핵심에 더 정확하고 친절하게 답해 줘. 작가만 아는 사실은 【작가 확인: …】로 남겨.',
    again: '같은 말투로 완전히 다른 도입과 표현으로 새로 써 줘.',
  };
  async function askAI(id, hintKey = '', custom = '') {
    const S = CM(); if (S.ai[id] && S.ai[id].busy) return;
    const prev = S.drafts[id] || '';
    custom = String(custom || '').trim();
    const hint = custom ? `작가가 직접 한 요청: "${custom}"\n${prev ? '방금 쓴 초안을 이 요청대로 고쳐 줘. 요청에 없는 부분의 말투와 내용은 최대한 그대로 둬.' : '이 요청에 맞춰 답글을 써 줘.'}` : hintKey ? HINTS[hintKey] : prev ? HINTS.again : '';
    if (custom) { S.ask[id] = ''; const rec = [custom].concat((DATA.aiCfg.recent || []).filter(h => h !== custom)).slice(0, 5); DATA.aiCfg.recent = rec; DATA.ai.recent = rec; saveAI({ recent: rec }); }
    const seq = (S.req[id] = (S.req[id] || 0) + 1);
    const busyText = custom ? '말씀대로 고치는 중…' : hintKey === 'max' ? '800자+ 꽉 채워 쓰는 중…' : hintKey === 'natural' ? '말투 다듬는 중…' : hintKey === 'short' ? '줄이는 중…' : hintKey === 'long' ? '자세히 푸는 중…' : hintKey === 'ooc' ? '작품 설정 보고 OOC 짜는 중…' : hintKey ? '다시 쓰는 중…' : '내 말투로 초안 쓰는 중…';
    S.ai[id] = { busy: busyText }; patchCard(id);
    let r = null; try { r = await send({ type: 'aiSuggest', id, hint, prev: hint && prev ? prev : '' }); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
    if (S.req[id] !== seq) return; // 취소됐거나 작가가 직접 입력을 시작함
    if (!r) { S.ai[id] = {}; patchCard(id); needReload(); return; }
    if (r.ok) {
      if (prev.trim() && prev.trim() !== r.reply.trim()) { S.hist[id] = (S.hist[id] || []).concat([prev]).slice(-6); }
      S.drafts[id] = r.reply;
      S.ai[id] = { used: r.usedSettings, err: r.cut ? '답 끝부분이 조금 잘렸어요. 끝만 다듬어 주세요.' : r.reply.length > 1000 ? `크랙 댓글은 1000자까지예요 (지금 ${r.reply.length}자). 조금 줄여 주세요.` : '' };
      DATA.sugg[id] = { reply: r.reply, summary: r.summary, kind: r.kind, basis: (DATA.cmt.threads[id] || {}).lastOther || 0, v: window.PulseCmtCore.SUGG_V, len: DATA.ai.len };
    } else S.ai[id] = { err: r.error };
    patchCard(id);
    const ta = document.querySelector(`[data-cdraft="${CSS.escape(id)}"]`); if (ta && S.open === id) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  }
  async function askAIAll() {
    const S = CM(); if (S.aiAll) return; S.aiAll = '준비 중…'; drawComments();
    let r = null; try { r = await send({ type: 'aiSuggestAll' }); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
    S.aiAll = ''; await load(); drawComments();
    if (!r) { needReload(); return; }
    if (r.made) toast(`추천 답글 ${r.made}개를 만들어 뒀어요. 답글을 누르면 들어가 있어요${r.failed ? ` (${r.failed}개 실패)` : ''}`);
    else if (r.error) toast(r.error); else toast('새로 만들 추천 답글이 없어요');
  }
  async function sendReply(id) {
    const S = CM(), text = (S.drafts[id] || '').trim();
    if (!text || S.busy[id]) return;
    if (/【[^】]*】/.test(text)) { S.err[id] = '【 】 안을 작가님이 채우거나 지운 뒤 등록해 주세요.'; patchCard(id); const ta = document.querySelector(`[data-cdraft="${CSS.escape(id)}"]`); if (ta) { ta.focus(); const i = ta.value.indexOf('【'); ta.setSelectionRange(i, ta.value.indexOf('】', i) + 1); } return; }
    S.busy[id] = 'send'; S.err[id] = ''; patchCard(id);
    let r = null; try { r = await send({ type: 'replyComment', id, content: text }); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
    S.busy[id] = null;
    if (!r) { patchCard(id); needReload(); return; }
    if (r && r.ok) { delete S.drafts[id]; delete S.hist[id]; S.open = null; S.kept.set(id, (window.PulseCmtCore.level(DATA.cmt.threads[id]) || 'reply')); await load(); patchCard(id); drawNavCount(); syncCmtCounts(); LAST_SIG = cmtSig(); toast('답글을 올렸어요'); }
    else { S.err[id] = (r && r.error) || '답글을 올리지 못했어요'; patchCard(id); const ta = document.querySelector(`[data-cdraft="${CSS.escape(id)}"]`); if (ta) ta.focus(); }
  }
  async function snapshot() {
    if (!hasChrome) return;
    let r = await send({ type: 'snapshot' });
    if (r && r.needConfirm) {
      if (!(await dialog('지금 받을까요?', `마지막 기록에서 30분이 안 지났어요 (${r.waitMin}분 남음). 너무 자주 받으면 크랙이 요청을 막을 수 있어요.`, '그래도 받기'))) return;
      r = await send({ type: 'snapshot', force: true });
    }
    await refreshStatus();
    if (!r) return;
    if (r.ok) toast(`기록 저장됨 · 작품 ${r.count}개` + (r.account ? '' : ` · 정산 정보는 받지 못함 (${r.accountWhy || '이유 모름'})`));
    else if (r.login) { if (await dialog('크랙 로그인이 필요해요', '크랙을 열어 로그인한 뒤 다시 눌러 주세요. 로그인 정보는 브라우저에 있는 그대로 써요.', '크랙 열기')) send({ type: 'openCrack' }); }
    else if (r.error) dialog('스냅샷을 받지 못했어요', r.error, '확인', true);
  }

  // ---------- 페이지: 개요 ----------
  // 지금 정산 주기의 달 (1일 0~6시에는 아직 지난달)
  const curCyc = () => { const a = MODEL.acct.money.length ? MODEL.acct.money : MODEL.acct.cash; return a.length ? a[a.length - 1].cyc : H.monthKey(MODEL.S[MODEL.S.length - 1].t); };
  const cycName = () => +curCyc().slice(5);
  const goalOf = kind => { const g = (DATA.settings.goals || {})[curCyc() + ':' + kind]; return g > 0 ? g : null; };
  const man = v => Math.abs(v) >= 1e4 ? (Math.round(v / 1e3) / 10).toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + '만' : fmt(v);
  const left = d => d < 1 ? Math.max(1, Math.round(d * 24)) + '시간' : (Math.round(d * 10) / 10) + '일';
  function heroPanel(kind) {
    const M = MODEL, money = kind === 'money', fc = money ? M.fcMoney : M.fcCash;
    const pts = (money ? M.acct.money : M.acct.cash).filter(p => p.cyc === curCyc()).map(p => ({ t: p.t, v: p.raw, id: p.id }));
    const last = pts[pts.length - 1], unit = money ? '원' : '캐시';
    const other = money ? M.acct.cash : M.acct.money, ofc = money ? M.fcCash : M.fcMoney;
    const mName = cycName();
    const G = M.grant, gAdd = money && G && G.thisMonth > 0 && !G.included ? G.thisMonth : 0;
    const goal = goalOf(kind), plan = H.goalPlan(fc && gAdd ? Object.assign({}, fc, { now: fc.now + gAdd, value: fc.value + gAdd }) : fc, goal);
    let goalHtml = '';
    if (plan) {
      const st = plan.reached ? `<span class="up">✓ 목표를 넘었어요</span>`
        : plan.likely ? `<span class="up">✓ 지금 속도면 달성해요</span> <span class="sub">(하루 ${sfmt(plan.perDay)}${unit}만 늘면 돼요)</span>`
        : `<span class="down">! 지금 속도면 ${fmt(plan.gap)}${unit} 모자라요</span> <span class="sub">— 하루 ${sfmt(plan.perDay)}${unit}씩 늘어야 해요</span>`;
      goalHtml = `<div class="goal"><div class="goal-top"><span>목표${gAdd ? '<span class="small">(지원금 포함)</span>' : ''} <b class="num">${fmt(goal)}${unit}</b> 중 <b class="num">${Math.floor(plan.pct * 100)}%</b></span><button class="link small" data-goal="${kind}">바꾸기</button></div>
        <div class="gbar" role="img" aria-label="목표의 ${Math.floor(plan.pct * 100)}%"><div style="width:${Math.min(100, plan.pct * 100).toFixed(1)}%"></div>${fc ? `<i style="left:${Math.min(100, fc.value / goal * 100).toFixed(1)}%" title="월말 예상"></i>` : ''}</div>
        <div class="small goal-st">${st}</div></div>`;
    } else if (fc) goalHtml = `<button class="btn goal-set" data-goal="${kind}">이번 달 목표 정하기</button>`;
    return `<div class="group hero">
      <div class="hero-num">
        <div class="lbl"><span class="sw" style="background:var(--s-${kind});margin-right:6px"></span>${mName}월 정산 예상 ${money ? '현금' : '캐시'}</div>
        <div class="big num">${last ? fmt(last.v) : '–'}<small>${unit}</small></div>
        ${goalHtml}
        ${fc ? `<dl class="fc">
          <dt>월말 예상</dt><dd class="num">≈ ${fmt(fc.value)}${unit}</dd>
          ${fc.range ? `<dt title="최근 ${fc.range.n}일 중 가장 적게 늘었던 날과 가장 많이 늘었던 날의 속도로 남은 기간을 채웠을 때">예상 범위</dt><dd class="num sub">${man(fc.range.lo)} ~ ${man(fc.range.hi)}</dd>` : ''}
          <dt title="최근 ${fc.basisDays < 6.5 ? (Math.round(fc.basisDays * 10) / 10) + '일' : '7일'} 기준">하루 평균</dt><dd class="num">${sfmt(fc.perDay)}${unit}</dd>
          <dt>남은 기간</dt><dd class="num">${left(fc.left)}</dd>
          ${money && G && G.thisMonth > 0 ? (G.included ? `<div class="fc-sep"></div><dt>그중 오리지널 지원금</dt><dd class="num">${fmt(G.thisMonth)}원</dd>` : `<div class="fc-sep"></div><dt>+ 오리지널 지원금</dt><dd class="num">+${fmt(G.thisMonth)}원</dd><dt><b style="color:var(--label)">합쳐서 월말</b></dt><dd class="num"><b>≈ ${fmt(fc.value + G.thisMonth)}원</b></dd>`) : ''}
          ${money && DATA.payout && DATA.payout.taxRate != null ? `<div class="fc-sep"></div><dt title="크랙 출금 화면의 세율(${(DATA.payout.taxRate * 100).toFixed(1)}%)로 뺀 값">세금 ${(DATA.payout.taxRate * 100).toFixed(1)}% 빼면</dt><dd class="num">≈ ${fmt((fc.value + gAdd) * (1 - DATA.payout.taxRate))}원</dd>` : ''}
        </dl>` : '<div class="sub small" style="margin-top:8px">정산 정보가 담긴 기록이 두 개 이상 쌓이면 월말 예상이 나와요.</div>'}
        ${kind === 'money' && other.length ? `<div class="cash"><span class="sub"><span class="sw" style="background:var(--s-cash);margin-right:6px"></span>정산 예상 캐시</span><span class="num"><b>${fmt(other[other.length - 1].raw)}</b>${ofc ? ` <span class="sub">${sfmt(ofc.perDay)}/일</span>` : ''}</span></div>` : ''}
      </div>
      <div class="hero-chart"><div class="cap"><span>이번 달 누적</span><span>점선 지금 속도 · 부채꼴 예상 범위${goal ? ' · 가로선 목표' : ''}</span></div><div class="chart" data-chart="month-${kind}"></div></div>
    </div>`;
  }
  function drawHeroCharts() {
    const M = MODEL;
    ['money', 'cash'].forEach(kind => {
      const el = document.querySelector(`[data-chart="month-${kind}"]`); if (!el) return;
      const pts = (kind === 'money' ? M.acct.money : M.acct.cash).filter(p => p.cyc === curCyc()).map(p => ({ t: p.t, v: p.raw, id: p.id }));
      C.month(el, { pts, cyc: curCyc(), fc: kind === 'money' ? M.fcMoney : M.fcCash, goal: goalOf(kind), color: COL(kind), fmt: n => fmt(n) + (kind === 'money' ? '원' : '캐시'), label: kind === 'money' ? '정산 예상 현금' : '정산 예상 캐시' });
    });
  }

  function pageOverview() {
    const M = MODEL, R = M.R, P = DATA.payout, fc = M.fcMoney, G = M.grant;
    const lastMoney = M.acct.money.length ? M.acct.money[M.acct.money.length - 1].raw : null;
    const gAdd = G && G.thisMonth && !G.included ? G.thisMonth : 0;
    const dMsg = H.delta(M.totals.msg, R.start, R.end), dMoney = H.delta(M.acct.money, R.start, R.end), mom = H.momentum(M.totals.msg, R);
    const pend = H.pendingPayouts(P), pdl = pend && pend.at ? Math.ceil((H.dayStart(pend.at) - H.dayStart(Date.now())) / H.DAY) : null;
    const mName = cycName(), pl = H.PERIODS[UI.period].label;
    const kpi = (cls, lbl, v, sub, href) => `<a class="kpi ${cls}" ${href ? `href="${href}"` : ''}><div class="lbl">${lbl}</div><div class="v num">${v}</div><div class="s">${sub}</div></a>`;
    const list = M.fams.filter(visFilter).filter(f => f.inc > 0).sort((a, b) => (b.inc || 0) - (a.inc || 0)), top = list.slice(0, 7);
    const span = R.end - R.start, allZero = (!dMsg || !dMsg.v) && (!dMoney || !dMoney.v);
    const notice = span < 6 * 3600000 ? `<div class="notice"><b>기록이 ${span < 3600000 ? Math.max(1, Math.round(span / 60000)) + '분' : (Math.round(span / 360000) / 10) + '시간'}치뿐이에요.</b> ${allZero ? '크랙의 대화 수와 정산 예상은 실시간이 아니라 몇 시간마다 한꺼번에 갱신돼서, 짧은 간격이면 0으로 보일 수 있어요.' : '기록이 쌓일수록 하루 단위 추이가 정확해져요.'} 자동 스냅샷을 하루 2~3번으로 켜 두면 알아서 쌓여요.</div>` : '';
    return notice + `<div class="kpis">
        ${kpi('k-money', `<span class="sw" style="background:var(--s-money)"></span>${mName}월 정산 예상`, lastMoney != null ? `${fmt(lastMoney)}<small>원</small>` : '–', fc ? `월말 ≈ <b>${man(fc.value + gAdd)}</b>${gAdd ? ' <span class="faint">지원금 포함</span>' : ''}` : '기록이 더 필요해요', '#revenue')}
        ${kpi('', `<span class="sw" style="background:var(--s-msg)"></span>${pl} 대화`, dMsg ? sfmt(dMsg.v) : '–', dMsg ? `하루 ${sfmt(dMsg.perDay)}${mom ? ` · <span title="${momTitle(mom)}">${momHtml(mom)}</span>` : ''}` : '')}
        ${kpi('', `<span class="sw" style="background:var(--s-money)"></span>${pl} 늘어난 현금`, dMoney ? `${sfmt(dMoney.v)}<small>원</small>` : '–', dMoney ? `하루 ${sfmt(dMoney.perDay)}원` : '')}
        ${pend ? kpi('', '다음 입금', `${fmt(pend.net)}<small>원</small>`, `${pend.at ? `${new Date(pend.at).getMonth() + 1}월 ${new Date(pend.at).getDate()}일` : ''}${pdl != null ? ` · ${pdl > 0 ? pdl + '일 남음' : '오늘'}` : ''} · 세후`, '#revenue')
          : kpi('', `<span class="sw" style="background:var(--s-cash)"></span>정산 예상 캐시`, M.acct.cash.length ? fmt(M.acct.cash[M.acct.cash.length - 1].raw) : '–', M.fcCash ? `하루 ${sfmt(M.fcCash.perDay)}` : '')}
      </div>
      <div class="ov-grid">
        <div class="group chart-panel ov-chart">
          <div class="chart-top"><span class="t" id="dTitle"></span><span class="ov-ctl">${seg('metric', [['msg', '대화'], ['money', '현금'], ['like', '좋아요'], ['chat', '대화방']], UI.metric)}${seg('dview', [['day', '하루씩'], ['rate', '시간당']], UI.dview)}</span></div>
          <div class="chart" data-chart="daily"></div>
          <div class="legend" id="dLegend"></div>
        </div>
        <div class="group ov-rank">
          <div class="ov-h"><span class="t">작품 흐름</span><a class="link small" href="#works">모두 보기</a></div>
          ${top.length ? top.map(f => `<div class="ov-r" data-fam="${esc(f.key)}" tabindex="0"><div class="nm"><b>${esc(f.name)}</b><span class="sub small num">하루 ${sfmt(f.perDay)}</span></div><span class="sp">${C.spark(f.spark, COL('msg'), 60, 20)}</span><span class="mo small" title="${momTitle(f.mom)}">${momHtml(f.mom)}</span></div>`).join('') : '<div class="ov-r sub" style="display:block">아직 이 기간에 늘어난 작품이 없어요. 다음 스냅샷부터 보여요.</div>'}
        </div>
      </div>`;
  }
  function rankRow(f, i) {
    return `<div class="r" data-fam="${esc(f.key)}" tabindex="0"><span class="no">${i + 1}</span>
      <span class="nm"><b>${esc(f.name)}</b><span class="tags">${tagsOf(f)}</span></span>
      <span class="c num"><b>${sfmt(f.perDay)}</b><div class="s">${H.PERIODS[UI.period].label} ${sfmt(f.inc)}</div></span>
      <span class="c">${C.spark(f.spark, COL('msg'))}</span>
      <span class="c small" title="${momTitle(f.mom)}">${momHtml(f.mom)}</span>
      <span class="c num">${f.dLike ? sfmt(f.dLike) : '<span class="faint">0</span>'}</span>
      <span class="c num">${revHtml(f)}</span></div>`;
  }
  // 옆의 작품 흐름 카드 높이에 맞춰 차트 높이를 정함 (빈 공간 없이)
  function chartH() { const r = document.querySelector('.ov-rank'), c = document.querySelector('.ov-chart'); if (!r || !c || getComputedStyle(document.querySelector('.ov-grid')).gridTemplateColumns.split(' ').length < 2) return 220; const extra = c.offsetHeight - (c.querySelector('.chart').offsetHeight || 0); return Math.max(200, Math.min(420, r.offsetHeight - extra)); }
  function drawDaily() {
    const el = document.querySelector('[data-chart="daily"]'); if (!el) return;
    const M = MODEL, k = UI.metric, pts = seriesFor(k), col = COL(k);
    const unit = k === 'money' ? '원' : '';
    const names = { msg: '대화', money: '정산 예상 현금', cash: '정산 예상 캐시', like: '좋아요', comment: '댓글', chat: '대화방' };
    if (UI.dview === 'rate') {
      $('#dTitle').textContent = `시간당 ${names[k]}`;
      $('#dLegend').innerHTML = `<span><span class="sw" style="background:${col}"></span>칸 너비 = 기록 사이 시간</span><span><span class="sw" style="background:${col};opacity:.55"></span>30시간 넘게 비어 있던 구간</span>`;
      C.steps(el, { pts, from: M.R.view, color: col, height: chartH(), fmt: n => sfmt(n) + unit, aria: `기록 사이 시간당 ${names[k]}` });
      return;
    }
    $('#dTitle').textContent = `하루 ${names[k]}`;
    $('#dLegend').innerHTML = `<span><span class="sw" style="background:${col}"></span>기록 사이 증가</span><span><span class="hatch"></span>그날 기록 없음 (추정)</span><span><span class="sw" style="background:${col};opacity:.5"></span>하루가 다 안 찬 날</span>`;
    C.bars(el, { layers: [{ label: names[k], color: col, data: H.daily(pts, M.R.view, M.R.end) }], height: chartH(), fmt: n => sfmt(n) + unit, aria: `하루 ${names[k]}` });
  }

  // ---------- 페이지: 작품 ----------
  const COLS = [
    ['name', '작품', 'l'], ['msg', '총 대화'], ['inc', '대화 증가'], ['perDay', '하루 평균'], ['spark', '하루씩', '', true], ['mom', '변화'], ['rev', '추정 수익'], ['like', '좋아요'], ['chat', '대화방'], ['rroom', '방당 대화'], ['created', '생성일'],
  ];
  function sortVal(f, k) { if (k === 'mom') return f.mom ? f.mom.v : null; return k === 'msg' || k === 'like' || k === 'chat' ? f.last[k] : f[k]; }
  function pageWorks() {
    const rows = MODEL.fams.filter(visFilter);
    const k = UI.sortKey, dir = UI.sortDir;
    rows.sort((a, b) => { const x = sortVal(a, k), y = sortVal(b, k); if (typeof x === 'string' || typeof y === 'string') return String(x || '').localeCompare(String(y || '')) * dir; return ((x ?? -Infinity) - (y ?? -Infinity)) * dir || (b.last.msg - a.last.msg); });
    return `<div class="group table-wrap"><table class="tbl"><thead><tr>${COLS.map(([key, t, cls, nosort]) => `<th class="${cls || ''} ${UI.sortKey === key ? 'sorted' + (UI.sortDir > 0 ? ' asc' : '') : ''}" ${nosort ? '' : `data-sort="${key}"`}>${t}</th>`).join('')}</tr></thead><tbody>
      ${rows.map(f => `<tr data-fam="${esc(f.key)}" class="${f.inc ? '' : 'dim'}"><td class="l nm"><b>${esc(f.name)}</b><span class="tags">${tagsOf(f)}</span></td>
        <td class="num">${fmt(f.last.msg)}</td><td class="num">${f.inc ? sfmt(f.inc) : '<span class="faint">0</span>'}</td><td class="num">${f.perDay ? sfmt(f.perDay) : '<span class="faint">–</span>'}</td>
        <td>${C.spark(f.spark, COL('msg'), 72, 18)}</td><td class="small" title="${momTitle(f.mom)}">${momHtml(f.mom)}</td><td class="num">${revHtml(f)}</td>
        <td class="num">${fmt(f.last.like)}${f.dLike ? ` <span class="up small">${sfmt(f.dLike)}</span>` : ''}</td><td class="num">${fmt(f.last.chat)}${f.dChat ? ` <span class="up small">${sfmt(f.dChat)}</span>` : ''}</td>
        <td class="num">${f.rroom ? f.rroom.toFixed(1) : '–'}</td><td class="sub num">${esc(f.created)}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="note">${rows.length}개 · 증가와 추정 수익은 위에서 고른 기간 기준이에요. 추정 수익은 계정 정산 증가분을 작품별 대화 증가 비율로 나눈 값이라 실제 정산과 다를 수 있어요 (오리지널은 현금, 나머지는 캐시).</p>`;
  }

  // ---------- 페이지: 수익 ----------
  function pageRevenue() {
    const M = MODEL, R = M.R, fc = M.fcMoney;
    const eff = H.efficiency(M.S, R.start, R.end);
    const plan = H.workRevenue(DATA.ledger, M.fams, R.end, fc ? fc.left : 0).filter(x => x.perDay > 0.5 || x.month > 0.5);
    const firstLedger = ((DATA.ledger && DATA.ledger.entries) || [])[0];
    const since = firstLedger && H.monthKey(H.parseId(firstLedger.from)) === H.monthKey(R.end) && H.parseId(firstLedger.from) - H.monthStart(R.end) > H.DAY ? C.dlabel(H.parseId(firstLedger.from)) : null;
    const planRows = (orig, unit, key) => {
      const rows = plan.filter(x => !!x.f.original === orig).sort((a, b) => (b.perDay || 0) - (a.perDay || 0)); if (!rows.length) return '';
      const tot = rows.reduce((s, x) => s + (x.perDay || 0), 0);
      return `<tr class="grp"><td class="l" colspan="5"><span class="sw" style="background:var(--s-${key});margin-right:6px"></span>${orig ? '현금 · 오리지널 작품' : '캐시 · 그 밖의 작품'}</td></tr>` + rows.map(x => {
        const sh = tot ? (x.perDay || 0) / tot : 0;
        return `<tr data-fam="${esc(x.f.key)}"><td class="l nm"><b>${esc(x.f.name)}</b></td><td class="num"><b>${x.perDay != null ? '≈ ' + fmt(x.perDay) : '–'}</b><span class="sub small">${unit}</span></td><td class="share"><span class="sbar"><span style="width:${(sh * 100).toFixed(1)}%;background:var(--s-${key})"></span></span><span class="num small">${Math.round(sh * 100)}%</span></td><td class="num">${fmt(x.month)}<span class="sub small">${unit}</span></td><td class="num">${x.rest != null ? '+' + fmt(x.rest) : '–'}<span class="sub small">${unit}</span></td></tr>`;
      }).join('');
    };
    const effTile = (o, label, unit, basis) => `<div class="tile"><div class="lbl">${label}</div><div class="v num">${o.per != null ? '≈ ' + fmt(o.per) : '–'}<span class="sub" style="font-size:13px;font-weight:500">${unit}</span></div><div class="s num">${o.per != null ? `${basis} 대화 ${fmt(o.msgs)}개에 ${sfmt(o.money)}${unit}` : '대화가 더 쌓이면 계산돼요'}</div></div>`;
    const ifTile = eff.money.per != null ? `<div class="tile"><div class="lbl">오리지널 대화가 하루 1만 개 더 늘면</div><div class="v num">≈ +${fmt(eff.money.per * 10)}<span class="sub" style="font-size:13px;font-weight:500">원/일</span></div><div class="s">한 달이면 ≈ ${C.kfmt(eff.money.per * 10 * 30)}원</div></div>` : '';
    const months = H.months(M.S).reverse();
    const E = ((DATA.ledger && DATA.ledger.entries) || []).slice().reverse();
    const sections = {
      month: () => heroPanel('money')
        + `<div class="sec-h"><h2>하루 정산 예상 현금</h2><span class="sub">점선은 평균</span></div><div class="group chart-panel"><div class="chart" data-chart="rev-daily"></div></div>`
        + `<div class="sec-h"><h2>수익 효율</h2><span class="sub">${H.PERIODS[UI.period].label} 동안 대화 1천 개가 올린 정산 예상</span></div><div class="group tiles tiles-3">${effTile(eff.money, '대화 1천 개당 현금', '원', '오리지널')}${effTile(eff.cash, '대화 1천 개당 캐시', '캐시', '그 밖의 작품')}${ifTile}</div>`
        + (eff.money.days.length >= 2 ? `<div class="group chart-panel" style="margin-top:10px"><div class="chart-top"><span class="t">날마다 대화 1천 개당 현금</span><span class="legend"><span>높은 날 = 대화에 비해 수익이 잘 난 날</span></span></div><div class="chart" data-chart="rev-eff"></div></div>` : '')
        + `<div class="sec-h"><h2>정산 예상 캐시</h2></div>` + heroPanel('cash'),
      works: () => `<div class="group table-wrap"><table class="tbl plan"><thead><tr><th class="l">작품</th><th>하루 평균</th><th class="l">비중</th><th>이번 달 기록된 만큼${since ? `<span class="sub small"> (${since}~)</span>` : ''}</th><th>월말까지 더</th></tr></thead><tbody>${planRows(true, '원', 'money') + planRows(false, '캐시', 'cash') || '<tr><td class="l sub" colspan="5">아직 계산할 기록이 없어요</td></tr>'}</tbody></table></div><p class="note">최근 7일 하루 평균 추정 수익과, 그 속도로 월말까지 더 늘 몫이에요. 같은 종류 작품끼리는 대화 1천 개당 수익이 같게 계산돼요.</p>`,
      grant: () => grantSection().replace(/^<div class="sec-h">[\s\S]*?<\/div>/, ''),
      payout: () => payoutSection(),
      history: () => {
        const gOf = m => M.grant ? M.grant.list.filter(g => !g.off && g.month === m.month).length * M.grant.amount : 0;
        const tot = months.reduce((t, m) => ({ money: t.money + (m.money || 0), cash: t.cash + (m.cash || 0), grant: t.grant + gOf(m) }), { money: 0, cash: 0, grant: 0 });
        const inc = M.grant && M.grant.included, all = inc ? tot.money : tot.money + tot.grant;
        // 크랙의 월 슈퍼챗은 달이 바뀌어도 한동안 지난달 값 그대로 오기도 해서, 바로 전 달과 똑같으면 흐리게 표시
        const scCell = (m, i) => { const older = months[i + 1]; if (m.superChat == null) return '<span class="faint">–</span>'; return older && older.superChat === m.superChat ? `<span class="faint" title="지난달과 똑같은 값이에요. 크랙이 아직 이번 달 값을 안 보내 준 것 같아요">${fmt(m.superChat)}</span>` : fmt(m.superChat); };
        return `<div class="group table-wrap"><table class="tbl"><thead><tr><th class="l">달</th><th>정산 예상 현금</th><th>정산 예상 캐시</th><th>오리지널 지원금</th><th title="크랙이 보내 주는 값을 그대로 보여 줘요">월 슈퍼챗</th><th class="l">기준 기록</th></tr></thead><tbody>${months.map((m, i) => { const gm = gOf(m); return `<tr style="cursor:default"><td class="l">${m.month.replace('-', '년 ')}월</td><td class="num">${fmt(m.money)}원</td><td class="num">${fmt(m.cash)}</td><td class="num">${gm ? (inc ? '' : '+') + fmt(gm) + '원' : '<span class="faint">–</span>'}</td><td class="num">${scCell(m, i)}</td><td class="l sub">${esc(m.id)}</td></tr>`; }).join('')}${months.length ? `<tr class="sum"><td class="l"><b>합계</b> <span class="sub small">${months.length}달</span></td><td class="num"><b>${fmt(tot.money)}원</b></td><td class="num"><b>${fmt(tot.cash)}</b></td><td class="num"><b>${tot.grant ? (inc ? '' : '+') + fmt(tot.grant) + '원' : '–'}</b></td><td class="num"><span class="faint" title="크랙이 주는 월 슈퍼챗은 내 수익이 아니라 더하지 않아요">–</span></td><td class="l sub small">${tot.grant && !inc ? `현금+지원금 <b class="num" style="color:var(--label)">${fmt(all)}원</b>` : ''}</td></tr>` : ''}</tbody></table></div>
      <p class="note">합계는 이번 달 예상 값까지 더한 거예요. 이번 달은 아직 늘어나는 중이라 월말까지 바뀌어요.${inc ? ' 지원금은 현금에 이미 들어가 있다고 설정해 두셔서 따로 더하지 않았어요.' : ''}</p>
      <div class="sec-h"><h2>구간 장부</h2><span class="sub">기록과 기록 사이에 늘어난 정산 예상 · ${E.length}구간</span></div>
      <div class="group table-wrap"><table class="tbl"><thead><tr><th class="l">구간</th><th>현금</th><th>캐시</th><th class="l">메모</th></tr></thead><tbody>${(UI.ledAll ? E : E.slice(0, 20)).map(e => `<tr style="cursor:default"><td class="l num">${esc(e.from)} → ${esc(e.to.slice(5))}</td><td class="num">${e.poolM == null ? '–' : sfmt(e.poolM) + '원'}</td><td class="num">${e.poolC == null ? '–' : sfmt(e.poolC)}</td><td class="l sub small">${e.cross ? '달이 바뀐 구간 · 지난달 말 증가분은 빠졌을 수 있어요' : e.poolM == null && e.poolC == null ? '정산 정보 없음' : ''}</td></tr>`).join('') || '<tr><td class="l sub" colspan="4">아직 구간이 없어요</td></tr>'}</tbody></table>${!UI.ledAll && E.length > 20 ? `<div class="group-row more"><button class="link" data-more="ledAll">이전 구간 ${E.length - 20}개 더 보기</button></div>` : ''}</div>
      <p class="note">작품별 수익은 추정치예요. 두 기록 사이 계정 정산 증가분을 그 사이 작품별 대화 증가 비율로 나눠요. 현금은 오리지널 작품끼리, 캐시는 나머지 작품끼리 나눠요. 추가 기능 사용량이나 온리 가산은 반영되지 않아요.</p>`;
      },
    };
    const tab = sections[UI.rtab] ? UI.rtab : 'month';
    return `<div class="subtabs">${seg('rtab', [['month', '이번 달'], ['works', '작품별'], ['grant', '지원금'], ['payout', '받을 돈'], ['history', '지난 기록']], tab)}</div>` + sections[tab]();
  }

  function grantSection() {
    const G = MODEL.grant; if (!G || !G.list.length) return '';
    const cur = G.cur, mm = k => `${+k.slice(5)}월`, my = k => `${k.slice(2, 4)}년 ${+k.slice(5)}월`;
    const opts = g => { const out = [], start = (g.created || g.month).slice(0, 7) < g.month ? (g.created || g.month).slice(0, 7) : g.month; let [y, m] = start.split('-').map(Number); const end = H.monthKey(H.addDays(H.monthEnd(H.parseId(cur + '-01')), 40)); for (let i = 0; i < 24; i++) { const k = `${y}-${H.pad(m)}`; out.push(k); if (k >= end) break; m++; if (m > 12) { m = 1; y++; } } if (!out.includes(g.month)) out.push(g.month); return out; };
    const st = g => g.off ? '<span class="faint">빼 둠</span>' : g.month === cur ? '<span class="tag or">이번 달</span>' : g.month > cur ? '<span class="tag lk">예정</span>' : '<span class="sub small">받음</span>';
    return `<div class="sec-h"><h2>오리지널 지원금</h2><span class="sub">시리즈마다 한 번 · 크랙에서 같은 시리즈로 묶인 작품은 이름이 달라도 한 번으로 셈</span></div>
      <div class="group grants">
        <div class="group-row gsum"><div class="grow"><span class="sub">이번 달</span> <b class="num">${G.thisMonth ? '+' + fmt(G.thisMonth) + '원' : '없음'}</b><span class="sep"></span><span class="sub">지금까지</span> <b class="num">${fmt(G.total)}원</b> <span class="sub small">(${G.list.filter(g => !g.off && g.month <= cur).length}건)</span>${G.upcoming ? `<span class="sep"></span><span class="sub">예정</span> <b class="num">${fmt(G.upcoming)}원</b>` : ''}</div></div>
        ${G.list.map(g => { const from = g.from, short = n => esc(n.replace(/^(.{14}).+$/, '$1…'));
          const when = g.set ? '직접 정한 달' : from.src === 'comment' ? `${g.members.length > 1 ? `「${short(from.name)}」 ` : ''}내 첫 댓글 ${C.tlong(from.comment.t)}` : from.src === 'flip' ? `기록 중 ${C.dlabel(from.flip)}에 오리지널이 됐어요` : `생성 ${esc(from.created || '–')} · ${from.denied ? '댓글을 못 읽어서(성인 인증) 생성 달로 짐작' : from.checked ? '내 댓글이 없어서 생성 달로 짐작' : '아직 확인 전'}`;
          return `<div class="group-row${g.off ? ' off' : ''}"><div class="grow"><b>${esc(g.name)}</b>${g.members.length > 1 ? ` <span class="tag ad">시리즈 ${g.members.length}작품</span>` : ''}
            ${g.members.length > 1 ? `<div class="small gmem">${g.members.map(m => esc(m.name)).join(' · ')}</div>` : ''}<div class="sub small">${when}</div></div>${st(g)}
          <select class="pop-btn" data-gmonth="${esc(g.key)}" aria-label="${esc(g.name)} 지원금 받은 달">${opts(g).map(k => `<option value="${k}"${k === g.month ? ' selected' : ''}>${my(k)}</option>`).join('')}</select>
          <input type="checkbox" class="switch" data-goff="${esc(g.key)}" ${g.off ? '' : 'checked'} title="계산에 넣기" aria-label="${esc(g.name)} 지원금 계산에 넣기"></div>`; }).join('')}
        <div class="group-row"><div class="grow">매입일·시리즈 찾기<div class="sub small">${GRANT_PROG ? esc(GRANT_PROG) : '작품 댓글 중 내가 처음 단 댓글 날짜를 매입일로, 크랙 작품 정보의 시리즈로 묶음을 정해요. 새 오리지널은 스냅샷 뒤에 알아서 찾아요.'}</div></div><button class="btn" id="gFind" ${GRANT_PROG ? 'disabled' : ''}>${G.list.some(g => g.checked) ? '다시 찾기' : '찾기'}</button></div>
        <div class="group-row"><div class="grow">한 번에 받는 금액</div><label class="numin small-in"><input type="text" inputmode="numeric" id="gAmt" value="${fmt(G.amount)}" aria-label="오리지널 지원금 한 번에 받는 금액"><span>원</span></label></div>
        <div class="group-row"><div class="grow">정산 예상 현금에 이미 들어가 있어요<div class="sub small">켜면 지원금을 따로 더하지 않고 "그중 지원금"으로만 보여 줘요. 잘 모르겠으면 꺼 두세요.</div></div><input type="checkbox" class="switch" id="gInc" ${G.included ? 'checked' : ''}></div>
      </div>`;
  }
  const SRC = { SETTLEMENT: '크리에이터 정산', NON_CREATOR_SETTLEMENT: '일반 정산', PAYBACK_EVENT: '이벤트 페이백' };
  const PST = { COMPLETED: '지급 완료', SCHEDULED: '지급 예정', REQUESTED: '신청됨', PENDING: '처리 중', PROCESSING: '처리 중', FAILED: '실패', CANCELED: '취소', CANCELLED: '취소' };
  let PAYOUT_BUSY = false;
  function payoutSection() {
    const P = DATA.payout, M = MODEL;
    const head = `<div class="sec-h"><h2>받을 돈</h2><span class="sub">${P ? `크랙 출금 정보 · ${ago(P.at)} 확인` : '크랙 출금 화면의 정보'} <button class="link small" id="pRefresh" ${PAYOUT_BUSY ? 'disabled' : ''}>${PAYOUT_BUSY ? '가져오는 중…' : P ? '새로고침' : '가져오기'}</button></span></div>`;
    if (!P) return head + `<div class="group"><div class="group-row sub">스냅샷을 받을 때 다음 지급일, 출금 가능 잔액, 세율, 지급 내역을 같이 가져와요. 지금 가져오려면 오른쪽 위 「가져오기」를 눌러 주세요.</div></div>`;
    const tax = P.taxRate, fc = M.fcMoney, G = M.grant, add = G && G.thisMonth && !G.included ? G.thisMonth : 0;
    const nd = P.nextPayoutDate ? Date.parse(P.nextPayoutDate) : null, dleft = nd ? Math.ceil((H.dayStart(nd) - H.dayStart(Date.now())) / H.DAY) : null;
    const canW = P.withdrawable != null && P.minAmount != null && P.withdrawable >= P.minAmount;
    const tiles = `<div class="group tiles tiles-3">
      ${(() => { const pd = H.pendingPayouts(P); if (pd) { const dl = pd.at ? Math.ceil((H.dayStart(pd.at) - H.dayStart(Date.now())) / H.DAY) : null; return `<div class="tile"><div class="lbl">다음 입금</div><div class="v">${pd.at ? C.dlong(pd.at) : '–'}</div><div class="s"><b class="num" style="color:var(--label)">${fmt(pd.net)}원</b> 들어와요 (세후)${dl != null ? ` · ${dl > 0 ? dl + '일 남음' : dl === 0 ? '오늘' : '곧'}` : ''}</div></div>`; }
        return `<div class="tile"><div class="lbl">다음 입금</div><div class="v sub">없음</div><div class="s">출금 신청한 돈이 없어요${nd ? ` · 지금 신청하면 ${new Date(nd).getMonth() + 1}월 ${new Date(nd).getDate()}일에 들어와요` : ''}</div></div>`; })()}
      <div class="tile"><div class="lbl">출금 가능 잔액</div><div class="v num">${fmt(P.withdrawable)}<span class="sub" style="font-size:13px;font-weight:500">원</span></div><div class="s">${canW ? `<a class="link" href="https://crack.wrtn.ai/crack-cash/withdrawal" target="_blank" rel="noopener">크랙에서 출금 신청하기</a>` : `${fmt(P.minAmount)}원부터 출금할 수 있어요 · 매월 1일 정산 뒤 채워져요`}</div></div>
      <div class="tile"><div class="lbl">${cycName()}월분 실수령 예상</div><div class="v num">${fc && tax != null ? '≈ ' + fmt((fc.value + add) * (1 - tax)) : '–'}<span class="sub" style="font-size:13px;font-weight:500">원</span></div><div class="s">${fc && tax != null ? `월말 예상${add ? '+지원금' : ''} ${C.kfmt(fc.value + add)}원에서 세금 ${(tax * 100).toFixed(1)}% 뺀 값 · ${+H.nextMonthKey(curCyc()).slice(5)}월 1일 정산 뒤 출금해서 받아요` : '월말 예상이 나오면 계산돼요'}</div></div>
    </div>`;
    const L = (P.list || []).slice().sort((a, b) => String(b.payoutAt || b.requestedAt).localeCompare(String(a.payoutAt || a.requestedAt)));
    const byYear = {}; L.filter(x => x.status === 'COMPLETED').forEach(x => { const y = new Date(Date.parse(x.payoutAt || x.requestedAt)).getFullYear(); const o = byYear[y] = byYear[y] || { amount: 0, tax: 0, net: 0, n: 0 }; o.amount += x.amount || 0; o.tax += x.tax || 0; o.net += x.net || 0; o.n++; });
    const dshort = iso => { if (!iso) return '–'; const d = new Date(Date.parse(iso)); return `${String(d.getFullYear()).slice(2)}.${H.pad(d.getMonth() + 1)}.${H.pad(d.getDate())}`; };
    const srcOf = x => (Array.isArray(x.sources) ? x.sources : []).filter(s => s && s.amount), hasSrc = L.some(x => srcOf(x).length);
    const table = L.length ? `<div class="group table-wrap" style="margin-top:10px"><table class="tbl"><thead><tr><th class="l">지급일</th><th class="l">신청일</th><th>신청 금액</th><th>세금</th><th>실수령</th>${hasSrc ? '<th class="l">들어온 곳</th>' : ''}<th class="l">상태</th></tr></thead><tbody>
      ${L.map(x => `<tr style="cursor:default"><td class="l num">${dshort(x.payoutAt)}</td><td class="l num sub">${dshort(x.requestedAt)}</td><td class="num">${fmt(x.amount)}원</td><td class="num sub">−${fmt(x.tax)}원</td><td class="num"><b>${fmt(x.net)}원</b></td>${hasSrc ? `<td class="l small">${srcOf(x).map(s => `${SRC[s.source] || esc(s.source)} ${fmt(s.amount)}`).join(' · ') || '<span class="faint">–</span>'}</td>` : ''}<td class="l small ${x.status === 'COMPLETED' ? 'sub' : x.status === 'FAILED' ? 'down' : ''}">${PST[x.status] || esc(x.status || '')}</td></tr>`).join('')}
      ${Object.keys(byYear).sort().reverse().map(y => `<tr class="sum"><td class="l" colspan="2"><b>${y}년 합계</b> <span class="sub small">${byYear[y].n}번</span></td><td class="num"><b>${fmt(byYear[y].amount)}원</b></td><td class="num"><b>−${fmt(byYear[y].tax)}원</b></td><td class="num"><b>${fmt(byYear[y].net)}원</b></td><td class="l sub small" colspan="${hasSrc ? 2 : 1}">세금 신고 때 원천징수액 확인용</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="group" style="margin-top:10px"><div class="group-row sub">아직 지급 내역이 없어요.</div></div>`;
    return head + tiles + table;
  }
  let GRANT_PROG = '', HOLD = 0;
  async function saveGrant(patch) {
    const g = Object.assign({ months: {}, off: {} }, DATA.settings.grant || {});
    patch(g); await chrome.storage.local.set({ settings: Object.assign({}, DATA.settings, { grant: g }) });
  }
  function drawRevenue() {
    const M = MODEL, R = M.R;
    const el = document.querySelector('[data-chart="rev-daily"]');
    if (el) { const d = H.daily(M.acct.money, R.view, R.end); const full = d.filter(x => !x.partial); C.bars(el, { layers: [{ label: '정산 예상 현금', color: COL('money'), data: d }], avg: full.length ? full.reduce((s, x) => s + x.v, 0) / full.length : null, fmt: n => sfmt(n) + '원', aria: '하루 정산 예상 현금' }); }
    const ee = document.querySelector('[data-chart="rev-eff"]');
    if (ee) { const e = H.efficiency(M.S, R.view, R.end).money; C.bars(ee, { layers: [{ label: '대화 1천 개당 현금', color: COL('money'), data: e.days }], avg: e.per, height: 150, fmt: n => fmt(n) + '원', aria: '날마다 대화 1천 개당 현금' }); }
  }

  // ---------- 페이지: 기록 ----------
  let PICK = new Set();
  function pageRecords() {
    const S = DATA.snaps.slice().reverse();
    return `<div class="drop" id="drop"><b>백업 파일 불러오기</b>펄스에서 내보낸 json 파일을 여기로 끌어다 놓거나 <button class="link" id="pickFiles">파일 고르기</button><input type="file" id="fileIn" accept=".json,application/json" multiple hidden></div>
      <div class="row-actions">
        <button class="btn" id="expAll" ${S.length ? '' : 'disabled'}>전체 내보내기</button>
        <button class="btn danger" id="delSel" ${PICK.size ? '' : 'disabled'}>선택한 기록 지우기${PICK.size ? ` (${PICK.size})` : ''}</button>
        <button class="btn" id="rebuild" title="스냅샷이 지워진 옛 구간까지 비우고, 지금 있는 기록만으로 장부를 다시 만들어요" ${S.length ? '' : 'disabled'}>장부 다시 계산</button>
        <span class="sub small" style="margin-left:auto">기록 ${S.length}개</span>
      </div>
      <div class="group snap-list">${(UI.recAll ? S : S.slice(0, 30)).map(s => `<label class="group-row"><input type="checkbox" data-pick="${esc(s.id)}" ${PICK.has(s.id) ? 'checked' : ''}><span class="grow num">${esc(s.id)}</span><span class="sub small">작품 ${s.works.length}개</span><span class="small ${s.account ? 'sub' : 'down'}" style="width:92px;text-align:right">${s.account ? '정산 정보 있음' : '정산 정보 없음'}</span></label>`).join('') || '<div class="group-row sub">아직 기록이 없어요.</div>'}${!UI.recAll && S.length > 30 ? `<div class="group-row more"><button class="link" data-more="recAll">이전 기록 ${S.length - 30}개 더 보기</button></div>` : ''}</div>
      <p class="note">기록은 이 브라우저(확장 프로그램 저장소)에 보관돼요. 컴퓨터를 옮기거나 브라우저를 지우기 전에 전체 내보내기로 백업해 두세요. 지운 기록이 있어도 그 구간의 수익은 장부에 남아요.</p>`;
  }
  async function importFiles(files) {
    let snaps = [], ledger = null, bad = 0;
    for (const f of files) {
      try { const r = H.parseImport(JSON.parse(await f.text())); snaps = snaps.concat(r.snaps); if (r.ledger) ledger = r.ledger; if (!r.snaps.length && !r.ledger) bad++; } catch (e) { bad++; }
    }
    if (!snaps.length && !ledger) { toast('읽을 수 있는 기록 파일이 없었어요.'); return; }
    const before = DATA.snaps.length;
    const all = H.mergeSnaps(DATA.snaps, snaps);
    const base = ledger && !(DATA.ledger && DATA.ledger.entries.length) ? ledger : (ledger ? { entries: mergeEntries(DATA.ledger.entries, ledger.entries) } : DATA.ledger);
    await chrome.storage.local.set({ snaps: all, ledger: H.rebuildLedger(all, base) });
    const m = Object.assign({}, DATA.meta); m.lastTaken = Math.max(m.lastTaken || 0, ...all.map(s => s.t)); await chrome.storage.local.set({ meta: m });
    toast(`기록 ${all.length - before}개를 더했어요${ledger ? ' · 수익 장부 포함' : ''}${bad ? ` · 읽지 못한 파일 ${bad}개` : ''}`);
  }
  const mergeEntries = (a, b) => { const m = new Map(); a.concat(b).forEach(e => m.set(e.from + '|' + e.to, e)); return [...m.values()]; };
  function exportAll() {
    const S = DATA.snaps; if (!S.length) return;
    const out = { format: 'heunghengpan-all', exported_at: new Date().toISOString(), snapshots: S.map(H.toFileSnap), ledger: DATA.ledger };
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' }));
    a.download = '펄스_전체기록_' + S[S.length - 1].id.replace(/[ :]/g, '_') + '.json'; document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- 페이지: 설정 ----------
  function aiSettings() {
    const c = DATA.aiCfg, P = window.PulseCmtCore.PROVIDERS;
    const pv = c.provider, key = pv && DATA.aiKeys[pv];
    return `<div class="sec-h"><h2>추천 답글 (AI)</h2></div>
      <div class="group"><div class="group-row"><div class="grow">AI<div class="sub small">댓글을 읽고, 작가님이 예전에 단 답글 말투로 초안을 써 줘요. 올리는 건 작가님이 「등록」을 눌렀을 때만이에요.</div></div>${seg('aiProv', [['', '끄기'], ['claude', 'Claude'], ['deepseek', 'DeepSeek']], pv)}</div>
      ${pv ? `<div class="group-row"><div class="grow">모델</div><select id="aiModel" class="cm-sel">${P[pv].models.map(([v, l]) => `<option value="${v}" ${(c.model[pv] || P[pv].models[0][0]) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      <div class="group-row"><div class="grow">${P[pv].name} API 키<div class="sub small">${key ? `저장돼 있어요 (…${esc(key.slice(-4))}). 바꾸려면 새 키를 넣어요.` : '키를 붙여 넣고 저장을 눌러요.'} 키는 이 크롬에만 저장돼요.</div></div><input type="password" id="aiKey" class="cm-sel" style="width:220px" placeholder="${pv === 'claude' ? 'sk-ant-…' : 'sk-…'}" autocomplete="off"><button class="btn" id="aiKeySave">저장</button><button class="btn" id="aiTest" ${key ? '' : 'disabled'}>연결 확인</button></div>
      <div class="group-row" id="aiTestRow" hidden><span class="small" id="aiTestMsg"></span></div>` : ''}
      <div class="group-row"><div class="grow">답글 길이<div class="sub small">「최대한 길게」는 800~950자 분량으로 설정·캐릭터 이야기를 꽉 채워 써요. 「예전 답글만큼」은 내 실제 평균 길이에 맞춰요.</div></div>${seg('aiLen', [['auto', '댓글에 맞추기'], ['short', '짧게'], ['normal', '예전 답글만큼'], ['long', '길게'], ['max', '최대한 길게']], c.length || window.PulseCmtCore.DEFAULT_LEN)}</div>
      <div class="group-row"><div class="grow">답글 열 때 자동으로 초안 쓰기<div class="sub small">꺼 두면 「답글」을 눌렀을 때 빈 칸으로 열리고, 필요할 때만 「추천 답글」을 눌러 쓸 수 있어요.</div></div><input type="checkbox" class="switch" id="aiAutoDraft" ${c.autoDraft === false ? '' : 'checked'}></div>
      <div class="group-row"><div class="grow">작품 설정 참고하기<div class="sub small">답글을 쓸 때 그 작품의 스토리 설정, 시작 설정, 키워드북, 단축어를 읽어서 설정 질문에 정확히 답하고 OOC도 설정에 맞게 짜요. 반전·엔딩은 독자가 묻지 않으면 밝히지 않아요.</div></div><input type="checkbox" class="switch" id="aiUseSet" ${c.useSettings === false ? '' : 'checked'}></div>
      <div class="group-row" style="align-items:flex-start"><div class="grow">말투 메모 <span class="faint small">(선택)</span><div class="sub small">따로 바라는 게 있으면 적어요. 예: "닉네임은 앞 두 글자로 줄여 불러요", "^////^를 자주 써요". 안 적어도 지난 답글에서 배워요.</div></div><textarea id="aiStyle" rows="2" class="cm-style" placeholder="비워 둬도 돼요">${esc(c.style || '')}</textarea></div></div>
      <p class="note">추천 답글을 만들 때 그 댓글 대화, 작가님이 예전에 단 답글 몇 개, (켜 두면) 그 작품 설정이 고른 AI 회사로 보내져요. 요금은 작가님 API 계정에서 나가요. 작품 설정까지 읽으면 Sonnet은 같은 작품 첫 답글이 60원 안팎, 이어지는 답글은 설정을 재사용해서 15원 안팎이에요. Haiku와 DeepSeek는 그 몇 분의 1이에요.</p>`;
  }
  async function saveAI(patch, keys) {
    if (patch) await chrome.storage.local.set({ aiCfg: Object.assign({}, DATA.aiCfg, patch) });
    if (keys) await chrome.storage.local.set({ aiKeys: Object.assign({}, DATA.aiKeys, keys) });
  }
  function pageSettings() {
    const s = DATA.settings;
    return `<div class="sec-h" style="margin-top:12px"><h2>크랙 연결</h2></div>
      <div class="group"><div class="group-row"><span class="dot ${STATUS.loggedIn ? 'ok' : 'no'}"></span><div class="grow">${STATUS.loggedIn ? '크랙에 로그인되어 있어요' : '크랙에 로그인되어 있지 않아요'}<div class="sub small">이 브라우저의 크랙 로그인을 그대로 써요. 따로 로그인 정보를 저장하지 않아요.</div></div><button class="btn" id="openCrack">크랙 열기</button></div></div>
      <div class="sec-h"><h2>자동 스냅샷</h2></div>
      <div class="group"><div class="group-row"><div class="grow">받는 횟수<div class="sub small">브라우저가 켜져 있으면 30분마다 확인해서, 정한 간격이 지났을 때 알아서 받아요.</div></div>${seg('auto', [[0, '끄기'], [1, '하루 1번'], [2, '하루 2번'], [3, '하루 3번']], s.auto)}</div></div>
      <p class="note">비공식 API를 써서, 몇 분마다 받으면 크랙이 요청을 막을 수 있어요. 그래서 하루 3번까지만 고를 수 있고, 막히면 3시간 동안 쉬어요.</p>
      <div class="sec-h"><h2>댓글</h2></div>
      <div class="group"><div class="group-row"><div class="grow">새 댓글 확인<div class="sub small">공개·링크 공개 작품의 새 댓글과 답글을 확인해요. 작품마다 최신 댓글만 읽어서 가벼워요.</div></div>${seg('cmtEvery', [[0, '끄기'], [30, '30분'], [60, '1시간'], [180, '3시간']], s.cmtEvery == null ? 60 : s.cmtEvery)}</div>
      <div class="group-row"><div class="grow">새 댓글에 하트 자동으로 누르기<div class="sub small">새로 확인한 독자 댓글과 답글에 하트를 알아서 눌러요. 내 댓글에는 누르지 않아요.</div></div><input type="checkbox" class="switch" id="autoLike" ${s.autoLike ? 'checked' : ''}></div>
      <div class="group-row"><div class="grow">알림 띄우기<div class="sub small">답글 기다리는 새 댓글이 오면 컴퓨터 알림을 띄워요. 누르면 댓글 화면이 열려요.</div></div><input type="checkbox" class="switch" id="cmtNotify" ${s.cmtNotify === false ? '' : 'checked'}></div></div>
      ${aiSettings()}
      <div class="sec-h"><h2>화면</h2></div>
      <div class="group"><div class="group-row"><div class="grow">모양</div>${seg('theme', [['system', '시스템'], ['light', '라이트'], ['dark', '다크']], s.theme)}</div>
      <div class="group-row"><div class="grow">세이프 버전 합쳐 보기<div class="sub small">"작품명"과 "작품명 ˢᵃᶠᵉᵗʸ"를 한 작품으로 묶어서 봐요.</div></div><input type="checkbox" class="switch" id="grp" ${UI.group ? 'checked' : ''}></div></div>
      <div class="sec-h"><h2>업데이트</h2></div>
      <div class="group"><div class="group-row"><div class="grow">지금 버전 ${esc(chrome.runtime.getManifest().version)}<div class="sub small">${!UPD ? '확인 중…' : !UPD.eligible ? '웹 스토어 설치본은 크롬이 알아서 업데이트해요.' : UPD.available ? `${esc(UPD.latest)} 버전이 나왔어요.` : UPD.error ? `확인하지 못했어요 (${esc(UPD.error)}). 다시 확인을 눌러 주세요.` : !UPD.checkedAt ? '아직 확인 전이에요. 다시 확인을 눌러 주세요.' : `최신 버전이에요 · ${ago(UPD.checkedAt)} 확인. 깃허브를 몇 시간마다 확인해요.`}</div></div>${UPD && UPD.eligible ? `<button class="btn" id="updCheck">다시 확인</button>` : ''}${UPD && UPD.available ? `<button class="btn primary" id="updOpen">업데이트</button>` : ''}</div></div>
      <p class="note" style="margin-top:22px">펄스 ${esc(chrome.runtime.getManifest().version)} · 넉넉한 취향이 클로드와 함께 만들었어요.</p>`;
  }

  // ---------- 작품 상세 시트 ----------
  let SHEET_FROM = null;
  function openSheet(key) { SHEET = key; SHEET_FROM = UI.page; C.hideTip(); render(); $('.main').scrollTop = 0; }
  function closeSheet() { SHEET = null; C.hideTip(); render(); }
  function drawSheet() {
    const f = MODEL && MODEL.fams.find(x => x.key === SHEET); if (!f) { closeSheet(); return; }
    const k = UI.dMetric, M = MODEL, R = M.R, S = M.S;
    const split = f.members.length > 1;
    const href = m => `https://crack.wrtn.ai/${m.type === 'character' ? 'characters/' + m.sourceId + '/detail' : 'detail/' + m.sourceId}`;
    const lm = f.members.filter(m => m.sourceId).sort((a, b) => b.adult - a.adult);
    const links = !lm.length ? '' : split ? '<span class="sub small">크랙에서 보기</span> ' + lm.map(m => `<a class="link small" target="_blank" rel="noopener" href="${href(m)}">${m.adult ? '언세이프' : '세이프'}</a>`).join('<span class="faint small"> · </span>') : `<a class="link small" target="_blank" rel="noopener" href="${href(lm[0])}">크랙에서 보기</a>`;
    const tile = (lbl, v, s) => `<div class="tile"><div class="lbl">${lbl}</div><div class="v num">${v}</div><div class="s num">${s || ''}</div></div>`;
    const V = { public: '공개', private: '비공개', linkonly: '링크 공개' };
    $('#pageTitle').textContent = f.name;
    $('#pageSub').innerHTML = `<span>${esc(periodSub())}</span>${tagsOf(f) ? `<span class="tags">${tagsOf(f)}</span>` : ''}<span>${links}</span>`;
    $('#content').innerHTML = `
      <div class="group tiles" style="margin-top:6px">${tile('총 대화', fmt(f.last.msg), `대화방 ${fmt(f.last.chat)} · 방당 ${f.rroom ? f.rroom.toFixed(1) : '–'}`)}${tile(`${H.PERIODS[UI.period].label} 대화 증가`, sfmt(f.inc), `하루 평균 ${sfmt(f.perDay)}`)}${tile('좋아요', fmt(f.last.like), `${H.PERIODS[UI.period].label} ${sfmt(f.dLike)}`)}${tile(`추정 수익 (${f.unit})`, f.rev > 0.5 ? '≈ ' + fmt(f.rev) : '–', f.revAll > 0.5 ? `장부 전체 ≈ ${fmt(f.revAll)}` : '')}</div>
      <div class="sec-h"><h2>추이</h2>${seg('dMetric', Object.entries(METRICS), k)}</div>
      <div class="group chart-panel"><div class="chart-top"><span style="display:flex;align-items:center;gap:12px">${seg('dview', [['day', '하루씩'], ['rate', '시간당']], UI.dview)}<span class="t">${UI.dview === 'rate' ? `기록 사이 시간당 ${METRICS[k]}` : `하루 ${METRICS[k]} 증가`}</span></span><span class="legend">${UI.dview === 'rate' ? '<span>두 버전 합계 · 칸 너비 = 기록 사이 시간</span>' : `${split ? `<span><span class="sw" style="background:var(--s-unsafe)"></span>언세이프</span><span><span class="sw" style="background:var(--s-safe)"></span>세이프</span>` : ''}<span><span class="hatch"></span>추정</span>`}</span></div><div class="chart" data-chart="sh-daily"></div></div>
      <div class="sec-h"><h2>누적 ${METRICS[k]}</h2></div>
      <div class="group chart-panel"><div class="chart" data-chart="sh-line"></div></div>
      ${split ? `<div class="sec-h"><h2>버전별</h2></div><div class="group table-wrap"><table class="tbl"><thead><tr><th class="l">버전</th><th class="l">상태</th><th>대화</th><th>좋아요</th><th>댓글</th><th>대화방</th><th>방당 대화</th><th>생성일</th></tr></thead><tbody>${f.members.map(m => `<tr style="cursor:default"><td class="l">${m.adult ? '언세이프' : '세이프'}</td><td class="l">${V[m.visibility] || m.visibility}</td><td class="num">${fmt(m.msg)}</td><td class="num">${fmt(m.like)}</td><td class="num">${fmt(m.comment)}</td><td class="num">${fmt(m.chat)}</td><td class="num">${m.chat ? (m.msg / m.chat).toFixed(1) : '–'}</td><td class="sub">${esc(m.created)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
    const mem = split ? f.members.slice().sort((a, b) => b.adult - a.adult) : [f];
    const layers = mem.map(m => ({ label: split ? (m.adult ? '언세이프' : '세이프') : METRICS[k], color: split ? COL(m.adult ? 'unsafe' : 'safe') : COL(k === 'msg' ? 'msg' : k), data: H.daily(H.workPoints(S, split ? [m.id] : f.ids, k), R.view, R.end) }));
    if (UI.dview === 'rate') C.steps(document.querySelector('[data-chart="sh-daily"]'), { pts: H.workPoints(S, f.ids, k), from: R.view, color: COL(k === 'msg' ? 'msg' : k), fmt: sfmt, height: 190 });
    else C.bars(document.querySelector('[data-chart="sh-daily"]'), { layers, fmt: sfmt, height: 190 });
    C.line(document.querySelector('[data-chart="sh-line"]'), { series: [{ label: split ? `${METRICS[k]} (두 버전 합계)` : METRICS[k], color: COL(k === 'msg' ? 'msg' : k), pts: H.workPoints(S, f.ids, k).filter(p => p.t >= R.view - 1) }], fmt, height: 170, aria: `누적 ${METRICS[k]}` });
  }

  // ---------- 대화상자 / 알림 (맥 시트·배너) ----------
  // 툴바 아래로 내려오는 시트. buttons: [{ label, value, primary, danger, lead }] — Enter=기본 버튼, Esc=취소
  function macSheet({ title, body = '', extra = '', buttons, onOpen, onKey }) {
    return new Promise(res => {
      const back = document.createElement('div'); back.className = 'msheet-back';
      back.innerHTML = `<div class="msheet" role="alertdialog" aria-modal="true" aria-label="${esc(title)}"><div class="msheet-b"><img src="icons/128.png" width="52" height="52" alt=""><h2>${esc(title)}</h2>${body ? `<p>${esc(body)}</p>` : ''}${extra ? `<div class="extra">${extra}</div>` : ''}</div>
        <div class="msheet-f">${buttons.map((b, i) => `<button class="btn${b.primary ? ' primary' : ''}${b.danger ? ' danger' : ''}${b.lead ? ' lead' : ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
      document.body.appendChild(back);
      const def = buttons.findIndex(b => b.primary), cancel = buttons.findIndex(b => b.value === undefined || b.value === false);
      const done = v => { back.remove(); document.removeEventListener('keydown', kd, true); res(v); };
      const kd = e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(cancel >= 0 ? buttons[cancel].value : undefined); return; }
        if (onKey && onKey(e, done)) return;
        if (e.key === 'Enter' && def >= 0 && !/TEXTAREA/.test(e.target.tagName)) { e.preventDefault(); done(typeof buttons[def].value === 'function' ? buttons[def].value() : buttons[def].value); }
      };
      document.addEventListener('keydown', kd, true);
      back.onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; const v = buttons[+b.dataset.i].value; done(typeof v === 'function' ? v() : v); };
      if (onOpen) onOpen(back, done); else { const d = back.querySelector('.btn.primary') || back.querySelector('.btn'); if (d) d.focus(); }
    });
  }
  function dialog(title, body, ok, single) {
    return macSheet({ title, body, buttons: (single ? [] : [{ label: '취소', value: false }]).concat([{ label: ok, value: true, primary: true }]) });
  }
  // 숫자 하나 입력받는 시트. 취소 → undefined, 비우고 저장 → 0
  function askNumber(title, body, initial, unit) {
    let inp = null;
    const val = () => +String(inp && inp.value || '').replace(/[^\d]/g, '') || 0;
    return macSheet({ title, body,
      extra: `<label class="numin"><input type="text" class="bare" inputmode="numeric" value="${initial ? Math.round(initial).toLocaleString('ko-KR') : ''}" placeholder="예: 2,000,000" aria-label="${esc(title)}"><span>${esc(unit)}</span></label>
        <div class="qpick" style="justify-content:flex-start">${[1.1, 1.2, 1.3].map(m => `<button class="btn small" data-q="${m}">월말 예상의 ${Math.round(m * 100)}%</button>`).join('')}</div>`,
      buttons: (initial ? [{ label: '목표 지우기', value: 0, danger: true, lead: true }] : []).concat([{ label: '취소', value: undefined }, { label: '저장', value: () => val(), primary: true }]),
      onOpen: back => {
        inp = back.querySelector('input'); inp.focus(); inp.select();
        inp.oninput = () => { const v = val(); const pos = inp.value.length - inp.selectionStart; inp.value = v ? v.toLocaleString('ko-KR') : ''; const p2 = Math.max(0, inp.value.length - pos); inp.setSelectionRange(p2, p2); };
        back.querySelectorAll('[data-q]').forEach(q => q.onclick = e => { e.stopPropagation(); const base = title.includes('캐시') ? MODEL.fcCash : MODEL.fcMoney; if (base) { inp.value = (Math.round(base.value * +q.dataset.q / 10000) * 10000).toLocaleString('ko-KR'); inp.focus(); } });
      },
    });
  }
  async function setGoal(kind) {
    const key = curCyc() + ':' + kind, cur = (DATA.settings.goals || {})[key];
    const m = cycName();
    const v = await askNumber(`${m}월 ${kind === 'money' ? '현금' : '캐시'} 목표`, '정산 예상이 이 금액에 닿으려면 하루에 얼마씩 늘어야 하는지 알려 줘요. 달마다 따로 정해요.', cur, kind === 'money' ? '원' : '캐시');
    if (v === undefined) return;
    const goals = Object.assign({}, DATA.settings.goals || {}); if (v > 0) goals[key] = v; else delete goals[key];
    await chrome.storage.local.set({ settings: Object.assign({}, DATA.settings, { goals }) });
  }
  let toastT = null;
  function toast(t) { const el = $('#toast'); el.innerHTML = `<img src="icons/32.png" alt=""><div><div class="bt">펄스</div><div class="bm">${esc(t)}</div></div>`; el.hidden = true; void el.offsetWidth; el.hidden = false; el.onclick = () => el.hidden = true; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 4500); }

  // ---------- 그리기 ----------
  const calCtx = () => ({ M: MODEL, UI, H, C, seg, COL, esc });
  const PAGES = { overview: ['개요', pageOverview], calendar: ['달력', () => window.PulseCal.page(calCtx())], works: ['작품', pageWorks], comments: ['댓글', () => window.PulseCmt.page(cmtCtx())], revenue: ['수익', pageRevenue], records: ['기록', pageRecords], settings: ['설정', pageSettings] };
  function welcome() {
    return `<div class="welcome"><img src="icons/128.png" width="72" height="72" alt=""><h2>아직 기록이 없어요</h2><p>스냅샷을 하루 몇 번씩 쌓으면 작품별 하루 추이와 이번 달 정산 예상이 여기에 나타나요.</p>
      <div class="group steps">
        <div class="group-row"><span class="n">1</span><div class="grow">크랙에 로그인하기<div class="sub small">이미 로그인되어 있으면 건너뛰어도 돼요.</div></div><button class="btn" id="wCrack">크랙 열기</button></div>
        <div class="group-row"><span class="n">2</span><div class="grow">첫 스냅샷 받기<div class="sub small">작품 수에 따라 1~2분 걸려요.</div></div><button class="btn primary" id="wSnap">스냅샷 받기</button></div>
        <div class="group-row"><span class="n">3</span><div class="grow">자동 스냅샷 켜기<div class="sub small">하루 2번이면 따로 신경 쓸 일 없어요.</div></div><a class="btn" href="#settings">설정 열기</a></div>
      </div>
</div>`;
  }
  const SNAP_BTN = `<button class="tbtn" id="tbSnap" title="크랙에서 지금 기록 받기"><svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M16 10a6 6 0 1 1-1.8-4.3"/><path d="M16.2 3.5v3.2H13"/></svg><span>스냅샷</span></button>`;
  function tools(page) {
    if (page === 'comments') return window.PulseCmt.tools(cmtCtx());
    if (page === 'records' || page === 'settings' || !DATA.snaps.length) return SNAP_BTN;
    if (page === 'revenue' && !['month', 'works'].includes(UI.rtab)) return SNAP_BTN;
    if (page === 'calendar') return window.PulseCal.tools(calCtx()) + SNAP_BTN;
    let t = '';
    if (page === 'works') t += `<label class="search"><svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="8.5" cy="8.5" r="5.5"/><path d="M13 13l4 4"/></svg><input type="search" id="q" placeholder="작품 검색" value="${esc(UI.q)}"></label>` + seg('vis', [['public', '공개'], ['all', '전체']], UI.vis);
    return t + periodSeg() + SNAP_BTN;
  }
  function render() {
    const page = PAGES[UI.page] ? UI.page : 'overview';
    MODEL = build();
    document.querySelectorAll('.nav').forEach(a => a.classList.toggle('on', a.dataset.page === page));
    $('#pageTitle').textContent = PAGES[page][0];
    const empty = !DATA.snaps.length && page !== 'records' && page !== 'settings' && page !== 'comments';
    $('#pageSub').textContent = empty ? '' : page === 'comments' ? window.PulseCmt.sub(cmtCtx()) : (page === 'records' || page === 'settings') ? '' : periodSub();
    $('#tbTools').innerHTML = tools(page);
    const tbs = $('#tbSnap'); if (tbs) tbs.onclick = snapshot;
    if (SHEET && !empty) { $('#tbBack').hidden = false; $('#tbTools').innerHTML = periodSeg(); drawSheet(); drawSide(); return; }
    $('#tbBack').hidden = true;
    $('#content').innerHTML = empty ? welcome() : PAGES[page][1]();
    if (page === 'calendar' && !empty) { $('#pageTitle').textContent = window.PulseCal.title(calCtx()); $('#pageSub').textContent = window.PulseCal.sub(calCtx()); }
    if (!empty) { if (page === 'revenue') drawHeroCharts(); if (page === 'overview') drawDaily(); if (page === 'revenue') drawRevenue(); }
    bindDrop();
    const q = $('#q'); if (q) q.oninput = () => { UI.q = q.value; $('#content').innerHTML = pageWorks(); };
    if (page === 'comments') { bindCmtInputs(); window.PulseCmt.fold(); LAST_SIG = cmtSig(); markSeen(); }
    drawSide();
  }
  function bindDrop() {
    const d = $('#drop'), fi = $('#fileIn'), pk = $('#pickFiles');
    if (pk) pk.onclick = () => fi.click();
    if (fi) fi.onchange = () => { importFiles([...fi.files]); fi.value = ''; };
    if (!d) return;
    d.ondragover = e => { e.preventDefault(); d.classList.add('over'); };
    d.ondragleave = () => d.classList.remove('over');
    d.ondrop = e => { e.preventDefault(); d.classList.remove('over'); importFiles([...e.dataTransfer.files].filter(f => /\.json$/i.test(f.name))); };
  }

  // ---------- 이벤트 ----------
  document.addEventListener('click', async e => {
    const t = e.target;
    const sb = t.closest('[data-seg] button');
    if (sb) {
      const name = sb.closest('[data-seg]').dataset.seg, v = sb.dataset.v;
      if (name === 'aiProv') { await saveAI({ provider: v }); return; }
      if (name === 'aiLen') { await saveAI({ length: v }); toast(v === 'max' ? '800~950자 분량으로 꽉 채워 써요' : v === 'auto' ? '댓글 밀도에 맞춰 호흡을 조절해 써요' : v === 'long' ? '600~800자 분량으로 넉넉하게 써요' : v === 'short' ? '짧은 답글로 써요' : '예전 답글 평균 길이에 맞춰 써요'); return; }
      if (name === 'cmtEvery') { await chrome.storage.local.set({ settings: Object.assign({}, DATA.settings, { cmtEvery: +v }) }); toast(+v ? `새 댓글을 ${+v >= 60 ? +v / 60 + '시간' : v + '분'}마다 확인해요` : '댓글 자동 확인을 껐어요'); return; }
      if (name === 'auto' || name === 'theme') { const s = Object.assign({}, DATA.settings, { [name]: name === 'auto' ? +v : v }); await chrome.storage.local.set({ settings: s }); if (name === 'theme') window.hhApplyTheme(v); if (name === 'auto' && +v) toast(`자동 스냅샷: 하루 ${v}번`); return; }
      if (name === 'calview' || name === 'calmetric') { UI.cal = UI.cal || {}; UI.cal[name === 'calview' ? 'view' : 'metric'] = v; saveUI(); render(); return; }
      UI[name] = v; saveUI(); if (name === 'dMetric') drawSheet(); else render(); return;
    }
    if (UI.page === 'comments') {
      const S = CM(), g = k => { const el = t.closest('[data-' + k + ']'); return el ? el.dataset[k.replace(/-([a-z])/g, (m, c) => c.toUpperCase())] : null; };
      if (t.closest('#cCheck')) { checkComments(); return; }
      let id;
      if ((id = g('creply'))) {
        const prevOpen = S.open;
        S.open = S.open === id ? null : id; S.err[id] = '';
        if (prevOpen && prevOpen !== id) patchCard(prevOpen);
        if (S.open === id && !S.drafts[id]) {
          const T = DATA.cmt.threads[id]; S.ctx = cmtCtx();
          const sg = T && window.PulseCmt.freshSugg(T);
          if (sg) S.drafts[id] = sg.reply;
          else if (DATA.ai.on && DATA.ai.autoDraft && T && window.PulseCmtCore.level(T)) { patchCard(id); askAI(id); return; }
        }
        patchCard(id); const ta = document.querySelector(`[data-cdraft="${CSS.escape(id)}"]`); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } return;
      }
      if ((id = g('csend'))) { sendReply(id); return; }
      if ((id = g('caicancel'))) { S.req[id] = (S.req[id] || 0) + 1; S.ai[id] = {}; patchCard(id); const ta = document.querySelector(`[data-cdraft="${CSS.escape(id)}"]`); if (ta) ta.focus(); return; }
      if ((id = g('cundo'))) { const h = S.hist[id]; if (h && h.length) { S.drafts[id] = h.pop(); S.err[id] = ''; patchCard(id); const ta = document.querySelector(`[data-cdraft="${CSS.escape(id)}"]`); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } } return; }
      if ((id = g('caskgo'))) { const v = (S.ask[id] || '').trim(); if (!v) { const i = document.querySelector(`[data-cask="${CSS.escape(id)}"]`); if (i) i.focus(); toast('어떻게 고칠지 적어 주세요'); return; } askAI(id, '', v); return; }
      { const ch = t.closest('[data-chint]'); if (ch) { askAI(ch.dataset.chint, '', ch.dataset.text); return; } }
      if ((id = g('cai'))) { askAI(id, t.closest('[data-cai]').dataset.hint); return; }
      if (t.closest('#cAiAll')) { askAIAll(); return; }
      if (t.closest('#cLikeAll')) { if (S.likeAll) return; S.likeAll = '준비 중…'; drawComments(); let r = null; try { r = await send({ type: 'likeAll' }); } catch (e) { r = { ok: false, error: String(e) }; } S.likeAll = ''; await load(); drawComments(); if (!r) { needReload(); return; } toast(r.ok ? (r.done ? `하트 ${r.done}개를 눌렀어요${r.fail ? ` (${r.fail}개 실패)` : ''}` : '새로 누를 하트가 없어요') : (r.error || '하트를 누르지 못했어요')); return; }
      { const rl = t.closest('[data-rlike]'); if (rl) { const tid = rl.dataset.rlike, rid = rl.dataset.rid, T = DATA.cmt.threads[tid], R = T && (T.replies || []).find(x => x.id === rid); if (!R) return; S.busy[rid] = 1; patchCard(tid); const r = await send({ type: 'likeComment', id: tid, rid, on: !R.liked }); S.busy[rid] = 0; await load(); patchCard(tid); LAST_SIG = cmtSig(); if (!r || !r.ok) toast((r && r.error) || '좋아요를 바꾸지 못했어요'); return; } }
      if (t.closest('[data-goset]')) { location.hash = '#settings'; return; }
      if ((id = g('cmore'))) { S.expanded.add(id); patchCard(id); return; }
      if ((id = g('cdone'))) { S.kept.set(id, window.PulseCmtCore.level(DATA.cmt.threads[id]) || 'reply'); if (S.open === id) S.open = null; await send({ type: 'cmtDone', id }); await load(); patchCard(id); drawNavCount(); syncCmtCounts(); LAST_SIG = cmtSig(); toast('목록에서 뺐어요. 새 답글이 달리면 다시 나와요'); return; }
      if ((id = g('clike'))) { const T = DATA.cmt && DATA.cmt.threads[id]; if (!T) return; S.busy[id] = 'like'; patchCard(id); const r = await send({ type: 'likeComment', id, on: !T.liked }); S.busy[id] = null; await load(); patchCard(id); LAST_SIG = cmtSig(); if (!r || !r.ok) toast((r && r.error) || '좋아요를 바꾸지 못했어요'); return; }
      const go = t.closest('[data-seg-go]'); if (go) { UI.cview = go.dataset.segGo; saveUI(); render(); return; }
    }
    const more = t.closest('[data-more]');
    if (more) { UI[more.dataset.more] = true; render(); return; }
    const th = t.closest('th[data-sort]');
    if (th) { const k = th.dataset.sort; if (UI.sortKey === k) UI.sortDir *= -1; else { UI.sortKey = k; UI.sortDir = k === 'name' || k === 'created' ? 1 : -1; } saveUI(); render(); return; }
    if (UI.page === 'calendar' && MODEL && MODEL.S.length && t.closest('[data-cal],[data-day],[data-week]') && window.PulseCal.onClick(calCtx(), t)) { saveUI(); render(); return; }
    const fam = t.closest('[data-fam]');
    if (fam && !t.closest('a')) { openSheet(fam.dataset.fam); return; }
    if (t.closest('#tbBack')) { closeSheet(); return; }
    if (t.id === 'openCrack' || t.id === 'wCrack') { send({ type: 'openCrack' }); return; }
    const gb = t.closest('[data-goal]'); if (gb) { setGoal(gb.dataset.goal); return; }
    if (t.id === 'pRefresh') { PAYOUT_BUSY = true; render(); const r = await send({ type: 'refreshPayout' }); PAYOUT_BUSY = false; await load(); render(); toast(r && r.ok ? `지급 정보를 가져왔어요 · 내역 ${r.count}건` : r && r.login ? '크랙에 로그인되어 있지 않아요' : `가져오지 못했어요${r && r.error ? ' (' + r.error + ')' : ''}`); return; }
    if (t.id === 'gFind') { GRANT_PROG = '댓글 확인 중…'; render(); const r = await send({ type: 'findGrantDates', force: true }); GRANT_PROG = ''; await load(); render(); toast(r && r.ok ? `작품 ${r.checked}개 중 ${r.found}개의 매입일을 찾았어요` : (r && r.error) || '찾지 못했어요'); return; }
    if (t.id === 'wSnap') { snapshot(); return; }
    if (t.id === 'updOpen') { send({ type: 'openUpdate' }); return; }
    if (t.id === 'updCheck') { t.disabled = true; t.textContent = '확인 중…'; UPD = await send({ type: 'updateStatus', force: true }); render(); toast(UPD && UPD.available ? `${UPD.latest} 버전이 나왔어요. 왼쪽 아래 업데이트를 눌러 주세요` : UPD && UPD.error ? `확인하지 못했어요 (${UPD.error})` : '최신 버전이에요'); return; }
    if (t.id === 'expAll') { exportAll(); return; }
    if (t.id === 'aiKeySave') { const k = ($('#aiKey').value || '').trim(); if (!k) { toast('키를 붙여 넣어 주세요'); return; } await saveAI(null, { [DATA.aiCfg.provider]: k }); toast('API 키를 저장했어요. 「연결 확인」으로 확인해 보세요'); return; }
    if (t.id === 'aiTest') { const pv = DATA.aiCfg.provider, row = $('#aiTestRow'), msg = $('#aiTestMsg'); row.hidden = false; msg.className = 'small'; msg.textContent = '확인하는 중…'; t.disabled = true;
      let r = null; try { r = await send({ type: 'aiTest', provider: pv, model: DATA.aiCfg.model[pv] || $('#aiModel').value, key: DATA.aiKeys[pv] }); } catch (e) { r = { ok: false, error: String(e) }; }
      t.disabled = false; if (!r) { needReload(); return; } msg.className = r.ok ? 'small up' : 'small down'; msg.textContent = r.ok ? '✓ 연결됐어요. 댓글 화면에서 답글을 누르면 추천 답글이 들어가요.' : r.error; return; }
    if (t.id === 'rebuild') { if (await dialog('장부를 다시 계산할까요?', '지금 남아 있는 기록만으로 구간 장부를 새로 만들어요. 지운 기록 구간에서 쌓였던 수익은 사라져요.', '다시 계산')) await chrome.storage.local.set({ ledger: H.rebuildLedger(DATA.snaps, null) }); return; }
    if (t.id === 'delSel') {
      if (!PICK.size) return;
      if (!(await dialog(`기록 ${PICK.size}개를 지울까요?`, '지운 기록은 되돌릴 수 없어요. 그 구간의 수익은 장부에 남아요.', '지우기'))) return;
      const keep = DATA.snaps.filter(s => !PICK.has(s.id)); PICK = new Set();
      await chrome.storage.local.set({ snaps: keep, ledger: H.rebuildLedger(keep, DATA.ledger) }); return;
    }
  });
  document.addEventListener('change', e => {
    const t = e.target, d = t.dataset || {};
    if (d.gmonth) { saveGrant(g => { g.months[d.gmonth] = t.value; }); return; }
    if (d.goff) { HOLD = Date.now() + 240; saveGrant(g => { if (t.checked) delete g.off[d.goff]; else g.off[d.goff] = true; }); return; }
    if (t.id === 'gInc') { HOLD = Date.now() + 240; saveGrant(g => { g.included = t.checked; }); return; }
    if (t.id === 'gAmt') { const v = +String(t.value).replace(/[^\d]/g, ''); saveGrant(g => { g.amount = v > 0 ? v : 300000; }); return; }
    const p = e.target.dataset && e.target.dataset.pick;
    if (p) { if (e.target.checked) PICK.add(p); else PICK.delete(p); const b = $('#delSel'); if (b) { b.disabled = !PICK.size; b.textContent = '선택한 기록 지우기' + (PICK.size ? ` (${PICK.size})` : ''); } return; }
    if (e.target.id === 'aiModel') { saveAI({ model: Object.assign({}, DATA.aiCfg.model, { [DATA.aiCfg.provider]: e.target.value }) }); return; }
    if (e.target.id === 'autoLike') { chrome.storage.local.set({ settings: Object.assign({}, DATA.settings, { autoLike: e.target.checked }) }); toast(e.target.checked ? '새 댓글에 하트를 자동으로 눌러요' : '자동 하트를 껐어요'); return; }
    if (e.target.id === 'aiUseSet') { saveAI({ useSettings: e.target.checked }); return; }
    if (e.target.id === 'aiAutoDraft') { saveAI({ autoDraft: e.target.checked }); return; }
    if (e.target.id === 'aiStyle') { saveAI({ style: e.target.value.trim().slice(0, 600) }); toast('말투 메모를 저장했어요'); return; }
    if (e.target.id === 'cmtNotify') { chrome.storage.local.set({ settings: Object.assign({}, DATA.settings, { cmtNotify: e.target.checked }) }); return; }
    if (e.target.id === 'grp') { UI.group = e.target.checked; saveUI(); setTimeout(render, 220); }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.querySelector('.msheet-back')) {
      if (SHEET) { closeSheet(); return; }
      if (UI.page === 'comments' && CM().open) { const id = CM().open; CM().open = null; patchCard(id); return; }
    }
    if (UI.page === 'calendar' && !SHEET && MODEL && MODEL.S.length && !/INPUT|SELECT|TEXTAREA/.test((e.target.tagName || '')) && { ArrowLeft: 1, ArrowRight: 1, ArrowUp: 1, ArrowDown: 1 }[e.key]) { e.preventDefault(); window.PulseCal.move(calCtx(), { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]); render(); }
    if (e.key === 'Enter' && e.target.dataset && e.target.dataset.fam) openSheet(e.target.dataset.fam);
  });
  window.addEventListener('hashchange', () => { UI.page = location.hash.slice(1) || 'overview'; if (UI.page === 'comments') { CM().seenView = null; CM().kept.clear(); } SHEET = null; render(); $('.main').scrollTop = 0; });
  $('.main').addEventListener('scroll', () => $('.toolbar').classList.toggle('scrolled', $('.main').scrollTop > 4));
  let rz = null; new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(() => { if (!MODEL || !MODEL.R) return; if (UI.page === 'revenue') drawHeroCharts(); if (UI.page === 'overview') drawDaily(); if (UI.page === 'revenue') drawRevenue(); if (SHEET) drawSheet(); }, 120); }).observe($('#content'));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') markSeen(); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => render());

  if (hasChrome) {
    chrome.storage.onChanged.addListener(async (ch, area) => { if (area !== 'local') return; const wait = HOLD - Date.now(); if (wait > 0) await new Promise(r => setTimeout(r, wait)); await load(); if (UI.page === 'comments' && Object.keys(ch).every(k => k === 'aiCfg')) return; if (Object.keys(ch).every(k => k === 'cmtSugg')) { if (UI.page === 'comments' && !CM().open && !CM().aiAll) drawComments(); return; } if (ch.cmt && Object.keys(ch).length === 1) { drawNavCount(); const sig = cmtSig(); if (sig === LAST_SIG) return; LAST_SIG = sig; if (UI.page === 'comments' && !CM().open && !CM().checking && !(document.activeElement && document.activeElement.id === 'cq')) drawComments(); return; } if (ch.settings && !ch.snaps && !ch.ledger) { if (UI.page === 'records') drawSide(); else render(); return; } render(); refreshStatus(); });
    if (chrome.runtime && chrome.runtime.onMessage) chrome.runtime.onMessage.addListener(m => { if (m.type === 'progress') { STATUS.run = m.run; drawSide(); } if (m.type === 'done') refreshStatus(); if (m.type === 'likeProgress' && UI.page === 'comments' && CM().likeAll && m.text) { CM().likeAll = m.text; const el = [...document.querySelectorAll('.cm-top .cm-spin')].find(x => x.textContent.startsWith('♥')); if (el) el.textContent = '♥ ' + m.text; } if (m.type === 'aiProgress' && UI.page === 'comments' && CM().aiAll) { if (m.text) { CM().aiAll = m.text; const el = document.querySelector('.cm-top .cm-spin'); if (el) el.textContent = '✨ ' + m.text; } } if (m.type === 'cmtProgress' && UI.page === 'comments' && CM().checking) { CM().prog = m.text; const b = document.querySelector('#cCheck span') || document.querySelector('#cCheck'); if (b && m.text) b.textContent = m.text; } if (m.type === 'grantProgress' && UI.page === 'revenue') { GRANT_PROG = m.text; const el = document.querySelector('#gFind'); if (el) { el.disabled = !!m.text; el.closest('.group-row').querySelector('.sub').textContent = m.text || '다 찾았어요'; } } });
  }

  (async function start() {
    UI.page = location.hash.slice(1) || 'overview';
    if (UI.cal) UI.cal.sel = null; UI.ledAll = UI.recAll = false;
    await load(); render(); await refreshStatus(); setInterval(refreshStatus, 60000);
    try { const cs = await send({ type: 'cmtStatus' }); if (!cs && UI.page === 'comments') needReload(); } catch (e) {}
    // 시리즈나 매입일을 아직 모르는 오리지널 작품이 있으면 조용히 한 번 찾아 둠
    try { if (MODEL && MODEL.grant && MODEL.grant.list.some(g => !g.seriesChecked || !g.checked) && STATUS.loggedIn) send({ type: 'findGrantDates' }); } catch (e) {}
  })();
})();
