'use strict';
(function () {
  const $ = (id) => document.getElementById(id);
  const state = { csrf: null, info: null, scenario: null };

  const ERRORS = {
    state: 'Phiên đăng nhập hết hạn, thử lại.',
    oauth: 'Discord từ chối đăng nhập.',
    owner: 'Tài khoản này không phải owner của bot.',
  };

  async function api(path, body) {
    const res = await fetch('/api/admin/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      headers: Object.assign(
        { 'Content-Type': 'application/json' },
        state.csrf ? { 'X-CSRF-Token': state.csrf } : {},
      ),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path.startsWith('api/')) return boot();
    if (!res.ok) {
      const m = data.message;
      throw new Error(
        Array.isArray(m)
          ? m.join(', ')
          : (m && m.message) || m || res.statusText,
      );
    }
    return data;
  }

  function show(id) {
    for (const s of ['login', 'token', 'app'])
      $(s).classList.toggle('hidden', s !== id);
    $('logout').classList.toggle('hidden', id === 'login');
  }

  async function boot() {
    const err = new URLSearchParams(location.search).get('e');
    if (err) {
      $('loginErr').textContent = ERRORS[err] || err;
      history.replaceState(null, '', '/api/admin');
    }
    const st = await api('auth/status');
    if (st.step === 'login') return show('login');
    if (st.step === 'token') return show('token');
    state.csrf = st.csrf;
    state.info = await api('api/info');
    const b = $('banner');
    b.classList.remove('hidden');
    b.classList.toggle('test', !state.info.isProd);
    b.textContent = state.info.isProd
      ? '⚠ PROD (' + state.info.env + ') — bot thật sẽ gửi tin cho bạn'
      : 'Môi trường: ' + state.info.env;
    $('confirm').classList.toggle('hidden', !state.info.isProd);
    renderList();
    show('app');
    if (state.info.scenarios.length) pick(state.info.scenarios[0].id);
  }

  function renderList() {
    const list = $('list');
    list.textContent = '';
    let mod = null;
    for (const s of state.info.scenarios) {
      if (s.module !== mod) {
        mod = s.module;
        const h = document.createElement('div');
        h.className = 'mod';
        h.textContent = mod;
        list.appendChild(h);
      }
      const b = document.createElement('button');
      b.className = 'scn';
      b.dataset.id = s.id;
      b.textContent = s.label;
      b.onclick = () => pick(s.id);
      list.appendChild(b);
    }
  }

  async function pick(id) {
    state.scenario = state.info.scenarios.find((s) => s.id === id);
    for (const b of document.querySelectorAll('.scn'))
      b.classList.toggle('on', b.dataset.id === id);
    $('title').textContent = state.scenario.label;
    $('desc').textContent = state.scenario.description || '';
    $('out').textContent = 'Bấm "Xem trước" để render mà không gửi.';
    message('');
    renderPlatforms();
    try {
      fillForm(await api('api/seed', { scenario: id }));
    } catch (e) {
      message(e.message, true);
    }
  }

  function renderPlatforms() {
    const box = $('platforms');
    box.textContent = '';
    for (const p of state.scenario.platforms) {
      const l = document.createElement('label');
      l.style.margin = '0';
      const c = document.createElement('input');
      c.type = 'checkbox';
      c.value = p;
      c.checked = p !== 'telegram' || state.info.telegram;
      c.disabled = p === 'telegram' && !state.info.telegram;
      l.append(
        c,
        ' ' + (p === 'discord' ? 'Discord DM' : 'Telegram (chat riêng)'),
      );
      box.appendChild(l);
    }
  }

  function fillForm(values) {
    const form = $('form');
    form.textContent = '';
    for (const f of state.scenario.fields) {
      const wrap = document.createElement('div');
      const label = document.createElement('label');
      label.textContent = f.label;
      let el;
      if (f.type === 'select') {
        el = document.createElement('select');
        for (const o of f.options || []) el.add(new Option(o, o));
      } else if (f.type === 'json' || f.type === 'textarea') {
        el = document.createElement('textarea');
        if (f.type === 'json') el.className = 'json';
      } else {
        el = document.createElement('input');
        el.type =
          f.type === 'number'
            ? 'number'
            : f.type === 'checkbox'
              ? 'checkbox'
              : 'text';
      }
      el.name = f.key;
      const v = values[f.key];
      if (f.type === 'checkbox') el.checked = !!v;
      else if (v !== undefined && v !== null) el.value = String(v);
      if (f.key === 'carrier') el.onchange = () => reseed({ trackingCode: '' });
      if (f.key === 'sample' || f.key === 'recordIndex')
        el.onchange = () => reseed();
      if (f.type === 'checkbox') {
        label.prepend(el, ' ');
        wrap.appendChild(label);
      } else wrap.append(label, el);
      if (f.help) {
        const h = document.createElement('div');
        h.className = 'help';
        h.textContent = f.help;
        wrap.appendChild(h);
      }
      form.appendChild(wrap);
    }
  }

  function readForm() {
    const out = {};
    for (const f of state.scenario.fields) {
      const el = $('form').elements[f.key];
      if (!el) continue;
      if (f.type === 'checkbox') out[f.key] = el.checked;
      else if (f.type === 'number')
        out[f.key] = el.value === '' ? undefined : Number(el.value);
      else out[f.key] = el.value;
    }
    return out;
  }

  async function reseed(patch) {
    try {
      const input = Object.assign(readForm(), patch || {});
      delete input.record;
      fillForm(await api('api/seed', { scenario: state.scenario.id, input }));
    } catch (e) {
      message(e.message, true);
    }
  }

  function message(text, err) {
    const m = $('msg');
    m.textContent = text;
    m.className = 'msg' + (err ? ' err' : text ? ' ok' : '');
  }

  // Telegram HTML preview: only the tags Telegram supports, rebuilt as DOM.
  const TG_TAGS = {
    B: 'b',
    STRONG: 'b',
    I: 'i',
    EM: 'i',
    U: 'u',
    S: 's',
    CODE: 'code',
    PRE: 'pre',
    A: 'a',
    BLOCKQUOTE: 'blockquote',
    'TG-TIME': 'span',
    'TG-SPOILER': 'span',
  };
  function tgNode(src) {
    const frag = document.createDocumentFragment();
    for (const n of src.childNodes) {
      if (n.nodeType === 3) {
        frag.appendChild(document.createTextNode(n.textContent));
        continue;
      }
      if (n.nodeType !== 1) continue;
      const tag = TG_TAGS[n.tagName];
      if (!tag) {
        frag.appendChild(tgNode(n));
        continue;
      }
      const el = document.createElement(tag);
      if (tag === 'a') {
        const href = n.getAttribute('href') || '';
        if (/^https?:\/\//.test(href)) {
          el.href = href;
          el.target = '_blank';
          el.rel = 'noopener noreferrer';
        }
      }
      if (n.tagName === 'TG-TIME')
        el.title = 'tg-time ' + (n.getAttribute('unix') || '');
      el.appendChild(tgNode(n));
      frag.appendChild(el);
    }
    return frag;
  }
  function tgBubble(html, kb) {
    const doc = new DOMParser().parseFromString(
      '<body>' + html + '</body>',
      'text/html',
    );
    const div = document.createElement('div');
    div.className = 'tg';
    div.appendChild(tgNode(doc.body));
    const rows = kb && kb.inline_keyboard;
    if (rows)
      for (const row of rows) {
        const r = document.createElement('div');
        r.className = 'kb';
        for (const b of row) {
          const s = document.createElement('span');
          s.textContent = b.text + (b.url ? ' ↗' : '');
          r.appendChild(s);
        }
        div.appendChild(r);
      }
    return div;
  }

  function section(title, child) {
    const h = document.createElement('h2');
    h.textContent = title;
    h.style.marginTop = '14px';
    return [h, child];
  }
  function preEl(obj) {
    const p = document.createElement('pre');
    p.textContent =
      typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2);
    return p;
  }

  async function doRender() {
    message('');
    try {
      const r = await api('api/render', {
        scenario: state.scenario.id,
        input: readForm(),
      });
      const out = $('out');
      out.textContent = '';
      if (r.telegram) {
        const t = r.telegram;
        if (t.text)
          out.append(
            ...section(
              'Telegram' +
                (t.layout ? ' · ' + t.layout : '') +
                (t.length ? ' · ' + t.length + ' ký tự' : ''),
              tgBubble(t.text, t.reply_markup),
            ),
          );
        if (t.replies)
          for (const rep of t.replies) {
            out.append(
              ...section(
                'Telegram · ' + rep.method,
                rep.caption || rep.text
                  ? tgBubble(rep.caption || rep.text, rep.reply_markup)
                  : preEl(rep),
              ),
            );
          }
        out.append(...section('Telegram (raw)', preEl(t)));
      }
      if (r.discord)
        out.append(...section('Discord payload', preEl(r.discord)));
    } catch (e) {
      message(e.message, true);
    }
  }

  async function doSend() {
    const platforms = [...$('platforms').querySelectorAll('input:checked')].map(
      (c) => c.value,
    );
    if (!platforms.length) return message('Chọn ít nhất một nền tảng.', true);
    const confirmWord = state.info.confirmWord;
    if (confirmWord && $('confirm').value.trim() !== confirmWord) {
      return message(
        'Prod: gõ ' + confirmWord + ' vào ô xác nhận trước khi gửi.',
        true,
      );
    }
    $('send').disabled = true;
    message('Đang gửi…');
    try {
      const r = await api('api/send', {
        scenario: state.scenario.id,
        input: readForm(),
        platforms,
        confirm: confirmWord ? $('confirm').value.trim() : undefined,
      });
      message('Đã gửi: ' + r.sent.join(', '));
      $('confirm').value = '';
    } catch (e) {
      message(e.message, true);
    } finally {
      $('send').disabled = false;
    }
  }

  $('tokenForm').onsubmit = async (ev) => {
    ev.preventDefault();
    $('tokenErr').textContent = '';
    try {
      const r = await api('auth/token', { token: $('tokenInput').value });
      $('tokenInput').value = '';
      state.csrf = r.csrf;
      boot();
    } catch (e) {
      $('tokenErr').textContent = e.message;
    }
  };
  $('logout').onclick = async () => {
    await api('auth/logout', {}).catch(() => {});
    state.csrf = null;
    location.reload();
  };
  $('reseed').onclick = () => reseed();
  $('render').onclick = doRender;
  $('send').onclick = doSend;

  boot().catch((e) => {
    $('loginErr').textContent = e.message;
    show('login');
  });
})();
