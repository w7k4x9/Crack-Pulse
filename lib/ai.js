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

  // 작가가 실제로 단 답글을 (독자가 한 말 → 작가 답글) 짝으로 모음.
  // 같은 작품·비슷한 성격(질문/후기)·비슷한 길이의 댓글을 우선 뽑고, 똑같은 도입 반복은 걸러냄.
  function examples(C, T, max = 10) {
    const p = CK.pending(T);
    const curText = p.replies.length ? p.replies[p.replies.length - 1].text : T.text;
    const curQ = CK.isQuestion(curText), curB = lenBucket(curText), curW = baseWork(T.work);
    const pairs = [];
    for (const X of Object.values(C.threads || {})) {
      if (X.id === T.id) continue;
      const msgs = [{ nick: X.nick, mine: X.mine, text: X.text, at: X.at }].concat(X.replies || []);
      const same = X.sid === T.sid || baseWork(X.work) === curW;
      for (let i = 1; i < msgs.length; i++) {
        const m = msgs[i]; if (!m.mine || String(m.text || '').trim().length < 4) continue;
        const prev = msgs.slice(0, i).reverse().find(x => !x.mine); if (!prev) continue;
        const score = (same ? 4 : 0) + (CK.isQuestion(prev.text) === curQ ? 2.5 : 0) + (lenBucket(prev.text) === curB ? 2 : 0);
        pairs.push({ same, score, at: CK.ts(m.at), work: X.work, reader: prev.nick, said: clip(prev.text, 240), reply: clip(m.text, 380) });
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
      if (kb.length) out.push(`[키워드북${(d.startingSets || []).length > 1 ? ` · ${st.name}` : ''}]\n` + kb.map(k => `- ${k.name || ''}${(k.keywords || []).length ? ` (${k.keywords.join(', ')})` : ''}: ${clip(k.prompt, 350)}`).join('\n'));
    }
    if ((d.shortcutCommands || []).length) out.push('[단축어] (독자가 채팅에 /이름 으로 씀)\n' + d.shortcutCommands.map(c => `- /${c.name}${c.description ? ` · ${c.description}` : ''}: ${clip(c.prompt, 160)}`).join('\n'));
    if (d.pinnedComment) out.push(`[작가 고정 댓글] (독자에게 "고정 댓글 참고"라고 안내할 수 있어요)\n${clip(d.pinnedComment, 2500)}`);
    if (d.updateInfo && d.updateInfo.releaseNote) out.push(`[최근 업데이트 메모] ${clip(d.updateInfo.releaseNote, 300)}`);
    return clip(out.join('\n\n'), 30000);
  }
  const LENGTH = {
    auto: '- 길이와 호흡: 독자 댓글의 밀도에 맞춰 자연스럽게 조절해. 짧은 감상·호응("재밌어요", "ㅋㅋㅋ" 등)은 1~2줄로 가볍게, 질문·제보는 군더더기 빼고 답변 중심으로 깔끔하게, 긴 후기·장면 이야기는 독자가 꺼낸 포인트 1~2개만 받아쳐서 3~5줄 안팎으로 써. 억지로 길이를 늘리지 마.',
    short: '- 길이: 1~2줄로 간결하게. 말투는 예시 그대로.',
    normal: '- 길이: 아래 작가 예시의 평소 호흡과 비슷하게.',
    long: '- 길이와 결: 예시의 말투는 유지하되 4~6줄 정도로 넉넉하게 써. 독자가 언급한 장면·캐릭터에 작가 시선이나 뒷이야기를 자연스럽게 덧붙여 줘. 뻔한 감사·응원 인사를 반복해서 길이를 채우지 마.',
  };
  function buildPrompt(C, T, { hint = '', style = '', prev = '', settings = '', length = CK.DEFAULT_LEN, avoid = [] } = {}) {
    const me = myNick(C) || '작가';
    const ex = examples(C, T);
    const w = (C.works && C.works[T.sid]) || {};
    const msgs = [{ nick: T.nick, mine: T.mine, text: T.text, at: T.at }].concat(T.replies || []);
    const convo = msgs.slice(-12).map(m => `[${m.mine ? '작가(나)' : m.nick}] ${clip(m.text, 900)}`).join('\n');
    const p = CK.pending(T);
    const target = p.replies.length ? p.replies.map(r => r.nick).filter((v, i, a) => a.indexOf(v) === i).join(', ') : T.nick;
    const skips = avoidOpenings(C, T, avoid);
    const system = [
      `너는 크랙(AI 캐릭터 채팅 플랫폼) 작가 「${me}」의 댓글 답글 초안을 대신 써 주는 도우미야. 사람이 스마트폰으로 툭 남긴 것처럼 담백하고 자연스럽게 써.`,
      '',
      '지킬 것:',
      '- 아래 「작가가 실제로 단 답글」 예시의 말투, 문장 길이, 줄바꿈, 이모티콘·느낌표 빈도, 호명 방식을 그대로 따라 해.',
      LENGTH[length] || LENGTH.auto,
      '- 답글 본문은 크랙 댓글 한도(1000자) 안에서 끝까지 마무리해. 900자를 넘기지 마.',
      '- 독자가 한 말에 바로 반응하되, 독자 문장을 요약·복창하는 앵무새 화법은 쓰지 마. ("○○ 장면을 보시고 △△하셨군요!", "□□ 때문에 속상하셨다니 저도 마음이 아프네요" 금지) 설명하지 말고 그냥 대화하듯 이어 가.',
      '- [과장된 공감 → 본론 → 따뜻한 응원 마무리] 같은 기계적 3단 공식으로 쓰지 마. 할 말만 하고 자연스럽게 끝내도 돼.',
      '- 아래 작가 예시에 없는 AI식 상투어·과잉 텐션 금지: "소중한 후기", "따뜻한 응원", "큰 힘이 됩니다", "함께 설레", "마음이 몽글", "행복한 플레이 되세요", "앞으로도 많은 사랑/관심", "어머", "세상에", "정말 너무너무".',
      '- 예시에서 매번 닉네임을 부르지 않으면 굳이 "○○님!"으로 시작하지 마. 질문·제보엔 억지 공감보다 핵심 답변을 먼저 말해.',
      settings
        ? '- 아래 「작품 설정」은 작가가 크랙에 넣은 실제 설정이야. 독자가 캐릭터, 설정, 루트, 시작 설정, 단축어, 플레이 방법을 물으면 이 설정에 근거해서 정확히 답해. 설정에 없는 내용을 그럴듯하게 지어내지 마.\n- 설정에 적힌 숨은 반전, 엔딩 조건, 비밀은 독자가 직접 묻지 않으면 먼저 밝히지 마. 물어봐도 스포일러가 크면 살짝 힌트만 줘.\n- 설정에도 없고 작가만 아는 것(업데이트·공개 일정, 다음 작품 계획, 오류 원인과 해결 여부 등)은 지어내지 말고 【작가 확인: 무엇을 적을지】 형식으로 비워 둬.'
        : '- 작가만 아는 사실은 절대 지어내지 마. 업데이트·공개 일정, 설정의 정답, 숨겨진 루트, 다음 작품 계획, 오류 원인과 해결 여부 같은 것들이야. 그런 자리는 【작가 확인: 무엇을 적을지】 형식으로 비워 둬.',
      '- 독자가 캐릭터가 이상하게 굴거나, 검열에 걸리거나, 원하는 방향으로 안 간다고 하면, 독자가 채팅에 바로 붙여 쓸 수 있는 OOC 문구나 유저노트 문구를 작품 설정에 맞게 짧게 만들어 줘도 돼. 작가의 예전 답글처럼 "아래 내용을 유저노트에 넣어 보세요" 식으로 안내해.',
      '- 지킬 수 없는 약속이나 과한 사과는 하지 마.',
      '- 성인 작품 댓글이어도 답글은 담백하게 써. 독자의 노골적인 표현을 따라 하지 마.',
      '- 독자가 다른 독자에게 단 말이면, 작가가 끼어들 필요가 있는 부분만 짧게 답해.',
      style ? `- 작가가 직접 적어 둔 말투 메모: ${clip(style, 600)}` : '',
      '',
      '반드시 아래 형식 그대로만 답해. 앞뒤에 다른 말이나 코드블록을 붙이지 마.\n요약: 독자가 원하는 것을 한 줄로 (25자 안팎)\n종류: 질문, 후기, 요청, 제보, 인사, 기타 중 하나\n===\n(여기부터 끝까지 답글 본문. 따옴표나 줄바꿈은 자유롭게 써도 돼)',
    ].filter(x => x !== '').join('\n');
    const user = [
      ex.length ? '## 작가가 실제로 단 답글 (말투 예시)\n' + ex.map((e, i) => `예시 ${i + 1} · 「${e.work}」\n[${e.reader}] ${e.said}\n→ [작가] ${e.reply}`).join('\n\n') : '## 말투 예시 없음 (담백하고 자연스럽게)',
      skips.length ? '## 최근에 이미 쓴 도입 (복붙처럼 보이지 않게 표현이 겹치지 말 것)\n' + skips.map(s => `- ${s}`).join('\n') : '',
      `## 지금 답할 댓글\n${T.type === 'feed' ? `작가가 올린 피드 글에 달린 댓글이야.${w.desc ? `\n피드 글 내용:\n${clip(w.desc, 1500)}` : ''}` : `작품: 「${T.work}」${w.desc ? `\n작품 소개: ${clip(w.desc, 300)}` : ''}`}\n대화 (오래된 것부터):\n${convo}\n\n답할 상대: ${target}${p.replies.length ? ' (작가의 마지막 답글 뒤에 단 말에 답해)' : ''}`,
      prev ? `## 방금 쓴 초안\n${clip(prev, 800)}` : '',
      hint ? `## 이번 요청\n${hint}` : '',
    ].filter(Boolean).join('\n\n');
    return { system, user, examples: ex.length, settings: settings ? `## 작품 설정 · 「${T.work}」\n${settings}` : '' };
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

  async function call(cfg, key, { system, user, settings = '' }, signal) {
    const prov = cfg.provider, model = (cfg.model && cfg.model[prov]) || PROVIDERS[prov].models[0][0];
    system = cleanUtf(system); user = cleanUtf(user); settings = cleanUtf(settings);
    let r, j;
    if (prov === 'claude') {
      r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal, headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', 'content-type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: 2500, system: settings ? [{ type: 'text', text: system }, { type: 'text', text: settings, cache_control: { type: 'ephemeral' } }] : system, messages: [{ role: 'user', content: user }] }) });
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
          body: JSON.stringify({ model, max_tokens: 2500, temperature: 0.7, thinking: { type: 'disabled' }, messages: [{ role: 'system', content: settings ? system + '\n\n' + settings : system }, { role: 'user', content: user }] }) });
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
