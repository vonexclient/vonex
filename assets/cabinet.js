  const $ = id => document.getElementById(id);
  document.getElementById('year').textContent = new Date().getFullYear();
  const themeToggle = document.getElementById('themeToggle');
  if (themeToggle) themeToggle.addEventListener('click', () => {
    const root = document.documentElement;
    const next = root.dataset.theme === 'light' ? 'dark' : 'light';
    root.classList.add('theme-transition');
    root.dataset.theme = next;
    try { localStorage.setItem('vonex_theme', next); setCookie('vonex_theme', next, 365); } catch(e) {}
    setTimeout(() => root.classList.remove('theme-transition'), 550);
  });
  const seasonMoney = document.getElementById('seasonMoney');
  const seasonSnow = document.getElementById('seasonSnow');
  function setSeason(s){ document.documentElement.dataset.season = s; try{localStorage.setItem('vonex_season', s); setCookie('vonex_season', s, 365);}catch(e){} }
  if (seasonMoney) seasonMoney.addEventListener('click', () => setSeason('money'));
  if (seasonSnow) seasonSnow.addEventListener('click', () => setSeason('winter'));
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  }), { threshold: .12 });
  document.querySelectorAll('.reveal').forEach(el => io.observe(el));

  // ---------- helpers ----------
  async function sha256Hex(text){
    if (window.crypto && crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
    }
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
    return 'fnv' + h.toString(16);
  }
    function randomHex(bytes){
    return [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  function snowflake(){
    const r = crypto.getRandomValues(new Uint16Array(1))[0] & 0xFFF;
    return ((BigInt(Date.now()) << 12n) | BigInt(r)).toString();
  }
  async function fingerprintHWID(){
    const parts = [
      navigator.userAgent || '', navigator.platform || '', navigator.language || '',
      (navigator.languages || []).join(','), screen.width + 'x' + screen.height + 'x' + screen.colorDepth,
      String(window.devicePixelRatio || ''), String(navigator.hardwareConcurrency || '')
    ];
    try { parts.push(Intl.DateTimeFormat().resolvedOptions().timeZone || ''); } catch(e) {}
    try {
      const c = document.createElement('canvas'); c.width = 220; c.height = 30;
      const x = c.getContext('2d'); x.fillText('VonexHWID', 2, 20);
      parts.push(c.toDataURL());
    } catch(e) {}
    try {
      const gl = document.createElement('canvas').getContext('webgl');
      if (gl) {
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        if (ext) parts.push(String(gl.getParameter(ext.UNMASKED_VENDOR_RENDERER) || ''));
      }
    } catch(e) {}
    return sha256Hex(parts.join('|'));
  }

  // ---------- license key (same algorithm as the loader) ----------
  const KEY_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  function normalizeKey(s){ return (s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function keyDays(norm){
    if (!norm || norm.length !== 16 || !(norm.startsWith('VNX1') || norm.startsWith('VNX2') || norm.startsWith('VNX3'))) return 0;
    const payload = norm.slice(4, 15);
    const days = { '1': 30, '3': 90, 'Y': 365, 'L': 3650 }[payload[0]] || 0;
    if (!days) return 0;
    let sum = 0;
    for (const ch of payload.slice(1)) { const i = KEY_ALPHA.indexOf(ch); if (i < 0) return 0; sum += i; }
    return KEY_ALPHA[sum % 32] === norm[15] ? days : 0;
  }
  function formatKey(norm){
    return norm.slice(0,4) + '-' + norm.slice(4,8) + '-' + norm.slice(8,12) + '-' + norm.slice(12,15) + '-' + norm.slice(15,16);
  }
  async function keyHash(norm){ return sha256Hex('key:' + norm); }

  function nowSec(){ return Math.floor(Date.now() / 1000); }


  // ---- cookies: session token + remembered login survive browser restarts ----
  function getCookie(name){
    const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }
  function setCookie(name, value, days){
    let s = name + '=' + encodeURIComponent(value) + '; path=/; max-age=' + (days * 86400) + '; SameSite=Lax';
    if (location.protocol === 'https:') s += '; Secure';
    document.cookie = s;
  }
  function eraseCookie(name){
    document.cookie = name + '=; path=/; max-age=0; SameSite=Lax';
  }
  // ---------- Cloudflare API (единственная авторизация) ----------

  let serverMode = null; // null unknown, true server, false local
  const IS_GH = location.hostname.endsWith('github.io');
  const WORKER_BASE = 'https://vonex-backend.onrender.com';
  const GH_ERRORS = {
    bad_credentials: 'Неверный логин или пароль',
    short_login: 'Логин должен быть от 3 символов',
    short_password: 'Пароль должен быть от 6 символов',
    login_taken: 'Такой логин уже занят',
    email_taken: 'Такой email уже занят',
    invalid_email: 'Некорректный email',
    invalid_key: 'Некорректный ключ',
    key_used: 'Этот ключ уже активирован',
    bad_token: 'Сессия истекла. Войдите снова.',
    banned: 'Аккаунт заблокирован администратором',
    ip_banned: 'Доступ с этого IP заблокирован',
    revoked: 'Аккаунт заблокирован администратором',
    tg_not_linked: 'Аккаунт не привязан к Telegram. Откройте бота и привяжите аккаунт командой /tg ЛОГИН ПАРОЛЬ.',
    tg_send_failed: 'Не удалось отправить код в Telegram. Попробуйте позже.',
    hwid_reset_paid: 'Сброс HWID платный — нужен ключ с FunPay',
    bad_hwid: 'Некорректный HWID: нужны 64 hex-символа',
    hwid_mismatch: 'HWID не совпадает с устройством регистрации',
    subscription_expired: 'Подписка истекла. Активируйте ключ.',
    captcha_failed: 'Подтвердите, что вы не робот',
    bad_reset_code: 'Код недействителен или истёк',
    rate_limited: 'Слишком много попыток. Попробуйте позже.',
    beta_requires_subscription: 'Beta можно активировать только при активной обычной подписки',
    hwid_required: 'Не удалось определить устройство'
  };
  function ghUser(d){
    return { login: d.login, email: d.email || '', uid: String(d.uid), hwid: d.hwid || '', key: d.last_key || '', expiry: d.sub_until || 0, expiry1122: d.sub_1122 || 0, expiry263: d.sub_263 || 0, admin: !!d.admin, revoked: !!d.revoked };
  }
  async function directWorkerAuth(action, payload){
    if (action === 'logout') {
      try { localStorage.removeItem('vonex_token'); eraseCookie('vonex_token'); } catch(e) {}
      currentToken = '';
      return { ok: true };
    }
    const routes = {
      'register': ['/site-register', { login: payload.login, password: payload.pass, key: '', email: payload.email, hwid: payload.hwid, turnstile: payload.turnstile }],
      'login': ['/site-login', { login: payload.login, password: payload.pass, hwid: payload.hwid, turnstile: payload.turnstile }],
      'me': ['/me', { token: currentToken }],
      'activate': ['/activate', { token: currentToken, key: payload.key, hwid: (currentUser && currentUser.hwid) || '' }],
      'reset-password': ['/reset-password', { login: payload.login, code: payload.code, password: payload.pass, turnstile: payload.turnstile }],
      'change-password': ['/change-password', { token: currentToken, currentPassword: payload.currentPassword, newPassword: payload.newPassword }],
      'tg-request-reset': ['/tg-request-reset', { login: payload.login, turnstile: payload.turnstile }],
      'reset-hwid': ['/reset-hwid', { token: currentToken, password: payload.password, hwid: payload.hwid }],
      'reset-hwid-paid': ['/reset-hwid-paid', { token: currentToken, password: payload.password, newHwid: payload.newHwid, key: payload.key }],
      'admin-users': ['/admin/users', { token: currentToken }],
      'admin-action': ['/admin/action', { token: currentToken, action: payload.action, uid: payload.uid, days: payload.days, ip: payload.ip, reason: payload.reason }]
    };
    const r = routes[action];
    if (!r) { const e = new Error('Неизвестное действие'); e.server = true; throw e; }
    const res = await fetch(WORKER_BASE + r[0], { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r[1]) });
    let data = null;
    try { data = await res.json(); } catch(e) {}
    if (!data || !data.ok) {
      const e = new Error(GH_ERRORS[data && data.error] || (data && data.error) || 'Ошибка сервера');
      e.server = true; e.code = data && data.error; throw e;
    }
    if (action === 'reset-password') return { ok: true };
    if (action === 'admin-users') return { ok: true, users: data.users || [], ip_bans: data.ip_bans || [] };
    if (action === 'admin-action') return { ok: true, user: data.user ? ghUser(data.user) : null, ip_bans: data.ip_bans || [] };
    if (data.token) {
      currentToken = data.token;
      try { localStorage.setItem('vonex_token', data.token); setCookie('vonex_token', data.token, 7); } catch(e) {}
    }
    return { ok: true, user: ghUser(data), token: data.token };
  }
  async function serverAuth(action, payload){
    if (IS_GH) return directWorkerAuth(action, payload);
    const res = await fetch('/api/auth', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...payload })
    });
    let data = null;
    try { data = await res.json(); } catch(e) {}
    if (res.status === 404) { const e = new Error('no-api'); e.noApi = true; throw e; }
    if (!data || !data.ok) {
      const e = new Error((data && data.error) || 'Ошибка сервера');
      e.server = true; throw e;
    }
    return data;
  }
  async function authCall(action, payload){
    try {
      return await serverAuth(action, payload);
    } catch(e) {
      if (e.server) throw e;
      throw new Error('Сервер недоступен. Попробуйте позже.');
    }
  }

  // ---------- session / cabinet ----------
  let currentUser = null;
  let currentToken = '';
  try { if (IS_GH) currentToken = localStorage.getItem('vonex_token') || getCookie('vonex_token') || ''; } catch(e) {}
  const authModal = $('authModal'), authBtn = $('authBtn'), authMsg = $('authMsg'), heroCta = $('heroCta');
  let authMode = 'login';

  function fmtDateTime(unix){
    const d = new Date(unix * 1000);
    const p = n => String(n).padStart(2, '0');
    return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function fmtLeft(expiry){
    const diff = (expiry || 0) - nowSec();
    if (!expiry) return 'Не активирована';
    if (diff <= 0) return 'Истекла';
    const days = Math.floor(diff / 86400);
    const hours = Math.floor((diff % 86400) / 3600);
    const mins = Math.floor((diff % 3600) / 60);
    if (days > 0) return 'Осталось ' + days + ' дн. ' + hours + ' ч.';
    if (hours > 0) return 'Осталось ' + hours + ' ч. ' + mins + ' мин.';
    return 'Осталось ' + mins + ' мин.';
  }
  function updateSub(){
    if (!currentUser) return;
    $('cabExpires').textContent = currentUser.expiry ? fmtDateTime(currentUser.expiry) : '—';
    $('cabLeft').textContent = fmtLeft(currentUser.expiry);
    const e1122 = $('cabExpires1122');
    if (e1122) e1122.textContent = currentUser.expiry1122 ? fmtDateTime(currentUser.expiry1122) : '—';
    const e263 = $('cabExpires263');
    if (e263) e263.textContent = currentUser.expiry263 ? fmtDateTime(currentUser.expiry263) : '—';
  }
  function renderSession(){
    const cab = $('cabinet');
    if (!currentUser) {
      cab.classList.add('hidden');
      authBtn.textContent = 'Войти';
      heroCta.textContent = 'Зарегистрироваться';
      return;
    }
    cab.classList.remove('hidden');
    authBtn.textContent = currentUser.login;
    heroCta.textContent = 'Кабинет';
    $('cabLogin').textContent = currentUser.login;
    $('cabUid').textContent = currentUser.uid || '—';
    $('cabHwid').textContent = currentUser.hwid || '—';
    $('cabKey').textContent = currentUser.key || '—';
    updateSub();
    const ap = $('adminPanel');
    if (ap) {
      const showAdmin = !!currentUser.admin;
      ap.classList.toggle('hidden', !showAdmin);
      if (showAdmin && !adminLoaded) { adminLoaded = true; loadAdminUsers(); }
    }
  }
  function setSession(user, token){
    currentUser = user;
    if (token) currentToken = token;
    if (IS_GH && currentToken) { try { localStorage.setItem('vonex_token', currentToken); setCookie('vonex_token', currentToken, 7); } catch(e) {} }
    localStorage.removeItem('vonex_site_token');
    localStorage.removeItem('vonex_site_session');
    setCookie('vonex_login', user.login, 30);
    renderSession();
  }

  // ---------- admin panel (owner account only; server enforces) ----------
  let adminLoaded = false;
  let adminCache = [];
  function adminMsg(text, ok) {
    const m = $('adminMsg');
    if (!m) return;
    m.textContent = text || '';
    m.className = 'cab-msg ' + (ok ? 'ok' : 'err');
  }
  async function loadAdminUsers() {
    try {
      const r = await authCall('admin-users', {});
      adminCache = r.users || [];
      ipBanCache = r.ip_bans || [];
      renderAdminUsers();
      renderIpBans();
    } catch(e) { adminMsg(e.message || 'Ошибка загрузки', false); }
  }
  function renderAdminUsers() {
    const box = $('adminUsers');
    if (!box) return;
    box.textContent = '';
    const q = (($('adminSearch') && $('adminSearch').value) || '').trim().toLowerCase();
    for (const u of adminCache) {
      if (q && !(String(u.login || '').toLowerCase().includes(q) || String(u.uid).includes(q))) continue;
      const row = document.createElement('div');
      row.className = 'admin-row';
      const who = document.createElement('span');
      who.className = 'who';
      who.textContent = u.login;
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = 'UID ' + u.uid + ' · подписка: ' + ((u.sub_until && u.sub_until > nowSec()) ? fmtDateTime(u.sub_until) : 'не активна') + (u.revoked ? ' · ЗАБАНЕН' + (u.ban_reason ? ': ' + u.ban_reason : '') : '');
      row.appendChild(who);
      row.appendChild(meta);
      if (u.revoked) {
        const badge = document.createElement('span');
        badge.className = 'badge-revoked';
        badge.textContent = 'ЗАБАНЕН';
        row.appendChild(badge);
      }
      const sp = document.createElement('span');
      sp.className = 'sp';
      row.appendChild(sp);
      const isSelf = String(u.uid) === String(currentUser && currentUser.uid);
      const mkBtn = (label, action, confirmText) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-ghost btn-sm';
        b.textContent = label;
        b.addEventListener('click', async () => {
          if (confirmText && !confirm(confirmText)) return;
          try {
            await authCall('admin-action', { action, uid: u.uid, days: 30 });
            adminMsg('Готово: ' + label + ' — ' + u.login, true);
            loadAdminUsers();
          } catch(e) { adminMsg(e.message || 'Ошибка', false); }
        });
        row.appendChild(b);
      };
      mkBtn('+30 дней', 'extend');
      if (!isSelf) {
        mkBtn('Сброс HWID', 'reset-hwid');
        mkBtn('Снять подписку', 'expire', 'Снять подписку у ' + u.login + '?');
        if (u.revoked) mkBtn('Разбанить', 'unrevoke', 'Разбанить ' + u.login + '?');
        else {
          const bb = document.createElement('button');
          bb.type = 'button';
          bb.className = 'btn btn-ghost btn-sm';
          bb.textContent = 'Бан';
          bb.addEventListener('click', () => openBanModal(u));
          row.appendChild(bb);
        }
      }
      box.appendChild(row);
    }
    if (!box.childNodes.length) {
      const none = document.createElement('div');
      none.className = 'meta';
      none.textContent = 'Никого не найдено';
      box.appendChild(none);
    }
  }
  let ipBanCache = [];
  let banTargetUser = null;
  function openBanModal(u) {
    banTargetUser = u;
    const m = $('banModal');
    if (!m) return;
    $('banUserName').textContent = u.login;
    $('banReasonInput').value = '';
    m.classList.add('open');
  }
  function closeBanModal() {
    const m = $('banModal');
    if (m) m.classList.remove('open');
    banTargetUser = null;
  }
  function renderIpBans() {
    const box = $('ipBansList');
    if (!box) return;
    box.textContent = '';
    if (!ipBanCache.length) {
      const none = document.createElement('div');
      none.className = 'meta';
      none.textContent = 'Забаненных IP нет';
      box.appendChild(none);
      return;
    }
    for (const b of ipBanCache) {
      const row = document.createElement('div');
      row.className = 'admin-row';
      const who = document.createElement('span');
      who.className = 'who mono';
      who.textContent = b.ip;
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = (b.reason ? b.reason + ' · ' : '') + (b.created_by || '') + (b.created_at ? ' · ' + fmtDateTime(b.created_at) : '');
      const sp = document.createElement('span');
      sp.className = 'sp';
      const unb = document.createElement('button');
      unb.type = 'button';
      unb.className = 'btn btn-ghost btn-sm';
      unb.textContent = 'Разбанить';
      unb.addEventListener('click', async () => {
        try {
          const r = await authCall('admin-action', { action: 'unban-ip', ip: b.ip });
          ipBanCache = r.ip_bans || [];
          renderIpBans();
          adminMsg('IP разбанен: ' + b.ip, true);
        } catch(e) { adminMsg(e.message || 'Ошибка', false); }
      });
      row.appendChild(who); row.appendChild(meta); row.appendChild(sp); row.appendChild(unb);
      box.appendChild(row);
    }
  }
  function wireIpBanControls() {
    const btn = $('banIpBtn');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const ip = $('banIpInput').value.trim();
      const reason = $('banIpReason').value.trim();
      if (!ip) { adminMsg('Введите IP-адрес', false); return; }
      try {
        const r = await authCall('admin-action', { action: 'ban-ip', ip, reason });
        ipBanCache = r.ip_bans || ipBanCache;
        renderIpBans();
        $('banIpInput').value = ''; $('banIpReason').value = '';
        adminMsg('IP забанен: ' + ip, true);
      } catch(e) { adminMsg(e.message || 'Ошибка', false); }
    });
  }
  (function wireBanControls(){
    const cancel = $('banCancel'), confirmBtn = $('banConfirm'), modal = $('banModal');
    if (confirmBtn) confirmBtn.addEventListener('click', async () => {
      if (!banTargetUser) return;
      try {
        await authCall('admin-action', { action: 'revoke', uid: banTargetUser.uid, reason: $('banReasonInput').value.trim() });
        const login = banTargetUser.login;
        closeBanModal();
        adminMsg('Забанен: ' + login, true);
        loadAdminUsers();
      } catch(e) { adminMsg(e.message || 'Ошибка', false); }
    });
    if (cancel) cancel.addEventListener('click', closeBanModal);
    if (modal) modal.addEventListener('click', e => { if (e.target === modal) closeBanModal(); });
    wireIpBanControls();
  })();
  const adminSearchEl = $('adminSearch');
  if (adminSearchEl) adminSearchEl.addEventListener('input', renderAdminUsers);
  const adminRefreshEl = $('adminRefresh');
  if (adminRefreshEl) adminRefreshEl.addEventListener('click', loadAdminUsers);
  function clearSession(){
    adminLoaded = false;
    currentUser = null;
    currentToken = '';
    try { localStorage.removeItem('vonex_token'); eraseCookie('vonex_token'); } catch(e) {}
    localStorage.removeItem('vonex_site_token');
    eraseCookie('vonex_session');
    eraseCookie('vonex_login');
    localStorage.removeItem('vonex_site_session');
    renderSession();
  }
  setInterval(updateSub, 20000);

  async function initSession(){
    if (!currentToken) { renderSession(); return; }
    try {
      const d = await authCall('me', {});
      setSession(d.user, null);
    } catch(e) {
      // only an explicit bad_token ends the session; transient failures
      // (Render cold start, network, deploy) must not wipe the stored token
      if (e && (e.code === 'bad_token' || e.code === 'banned' || e.code === 'ip_banned')) { clearSession(); return; }
      try {
        await new Promise(r => setTimeout(r, 2000));
        const d = await authCall('me', {});
        setSession(d.user, null);
      } catch(e2) {
        if (e2 && (e2.code === 'bad_token' || e2.code === 'banned' || e2.code === 'ip_banned')) clearSession();
        else renderSession();
      }
    }
  }

  // ---------- auth modal ----------
  function setAuthMode(m){
    authMode = m;
    const reg = m === 'register';
    $('tabLogin').classList.toggle('active', !reg);
    $('tabRegister').classList.toggle('active', reg);
    $('authTitle').textContent = reg ? 'Регистрация' : 'Авторизация';
    $('authSub').textContent = reg ? 'Создайте свой аккаунт' : 'Введите свои данные';
    $('authEmailWrap').classList.toggle('show', reg);
    $('authSubmit').textContent = reg ? 'СОЗДАТЬ АККАУНТ' : 'ВОЙТИ';
    authMsg.textContent = ''; authMsg.className = 'auth-msg';
  }
  function authError(t){ authMsg.textContent = t; authMsg.className = 'auth-msg err'; }
  function showBannedUser(code){
    const m = $('bannedModal');
    if (!m) { authError('Доступ заблокирован за нарушение правил. Причина блокировки не разглашается.'); return; }
    $('bannedText').innerHTML = code === 'ip_banned'
      ? 'Доступ с вашего IP-адреса заблокирован за нарушение правил проекта.<br>Причина блокировки не разглашается.'
      : 'Ваш аккаунт заблокирован за нарушение правил проекта.<br>Причина блокировки не разглашается.';
    m.classList.add('open');
  }
  (function wireBannedModal(){
    const m = $('bannedModal');
    if (!m) return;
    const close = () => m.classList.remove('open');
    const b = $('bannedClose');
    if (b) b.addEventListener('click', close);
    m.addEventListener('click', e => { if (e.target === m) close(); });
  })();

  let tsWidgetId = null;
  let tsToken = '';
  function turnstileToken(){
    if (tsToken) return tsToken;
    try { return (window.turnstile && tsWidgetId !== null) ? (turnstile.getResponse(tsWidgetId) || '') : ''; } catch(e) { return ''; }
  }
  function resetTurnstile(){
    tsToken = '';
    try { if (window.turnstile && tsWidgetId !== null) turnstile.reset(tsWidgetId); } catch(e) {}
  }
  function renderTurnstile(){
    if (!window.turnstile || tsWidgetId !== null) return;
    try {
      tsWidgetId = turnstile.render('#turnstileBox', {
        sitekey: '0x4AAAAAAGvcjA3B2CGZfr7S',
        theme: 'auto',
        callback: (token) => { tsToken = token; },
        'error-callback': () => { tsToken = ''; },
        'expired-callback': () => { tsToken = ''; }
      });
      setTimeout(() => executeTurnstile(), 300);
    } catch(e) {}
  }
  function executeTurnstile(){
    try { if (window.turnstile && tsWidgetId !== null) turnstile.execute(tsWidgetId); } catch(e) {}
  }
  async function submitAuth(){
    const login = $('authLogin').value.trim();
    const pass = $('authPass').value;
    const email = $('authEmail').value.trim();
    if (login.length < 3) return authError('Логин должен быть от 3 символов');
    if (pass.length < 6) return authError('Пароль должен быть от 6 символов');
    if (authMode === 'register' && !/[^\s@]+@[^\s@]+\.[^\s@]{2,}/.test(email)) return authError('Некорректный email');
    try {
      const hwid = await fingerprintHWID();
      const turnstile = turnstileToken();
      if (!turnstile) { renderTurnstile(); executeTurnstile(); return authError('Пройдите проверку «я не робот» ниже и нажмите ещё раз'); }
      const d = authMode === 'register'
        ? await authCall('register', { login, email, pass, hwid, turnstile })
        : await authCall('login', { login, pass, hwid, turnstile });
      resetTurnstile();
      setSession(d.user, d.token);
      authModal.classList.remove('open');
      setTimeout(() => $('cabinet').scrollIntoView({ behavior: 'smooth' }), 50);
    } catch(e) {
      resetTurnstile();
      if (e.code === 'banned' || e.code === 'ip_banned') showBannedUser(e.code); else authError(e.message || 'Ошибка');
    }
  }
  function openAuth(mode){
    setAuthMode(mode || 'login');
    authModal.classList.add('open');
    requestAnimationFrame(renderTurnstile);
  }
  function goCabinet(){ $('cabinet').scrollIntoView({ behavior: 'smooth' }); }

  authBtn.addEventListener('click', () => { if (currentUser) goCabinet(); else openAuth('login'); });
  heroCta.addEventListener('click', () => { if (currentUser) goCabinet(); else openAuth('register'); });
  document.querySelectorAll('.buy-btn').forEach(b => b.addEventListener('click', () => {
    if (currentUser) { goCabinet(); setTimeout(() => $('cabKeyInput').focus(), 400); }
    else openAuth('register');
  }));
  $('authClose').addEventListener('click', () => authModal.classList.remove('open'));
  authModal.addEventListener('click', e => { if (e.target === authModal) authModal.classList.remove('open'); });
  $('tabLogin').addEventListener('click', () => setAuthMode('login'));
  $('tabRegister').addEventListener('click', () => setAuthMode('register'));
  $('authSubmit').addEventListener('click', submitAuth);
  document.querySelectorAll('#authModal input').forEach(i => { if (i.closest('#resetBox')) return; i.addEventListener('keydown', e => { if (e.key === 'Enter') submitAuth(); }); });

  // ---------- cabinet actions ----------
  function cabError(t){ const m = $('cabMsg'); m.textContent = t; m.className = 'cab-msg err'; }
  function cabOk(t){ const m = $('cabMsg'); m.textContent = t; m.className = 'cab-msg ok'; }
  async function activateFromCabinet(){
    const raw = $('cabKeyInput').value.trim();
    if (!raw) return cabError('Введите ключ');
    if (!keyDays(normalizeKey(raw))) return cabError('Некорректный ключ');
    try {
      const d = await authCall('activate', { token: currentToken, key: raw });
      setSession(d.user, currentToken);
      $('cabKeyInput').value = '';
      cabOk('Ключ активирован, подписка продлена.');
    } catch(e) {
      cabError(e.message || 'Ошибка');
    }
  }
  $('cabActivate').addEventListener('click', activateFromCabinet);
  $('cabKeyInput').addEventListener('keydown', e => { if (e.key === 'Enter') activateFromCabinet(); });
  // loader download: backend serves the exe only with an active subscription
  function bindLoaderDownload(id, arch) {
    const el = $(id);
    if (!el) return;
    el.addEventListener('click', (ev) => {
      ev.preventDefault();
      if (!currentToken || !currentUser || !((currentUser.expiry || 0) > nowSec() || (currentUser.expiry1122 || 0) > nowSec() || (currentUser.expiry263 || 0) > nowSec())) {
        cabError('Скачивание доступно только с активной подпиской. Активируйте ключ.');
        return;
      }
      window.location.href = WORKER_BASE + '/download-loader?arch=' + arch + '&token=' + encodeURIComponent(currentToken);
    });
  }
  bindLoaderDownload('dl64', '64');
  bindLoaderDownload('dl32', '32');
  // version-gated loader download (backend checks that version's subscription)
  function bindVersionDownload(id, ver) {
    const el = $(id);
    if (!el) return;
    el.addEventListener('click', (ev) => {
      ev.preventDefault();
      const exp = ver === '1122' ? (currentUser && currentUser.expiry1122) : (currentUser && currentUser.expiry263);
      if (!currentToken || !currentUser || !(exp > nowSec())) {
        cabError('Скачивание доступно только с активной подпиской на эту версию. Активируйте ключ.');
        return;
      }
      window.location.href = WORKER_BASE + '/download-loader?arch=64&ver=' + ver + '&token=' + encodeURIComponent(currentToken);
    });
  }
  bindVersionDownload('dl1122', '1122');
  $('logoutBtn').addEventListener('click', async () => {
    try { await authCall('logout', { token: currentToken }); } catch(e) {}
    clearSession();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  const forgotLink = $('forgotLink');
  if (forgotLink) forgotLink.addEventListener('click', () => {
    const box = $('resetBox');
    if (!box) return;
    box.classList.toggle('show');
    if (box.classList.contains('show')) { $('resetLogin').value = $('authLogin').value; $('resetCode').focus(); }
  });
  const resetSubmitBtn = $('resetSubmit');
  const resetGetCodeBtn = $('resetGetCode');
  const resetMsg = $('resetMsg');
  function setResetMsg(text, ok) {
    if (!resetMsg) return;
    resetMsg.textContent = text || '';
    resetMsg.className = 'auth-msg ' + (ok ? 'ok' : (text ? 'err' : ''));
  }
  if (resetGetCodeBtn) resetGetCodeBtn.addEventListener('click', async () => {
    const login = ($('resetLogin').value || '').trim();
    if (login.length < 3) { setResetMsg('Введите логин', false); return; }
    const turnstile = turnstileToken();
    if (!turnstile) { renderTurnstile(); executeTurnstile(); return setResetMsg('Подтвердите, что вы не робот, и нажмите ещё раз', false); }
    resetGetCodeBtn.disabled = true;
    setResetMsg('Отправляем код в Telegram...', true);
    try {
      await authCall('tg-request-reset', { login, turnstile });
      resetTurnstile();
      setResetMsg('Если аккаунт привязан к Telegram, код отправлен в бота. Проверьте личные сообщения.', true);
    } catch(e) {
      resetTurnstile();
      if (e.code === 'banned' || e.code === 'ip_banned') showBannedUser(e.code);
      else setResetMsg(e.message || 'Ошибка', false);
    } finally {
      resetGetCodeBtn.disabled = false;
    }
  });
  if (resetSubmitBtn) resetSubmitBtn.addEventListener('click', async () => {
    const turnstile = turnstileToken();
    if (!turnstile) { renderTurnstile(); executeTurnstile(); return authError('Подтвердите, что вы не робот, и нажмите ещё раз'); }
    try {
      await authCall('reset-password', { login: $('resetLogin').value.trim(), code: $('resetCode').value.trim(), pass: $('resetPass').value, turnstile });
      resetTurnstile();
      $('resetBox').classList.remove('show');
      setResetMsg('', true);
      authMsg.textContent = 'Пароль изменён. Теперь войдите с новым паролем.';
      authMsg.className = 'auth-msg ok';
    } catch(e) { resetTurnstile(); if (e.code === 'banned' || e.code === 'ip_banned') showBannedUser(e.code); else authError(e.message || 'Ошибка'); }
  });
  document.querySelectorAll('#resetBox input').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter' && resetSubmitBtn) resetSubmitBtn.click(); }));
  const changePassBtn = $('changePassBtn');
  if (changePassBtn) changePassBtn.addEventListener('click', async () => {
    const cur = $('curPass').value;
    const nw = $('newPass').value;
    const m = $('passMsg');
    if (!cur || nw.length < 6) { m.textContent = 'Новый пароль — минимум 6 символов'; m.className = 'cab-msg err'; return; }
    try {
      const d = await authCall('change-password', { token: currentToken, currentPassword: cur, newPassword: nw });
      if (d.token) currentToken = d.token;
      $('curPass').value = ''; $('newPass').value = '';
      m.textContent = 'Пароль изменён.'; m.className = 'cab-msg ok';
    } catch(e) { m.textContent = e.message || 'Ошибка'; m.className = 'cab-msg err'; }
  });
  const paidResetBtn = $('paidResetBtn');
  if (paidResetBtn) paidResetBtn.addEventListener('click', async () => {
    const pass = $('paidPass').value;
    const key = $('paidKey').value.trim();
    const newHwid = $('paidNewHwid').value.trim();
    const m = $('paidMsg');
    if (!pass) { m.textContent = 'Введите пароль'; m.className = 'cab-msg err'; return; }
    if (!key) { m.textContent = 'Введите ключ сброса HWID (продаётся на FunPay)'; m.className = 'cab-msg err'; return; }
    if (newHwid && !/^[0-9a-fA-F]{64}$/.test(newHwid)) { m.textContent = 'Новый HWID должен состоять из 64 hex-символов. Или оставьте поле пустым.'; m.className = 'cab-msg err'; return; }
    try {
      const d = await authCall('reset-hwid-paid', { token: currentToken, password: pass, key, newHwid });
      setSession(d.user, d.token);
      $('paidPass').value = ''; $('paidKey').value = ''; $('paidNewHwid').value = '';
      m.textContent = 'HWID сброшен. ' + (newHwid ? 'Привязан к указанному устройству.' : 'Привяжется при следующем входе в лоадер на новом ПК.');
      m.className = 'cab-msg ok';
    } catch(e) { m.textContent = e.message || 'Ошибка'; m.className = 'cab-msg err'; }
  });
  (function(){ const saved = getCookie('vonex_login'); if (saved && !$('authLogin').value) $('authLogin').value = saved; })();
  renderSession();
  initSession().then(() => { if (!currentUser) location.href = 'index.html'; });
