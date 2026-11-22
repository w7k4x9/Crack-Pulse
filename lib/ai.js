// 펄스 추천 답글 — 댓글을 읽고, 작가가 예전에 단 답글 말투로 초안을 써 줌. (백그라운드에서만 씀)
// 답글은 초안일 뿐, 작가가 보고 고친 뒤 「등록」을 눌러야 크랙에 올라감.
(function (root) {
  'use strict';
  const CK = root.PulseCmtCore;
  const PROVIDERS = {
    claude: { name: 'Claude', models: [['claude-sonnet-5-5', 'Sonnet 5.5 · 말투가 자연스러움'], ['claude-haiku-5-5', 'Haiku 5.5 · 아주 저렴함'], ['claude-opus-5-5', 'Opus 5.5 · 가장 꼼꼼함']] },
    deepseek: { name: 'DeepSeek', models: [['deepseek-flash', 'Flash · 저렴함'], ['deepseek-v4-pro', 'V4 Pro']] },
  };
  const clip = (s, n) => { s = String(s || '').replace(/\s+\n/g, '\n').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

  // 작가가 실제로 단 답글을 (독자가 한 말 → 작가 답글) 짝으로 모음. 같은 작품, 최근 것 먼저.
  function examples(C, T, max = 12) {
    const pairs = [];
    for (const X of Object.values(C.threads || {})) {
      const msgs = [{ nick: X.nick, mine: X.mine, text: X.text, at: X.at }].concat(X.replies || []);
      for (let i = 1; i < msgs.length; i++) {
        const m = msgs[i]; if (!m.mine) continue;
        const prev = msgs.slice(0, i).reverse().find(p => !p.mine); if (!prev) continue;
        pairs.push({ same: X.sid === T.sid || X.work.replace(/\s*ˢᵃᶠᵉᵗʸ\s*$/, '') === T.work.replace(/\s*ˢᵃᶠᵉᵗʸ\s*$/, ''), at: CK.ts(m.at), work: X.work, reader: prev.nick, said: clip(prev.text, 260), reply: clip(m.text, 400), id: X.id });
      }
    }
    pairs.sort((a, b) => (b.same - a.same) || (b.at - a.at));
    return pairs.filter(p => p.id !== T.id).slice(0, max);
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
  function buildPrompt(C, T, { hint = '', style = '', prev = '', settings = '' } = {}) {
    const me = myNick(C) || '작가';
    const ex = examples(C, T);
    const w = (C.works && C.works[T.sid]) || {};
    const msgs = [{ nick: T.nick, mine: T.mine, text: T.text, at: T.at }].concat(T.replies || []);
    const convo = msgs.slice(-12).map(m => `[${m.mine ? '작가(나)' : m.nick}] ${clip(m.text, 900)}`).join('\n');
    const p = CK.pending(T);
    const target = p.replies.length ? p.replies.map(r => r.nick).filter((v, i, a) => a.indexOf(v) === i).join(', ') : T.nick;
    const system = [
      `너는 크랙(AI 캐릭터 채팅 플랫폼)에서 작품을 만드는 작가 「${me}」의 댓글 답글 초안을 대신 써 주는 도우미야. 작가가 읽고 고친 다음 올리니까, 작가가 직접 쓴 것처럼 자연스럽게 써.`,
      '',
      '지킬 것:',
      '- 아래 「작가가 실제로 단 답글」 예시의 말투, 길이, 줄바꿈, 이모티콘·특수문자, 독자 닉네임을 부르는 방식을 그대로 따라 해. 예시보다 길게 쓰지 마.',
      '- 독자가 한 말에 구체적으로 반응해. 독자가 말한 캐릭터, 장면, 루트, 플레이 방식을 짚어 줘. 아무 댓글에나 붙일 수 있는 뻔한 감사 인사만 쓰지 마.',
      settings
        ? '- 아래 「작품 설정」은 작가가 크랙에 넣은 실제 설정이야. 독자가 캐릭터, 설정, 루트, 시작 설정, 단축어, 플레이 방법을 물으면 이 설정에 근거해서 정확히 답해. 설정에 없는 내용을 그럴듯하게 지어내지 마.\n- 설정에 적힌 숨은 반전, 엔딩 조건, 비밀은 독자가 직접 묻지 않으면 먼저 밝히지 마. 물어봐도 스포일러가 크면 살짝 힌트만 줘.\n- 설정에도 없고 작가만 아는 것(업데이트·공개 일정, 다음 작품 계획, 오류 원인과 해결 여부 등)은 지어내지 말고 【작가 확인: 무엇을 적을지】 형식으로 비워 둬.'
        : '- 작가만 아는 사실은 절대 지어내지 마. 업데이트·공개 일정, 설정의 정답, 숨겨진 루트, 다음 작품 계획, 오류 원인과 해결 여부 같은 것들이야. 그런 자리는 【작가 확인: 무엇을 적을지】 형식으로 비워 둬.',
      '- 독자가 캐릭터가 이상하게 굴거나, 검열에 걸리거나, 원하는 방향으로 안 간다고 하면, 독자가 채팅에 바로 붙여 쓸 수 있는 OOC 문구나 유저노트 문구를 작품 설정에 맞게 짧게 만들어 줘도 돼. 작가의 예전 답글처럼 "아래 내용을 유저노트에 넣어 보세요" 식으로 안내해.',
      '- 지킬 수 없는 약속이나 과한 사과는 하지 마.',
      '- 성인 작품 댓글이어도 답글은 담백하게 써. 독자의 노골적인 표현을 따라 하지 마.',
      '- 독자가 다른 독자에게 단 말이면, 작가가 끼어들 필요가 있는 부분만 짧게 답해.',
      style ? `- 작가가 직접 적어 둔 말투 메모: ${clip(style, 600)}` : '',
      '',
      '반드시 JSON 하나로만 답해: {"summary": "독자가 원하는 것을 한 줄로 (25자 안팎)", "kind": "질문|후기|요청|제보|인사|기타 중 하나", "reply": "답글 본문"}',
    ].filter(x => x !== '').join('\n');
    const user = [
      ex.length ? '## 작가가 실제로 단 답글 (말투 예시)\n' + ex.map((e, i) => `예시 ${i + 1} · 「${e.work}」\n[${e.reader}] ${e.said}\n→ [작가] ${e.reply}`).join('\n\n') : '## 말투 예시 없음 (다정하고 짧게)',
      `## 지금 답할 댓글\n작품: 「${T.work}」${w.desc ? `\n작품 소개: ${clip(w.desc, 300)}` : ''}\n대화 (오래된 것부터):\n${convo}\n\n답할 상대: ${target}님${p.replies.length ? ' (작가의 마지막 답글 뒤에 단 말에 답해)' : ''}`,
      prev ? `## 방금 쓴 초안\n${clip(prev, 800)}` : '',
      hint ? `## 이번 요청\n${hint}` : '',
    ].filter(Boolean).join('\n\n');
    return { system, user, examples: ex.length, settings: settings ? `## 작품 설정 · 「${T.work}」\n${settings}` : '' };
  }

  function parse(text) {
    const s = String(text || '');
    const m = s.match(/\{[\s\S]*\}/);
    if (m) { try { const j = JSON.parse(m[0]); if (j && j.reply) return { reply: String(j.reply).trim(), summary: String(j.summary || '').trim().slice(0, 60), kind: String(j.kind || '').trim().slice(0, 6) }; } catch (e) {} }
    return { reply: s.replace(/^```\w*|```$/g, '').trim(), summary: '', kind: '' };
  }

  async function call(cfg, key, { system, user, settings = '' }, signal) {
    const prov = cfg.provider, model = (cfg.model && cfg.model[prov]) || PROVIDERS[prov].models[0][0];
    let r, j;
    if (prov === 'claude') {
      r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal, headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', 'content-type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: 1200, system: settings ? [{ type: 'text', text: system }, { type: 'text', text: settings, cache_control: { type: 'ephemeral' } }] : system, messages: [{ role: 'user', content: user }] }) });
      j = await r.json().catch(() => null);
      if (!r.ok) throw apiError('Claude', r.status, j && j.error && j.error.message);
      return parse((j.content || []).filter(c => c.type === 'text').map(c => c.text).join(''));
    }
    if (prov === 'deepseek') {
      r = await fetch('https://api.deepseek.com/chat/completions', { method: 'POST', signal, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: 1200, temperature: 0.8, thinking: { type: 'disabled' }, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: settings ? system + '\n\n' + settings : system }, { role: 'user', content: user }] }) });
      j = await r.json().catch(() => null);
      if (!r.ok) throw apiError('DeepSeek', r.status, j && j.error && j.error.message);
      return parse(j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content);
    }
    throw new Error('추천 답글 AI가 꺼져 있어요.');
  }
  function apiError(who, status, msg) {
    const why = status === 401 || status === 403 ? 'API 키가 맞지 않아요' : status === 402 ? '잔액이 부족해요' : status === 429 ? '요청이 너무 많거나 한도를 넘었어요. 잠깐 뒤에 다시 해 주세요' : status === 404 ? '모델 이름을 찾지 못했어요' : status >= 500 ? `${who} 서버가 잠깐 불안정해요` : '요청이 거절됐어요';
    const e = new Error(`${who}: ${why}${msg ? ` (${String(msg).slice(0, 120)})` : ''}`); e.status = status; return e;
  }
  root.PulseAI = { PROVIDERS, buildPrompt, call, parse, examples, settingsText };
})(typeof self !== 'undefined' ? self : window);
