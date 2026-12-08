// 펄스 추천 답글 — 댓글을 읽고, 작가가 예전에 단 답글 말투로 초안을 써 줌. (백그라운드에서만 씀)
// 답글은 초안일 뿐, 작가가 보고 고친 뒤 「등록」을 눌러야 크랙에 올라감.
(function (root) {
  'use strict';
  const CK = root.PulseCmtCore;
  const PROVIDERS = CK.PROVIDERS;
  // UTF-16 서로게이트 쌍(이모지 등)이 중간에서 잘리면 JSON 이스케이프(\uD8xx 단독) 오류가 나므로 안전하게 정리
  const cleanUtf = s => String(s || '').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
  const clip = (s, n) => {
    s = String(s || '').replace(/\s+\n/g, '\n').trim();
    if (s.length > n) {
      let cut = n;
      if (cut > 0 && s.charCodeAt(cut - 1) >= 0xD800 && s.charCodeAt(cut - 1) <= 0xDBFF) cut--;
      s = s.slice(0, cut) + '…';
    }
    return cleanUtf(s);
  };
  const baseWork = s => String(s || '').replace(/\s*ˢᵃᶠᵉᵗʸ\s*$/, '');
  const lenBucket = s => { const n = String(s || '').trim().length; return n < 35 ? 0 : n < 140 ? 1 : 2; };
  const wantsMax = (len, hint) => len === 'max' || /최대|많이|길게|꽉|800|900|1000|풍성|가득/.test(String(hint || ''));

  // 작가가 실제로 단 답글을 (독자가 한 말 → 작가 답글) 짝으로 모음.
  // 답글 원문을 380자에서 자르지 않고 최대 1000자(크랙 한도)까지 통째로 살려 실제 말투·끝맺음·호흡을 그대로 학습.
  function examples(C, T, max = 8, preferLong = false) {
    const p = CK.pending(T);
    const curText = p.replies.length ? p.replies[p.replies.length - 1].text : T.text;
    const curQ = CK.isQuestion(curText), curB = lenBucket(curText), curW = baseWork(T.work);
    const pairs = [];
    for (const X of Object.values(C.threads || {})) {
      if (X.id === T.id) continue;
      const msgs = [{ nick: X.nick, mine: X.mine, text: X.text, at: X.at }].concat(X.replies || []);
      const same = X.sid === T.sid || baseWork(X.work) === curW;
      for (let i = 1; i < msgs.length; i++) {
        const m = msgs[i];
        const rtxt = String(m.text || '').trim();
        if (!m.mine || rtxt.length < 8) continue;
        const prev = msgs.slice(0, i).reverse().find(x => !x.mine); if (!prev) continue;
        const lenScore = preferLong
          ? (rtxt.length >= 250 ? 4 : rtxt.length >= 120 ? 2 : 0)
          : (lenBucket(prev.text) === curB ? 2 : 0);
        const score = (same ? 4 : 0) + (CK.isQuestion(prev.text) === curQ ? 2 : 0) + lenScore;
        pairs.push({ same, score, at: CK.ts(m.at), work: X.work, reader: prev.nick, said: clip(prev.text, 500), reply: clip(rtxt, 1000) });
      }
    }
    pairs.sort((a, b) => (b.score - a.score) || (b.at - a.at));
    const picked = [], seenOpen = new Set();
    for (const x of pairs) {
      const head = x.reply.replace(/\s+/g, ' ').slice(0, 14);
      if (seenOpen.has(head) && pairs.length > max) continue;
      seenOpen.add(head); picked.push(x);
      if (picked.length >= max) break;
    }
    return picked;
  }
  // 같은 작품에서 최근에 쓴 답글·방금 만든 초안의 도입을 모아 겹치지 않게 유도
  function avoidOpenings(C, T, extra = []) {
    const curW = baseWork(T.work), out = [], seen = new Set();
    const add = txt => {
      const s = String(txt || '').split(/\n/)[0].replace(/\s+/g, ' ').trim();
      if (s.length < 6) return;
      const cut = s.length > 24 ? s.slice(0, 24) + '…' : s;
      if (seen.has(cut)) return;
      seen.add(cut); out.push(cut);
    };
    extra.forEach(add);
    const mine = [];
    for (const X of Object.values(C.threads || {})) {
      if (X.id === T.id || (X.sid !== T.sid && baseWork(X.work) !== curW)) continue;
      for (const r of X.replies || []) if (r.mine && r.text) mine.push({ at: CK.ts(r.at), text: r.text });
    }
    mine.sort((a, b) => b.at - a.at).slice(0, 4).forEach(x => add(x.text));
    return out.slice(0, 5);
  }
  const myNick = C => { for (const X of Object.values(C.threads || {})) { if (X.mine) return X.nick; const r = (X.replies || []).find(r => r.mine && r.nick); if (r) return r.nick; } return ''; };

  // 크랙 작품 설정(/stories/me/{id})을 AI가 읽을 글로. 길면 잘라서 3만 자 안쪽.
  function settingsText(d) {
    if (!d) return '';
    const out = [], seenKb = new Set();
    if (d.description) out.push(`[작품 소개]\n${clip(d.description, 1500)}`);
    if (d.customPrompt) out.push(`[스토리 설정 (프롬프트)]\n${clip(d.customPrompt, 12000)}`);
    for (const st of d.startingSets || []) {
      const parts = [`[시작 설정: ${st.name || '이름 없음'}]`];
      if (st.situationPrompt) parts.push(`상황: ${clip(st.situationPrompt, 1500)}`);
      if (st.playGuide) parts.push(`플레이 가이드: ${clip(st.playGuide, 800)}`);
      const im = (st.initialMessages || [])[0]; if (im) parts.push(`첫 메시지: ${clip(typeof im === 'string' ? im : im.content || JSON.stringify(im), 700)}`);
      out.push(parts.join('\n'));
      const kb = (st.keywordBook || []).concat(d.keywordBook || []).filter(k => { const key = (k.name || '') + '|' + (k.prompt || ''); if (seenKb.has(key)) return false; seenKb.add(key); return true; });
      if (kb.length) out.push(`[키워드북${(d.startingSets || []).length > 1 ? ` · ${st.name}` : ''}]\n` + kb.map(k => `- ${k.name || ''}${(k.keywords || []).length ? ` (${k.keywords.join(', ')})` : ''}: ${clip(k.prompt, 500)}`).join('\n'));
    }
    if ((d.shortcutCommands || []).length) out.push('[단축어] (독자가 채팅에 /이름 으로 씀)\n' + d.shortcutCommands.map(c => `- /${c.name}${c.description ? ` · ${c.description}` : ''}: ${clip(c.prompt, 160)}`).join('\n'));
    if (d.pinnedComment) out.push(`[작가 고정 댓글] (독자에게 "고정 댓글 참고"라고 안내할 수 있어요)\n${clip(d.pinnedComment, 2500)}`);
    if (d.updateInfo && d.updateInfo.releaseNote) out.push(`[최근 업데이트 메모] ${clip(d.updateInfo.releaseNote, 300)}`);
    return clip(out.join('\n\n'), 30000);
  }
  const LENGTH = {
    auto: '- 분량: 독자 댓글의 밀도에 맞춰 조절해. 짧은 감상엔 1~3줄, 질문엔 답변 중심, 긴 후기·장면 이야기엔 구체적인 캐릭터·설정 이야기를 풀어서 400~650자 정도로 써.',
    short: '- 분량: 1~2줄(150자 안팎)로 간결하게.',
    normal: avg => `- 분량: 앞선 작가 실제 답글의 평소 길이(평균 약 ${avg}자)와 호흡 그대로 맞춰 써.`,
    long: '- 분량: 공백 포함 600~800자로 넉넉하고 알차게 써. 450자 미만으로 성의 없이 끊지 말고, 아래 구체적 재료(장면 반응·캐릭터 디테일·설정 비하인드·플레이 팁)로 밀도 있게 채워.',
    max: '- 분량(필수): 크랙 댓글 한도(1000자)에 가깝게 공백 포함 **800~950자**로 꽉 채워 써. 절대로 500~600자에서 대충 마무리하지 마. 분량을 늘릴 때 뜬구름 잡는 추상 칭찬이나 인사 반복은 절대 금지하고, 독자가 말한 장면·캐릭터 하나하나에 대한 구체적 수다 + 작품 설정 속 실제 디테일·성격 근거·플레이 팁·재밌는 반응 포인트를 촘촘하게 풀어 넣어.',
  };
  function buildPrompt(C, T, { hint = '', style = '', prev = '', settings = '', length = CK.DEFAULT_LEN, avoid = [] } = {}) {
    const me = myNick(C) || '작가';
    const effLen = wantsMax(length, hint) ? 'max' : (length || CK.DEFAULT_LEN);
    const ex = examples(C, T, 8, effLen === 'long' || effLen === 'max');
    const avgLen = ex.length ? Math.round(ex.reduce((s, e) => s + e.reply.length, 0) / ex.length) : 250;
    const w = (C.works && C.works[T.sid]) || {};
    const msgs = [{ nick: T.nick, mine: T.mine, text: T.text, at: T.at }].concat(T.replies || []);
    const convo = msgs.slice(-12).map(m => `[${m.mine ? '작가(나)' : m.nick}] ${clip(m.text, 950)}`).join('\n');
    const p = CK.pending(T);
    const target = p.replies.length ? p.replies.map(r => r.nick).filter((v, i, a) => a.indexOf(v) === i).join(', ') : T.nick;
    const skips = avoidOpenings(C, T, avoid);
    const lenRule = typeof LENGTH[effLen] === 'function' ? LENGTH[effLen](avgLen) : (LENGTH[effLen] || LENGTH.auto);
    const system = [
      `너는 크랙(AI 캐릭터 채팅 플랫폼) 작가 「${me}」 본인이 되어 댓글 답글을 써.`,
      '',
      '가장 중요한 규칙 (말투 복제):',
      '- 앞선 대화(assistant 답변들)가 전부 「작가 본인이 실제로 썼던 댓글」이야. 그 말투·종결어미(반말/존댓말/해요체/줄임말/어미 버릇)·이모티콘·웃음(ㅋㅋ/ㅎㅎ/ㅠ)·줄바꿈 습관·텐션·호칭을 **그대로 복제**해.',
      '- 작가가 원래 텐션이 높거나 이모티콘을 많이 쓰면 그대로 따르고, 건조하면 건조하게 따라 해. AI 특유의 점잖고 매끈한 표준어/상담원체로 덮어씌우지 마.',
      lenRule,
      '- 답글 본문은 크랙 한도(1000자)를 넘기지 말고 950자 안에서 끝까지 완결해.',
      '',
      '뜬구름·작위적 AI 말투 절대 금지:',
      '- 아래 같은 추상적·평론가식·고객센터식 표현 금지: "입체적인 매력", "깊이 있는 해석", "섬세한 시선", "감정선과 여운", "서사", "소중한 후기", "따뜻한 응원", "큰 힘이 됩니다", "함께 설레", "마음이 몽글", "행복한 플레이 되세요", "앞으로도 많은 사랑/관심", "기대해 주세요", "~하시는 모습이 인상적이에요", "~을/를 잘 캐치해 주셨네요".',
      '- 독자 댓글을 요약·복창하는 앵무새 화법 금지 ("○○ 장면을 보시고 △△하셨군요!", "□□ 때문에 속상하셨다니 저도 마음이 아프네요" 금지). 설명하지 말고 바로 대화하듯 반응해.',
      '- [과장된 공감 → 본론 → 응원 마무리] 같은 기계적 3단 공식 금지.',
      '',
      '내용을 구체적이고 알차게 채우는 법:',
      '- 추상 명사("매력", "케미", "감정선") 대신 **실제 캐릭터 이름, 행동, 대사, 상황**으로 말해.',
      settings
        ? '- 아래 「작품 설정」은 작가가 직접 쓴 실제 설정이야. 분량을 채우거나 질문에 답할 때, 설정에 실제로 적힌 캐릭터 성격·습관·관계·상황·단축어·키워드북 디테일을 구체적으로 꺼내서 "원래 얘가 이럴 때 ~하는 애라~" 식으로 생생하게 풀어 줘. 설정에 없는 내용은 절대 지어내지 마.\n- 숨은 반전·엔딩 조건·핵심 비밀은 독자가 직접 묻지 않으면 먼저 스포일러하지 마. 물어봐도 스포가 크면 살짝 힌트만 줘.\n- 설정에도 없고 작가만 아는 것(업데이트·공개 일정, 차기작 계획, 오류 원인·수정 여부 등)은 지어내지 말고 【작가 확인: 무엇을 적을지】로 비워 둬.'
        : '- 작가만 아는 사실(업데이트·공개 일정, 설정 정답, 숨겨진 루트, 차기작 계획, 오류 원인 등)은 지어내지 말고 【작가 확인: 무엇을 적을지】로 비워 둬.',
      '- 독자가 캐릭터 이상 행동·검열·전개 꼬임을 말하면, 작품 설정에 맞춰 바로 붙여 쓸 OOC나 유저노트 문구를 구체적으로 만들어 안내해 줘.',
      '- 지킬 수 없는 약속이나 과한 사과는 하지 마. 독자가 다른 독자에게 단 말이면 작가가 낄 부분만 답해.',
      style ? `- 작가가 직접 적어 둔 말투 메모 (최우선 반영): ${clip(style, 600)}` : '',
      '',
      '반드시 아래 형식 그대로만 답해. 앞뒤에 설명이나 코드블록을 붙이지 마.\n요약: 독자가 원하는 것을 한 줄로 (25자 안팎)\n종류: 질문, 후기, 요청, 제보, 인사, 기타 중 하나\n===\n(여기부터 끝까지 답글 본문. 따옴표나 줄바꿈은 자유)',
    ].filter(x => x !== '').join('\n');

    // 실제 작가 답글을 multi-turn (user -> assistant) 대화로 넣어 AI가 작가의 진짜 어투·리듬·분량을 직접 모사하게 함
    const messages = [];
    for (const e of ex) {
      const k = CK.isQuestion(e.said) ? '질문' : '후기';
      messages.push({ role: 'user', content: `작품: 「${e.work}」\n[${e.reader}] ${e.said}` });
      messages.push({ role: 'assistant', content: `요약: ${clip(e.said.replace(/\s+/g, ' '), 24)}\n종류: ${k}\n===\n${e.reply}` });
    }
    const user = [
      skips.length ? '## 최근에 이미 쓴 도입 (복붙처럼 보이지 않게 표현이 겹치지 말 것)\n' + skips.map(s => `- ${s}`).join('\n') : '',
      `## 지금 답할 댓글\n${T.type === 'feed' ? `작가가 올린 피드 글에 달린 댓글이야.${w.desc ? `\n피드 글 내용:\n${clip(w.desc, 1500)}` : ''}` : `작품: 「${T.work}」${w.desc ? `\n작품 소개: ${clip(w.desc, 300)}` : ''}`}\n대화 (오래된 것부터):\n${convo}\n\n답할 상대: ${target}${p.replies.length ? ' (작가의 마지막 답글 뒤에 단 말에 답해)' : ''}`,
      prev ? `## 방금 쓴 초안\n${clip(prev, 1000)}` : '',
      hint ? `## 이번 요청 (반드시 최우선 반영)\n${hint}` : '',
    ].filter(Boolean).join('\n\n');
    messages.push({ role: 'user', content: user });
    return { system, user, messages, effLen, examples: ex.length, settings: settings ? `## 작품 설정 · 「${T.work}」\n${settings}` : '' };
  }

  function parse(text) {
    const raw = String(text || '').replace(/^\s*```\w*\s*\n?/, '').replace(/\n?```\s*$/, '').trim();
    const sep = raw.match(/^\s*(?:===+|---+)\s*$/m);
    if (sep) {
      const head = raw.slice(0, sep.index), body = raw.slice(sep.index + sep[0].length).replace(/^\s*\n/, '').trim();
      const hv = k => { const m = head.match(new RegExp('^\\s*' + k + '\\s*[:：]\\s*(.+)$', 'm')); return m ? m[1].trim() : ''; };
      if (body) return { reply: body, summary: hv('요약').slice(0, 60), kind: hv('종류').replace(/[^가-힣]/g, '').slice(0, 6) };
    }
    const s = raw;
    const out = j => ({ reply: String(j.reply || '').trim(), summary: String(j.summary || '').trim().slice(0, 60), kind: String(j.kind || '').trim().slice(0, 6) });
    try { const j = JSON.parse(s); if (j && j.reply) return out(j); } catch (e) {}
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a >= 0 && b > a) { try { const j = JSON.parse(s.slice(a, b + 1)); if (j && j.reply) return out(j); } catch (e) {} }
    // 길이 제한에 걸려 JSON이 중간에 잘린 경우: 필드만 꺼냄
    const field = k => { const m = s.match(new RegExp('"' + k + '"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)')); if (!m) return ''; let v = m[1].replace(/\\$/, ''); try { return JSON.parse('"' + v + '"'); } catch (e) { return v.replace(/\\n/g, '\n').replace(/\\"/g, '"'); } };
    const r = field('reply');
    if (r) return { reply: r.trim(), summary: field('summary').slice(0, 60), kind: field('kind').slice(0, 6) };
    if (s && !/^\{/.test(s)) return { reply: s, summary: '', kind: '' };
    return { reply: '', summary: '', kind: '' };
  }

  async function call(cfg, key, { system, user, messages, settings = '' }, signal) {
    const prov = cfg.provider, model = (cfg.model && cfg.model[prov]) || PROVIDERS[prov].models[0][0];
    system = cleanUtf(system); settings = cleanUtf(settings);
    const msgs = (messages && messages.length ? messages : [{ role: 'user', content: user }]).map(m => ({ role: m.role, content: cleanUtf(m.content) }));
    let r, j;
    if (prov === 'claude') {
      r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal, headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', 'content-type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: 3500, system: settings ? [{ type: 'text', text: system }, { type: 'text', text: settings, cache_control: { type: 'ephemeral' } }] : system, messages: msgs }) });
      j = await r.json().catch(() => null);
      if (!r.ok) throw apiError('Claude', r.status, j && j.error && j.error.message);
      const pr = parse((j.content || []).filter(c => c.type === 'text').map(c => c.text).join(''));
      if (!pr.reply) throw emptyError(j.stop_reason);
      if (j.stop_reason === 'max_tokens') pr.cut = true;
      return pr;
    }
    if (prov === 'deepseek') {
      let last = '';
      for (let attempt = 0; attempt < 2; attempt++) { // 빈 답이면 한 번 더
        r = await fetch('https://api.deepseek.com/chat/completions', { method: 'POST', signal, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, max_tokens: 3500, temperature: 0.7, thinking: { type: 'disabled' }, messages: [{ role: 'system', content: settings ? system + '\n\n' + settings : system }].concat(msgs) }) });
        j = await r.json().catch(() => null);
        if (!r.ok) throw apiError('DeepSeek', r.status, j && j.error && j.error.message);
        const ch = j.choices && j.choices[0];
        const pr = parse(ch && ch.message && ch.message.content);
        if (pr.reply) { if (ch.finish_reason === 'length') pr.cut = true; return pr; }
        last = ch && ch.finish_reason;
      }
      throw emptyError(last);
    }
    throw new Error('추천 답글 AI가 꺼져 있어요.');
  }
  function emptyError(reason) {
    const why = reason === 'refusal' || reason === 'content_filter' ? 'AI가 이 댓글에는 답을 쓰지 않았어요. 작품 설정의 성인 내용 때문일 수 있어요. 설정 → 「작품 설정 참고하기」를 끄고 다시 눌러 보세요.'
      : reason === 'max_tokens' || reason === 'length' ? '답이 너무 길어져서 중간에 끊겼어요. 다시 눌러 주세요.'
      : 'AI가 빈 답을 줬어요. 다시 눌러 주세요.';
    const e = new Error(why + (reason ? ` (${reason})` : '')); e.empty = true; return e;
  }
  function apiError(who, status, msg) {
    const why = status === 401 || status === 403 ? 'API 키가 맞지 않아요' : status === 402 ? '잔액이 부족해요' : status === 429 ? '요청이 너무 많거나 한도를 넘었어요. 잠깐 뒤에 다시 해 주세요' : status === 404 ? '모델 이름을 찾지 못했어요' : status >= 500 ? `${who} 서버가 잠깐 불안정해요` : '요청이 거절됐어요';
    const e = new Error(`${who}: ${why}${msg ? ` (${String(msg).slice(0, 120)})` : ''}`); e.status = status; return e;
  }
  root.PulseAI = { PROVIDERS, buildPrompt, call, parse, examples, settingsText };
})(typeof self !== 'undefined' ? self : window);
