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
  if (seasonMoney) seasonMoney.addEventListener('click', () => { setSeason('money'); if (window.__moneyReset) window.__moneyReset(); });
  if (seasonSnow) seasonSnow.addEventListener('click', () => { setSeason('winter'); if (window.__snowReset) window.__snowReset(); });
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
    if (!currentUser || !$('cabExpires')) return;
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
      if (cab) cab.classList.add('hidden');
      authBtn.textContent = 'Войти';
      heroCta.textContent = 'Зарегистрироваться';
      return;
    }
    if (cab) cab.classList.remove('hidden');
    authBtn.textContent = currentUser.login;
    heroCta.textContent = 'Кабинет';
    if (!cab) return; // cabinet lives on cabinet.html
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
      renderAdminUsers();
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
        else mkBtn('Бан', 'revoke', 'Забанить ' + u.login + '? Доступ к сайту и лоадеру будет закрыт.');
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
      setTimeout(() => { window.location.href = 'cabinet.html'; }, 50);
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
  function goCabinet(){ window.location.href = 'cabinet.html'; }

  authBtn.addEventListener('click', () => { if (currentUser) goCabinet(); else openAuth('login'); });
  heroCta.addEventListener('click', () => { if (currentUser) goCabinet(); else openAuth('register'); });
  document.querySelectorAll('.buy-btn').forEach(b => b.addEventListener('click', () => { window.open('https://funpay.com/users/20033833/', '_blank'); }));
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
  const cabActBtn = $('cabActivate');
  if (cabActBtn) cabActBtn.addEventListener('click', activateFromCabinet);
  const cabKeyInp = $('cabKeyInput');
  if (cabKeyInp) cabKeyInp.addEventListener('keydown', e => { if (e.key === 'Enter') activateFromCabinet(); });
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
  const logoutB = $('logoutBtn');
  if (logoutB) logoutB.addEventListener('click', async () => {
    try { await authCall('logout', { token: currentToken }); } catch(e) {}
    clearSession();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // falling snow over the hero (slow, drifting flakes)
  (function(){
    const cv = document.getElementById('snowCanvas');
    if (!cv) return;
    const ctx = cv.getContext('2d');
    let w = 0, h = 0, flakes = [];
    function resize(){
      const r = cv.parentElement.getBoundingClientRect();
      w = cv.width = Math.max(1, Math.floor(r.width));
      h = cv.height = Math.max(1, Math.floor(r.height));
    }
    function make(){
      const n = Math.min(170, Math.max(50, Math.floor(w / 9)));
      flakes = Array.from({length: n}, () => ({
        x: Math.random() * w, y: Math.random() * h,
        r: 0.55 + Math.random() * 0.9, s: 0.2 + Math.random() * 0.55,
        ph: Math.random() * Math.PI * 2, sw: 0.3 + Math.random() * 0.8
      }));
    }
    resize(); make();
    window.addEventListener('resize', () => { resize(); make(); });
    window.__snowReset = () => { resize(); make(); };
    let t = 0;
    (function tick(){
      t += 0.016;
      if (!flakes.length) make();
      ctx.clearRect(0, 0, w, h);
      const light = document.documentElement.dataset.theme === 'light';
      ctx.fillStyle = light ? 'rgba(90,110,140,0.75)' : 'rgba(255,255,255,0.9)';
      for (const f of flakes) {
        f.y += f.s;
        f.x += Math.sin(t * f.sw + f.ph) * 0.35;
        if (f.y > h + 4) { f.y = -4; f.x = Math.random() * w; }
        if (f.x > w + 4) f.x = -4;
        if (f.x < -4) f.x = w + 4;
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill();
      }
      requestAnimationFrame(tick);
    })();
  })();
  // snow accumulating at the very bottom of the page: starts at zero
  // and slowly grows while winter mode stays on
  (function(){
    const gcv = document.getElementById('snowGround');
    if (!gcv) return;
    const gctx = gcv.getContext('2d');
    const GH = 160;
    let gw = 0;
    let start = 0;
    function resize(){
      gw = gcv.width = Math.max(1, document.documentElement.clientWidth);
      gcv.height = GH;
    }
    resize();
    window.addEventListener('resize', resize);
    function depthAt(now){
      const p = Math.min(1, Math.max(0, (now - start) / 120000)); // full drift in ~2 min
      return 66 * (1 - Math.pow(1 - p, 3));
    }
    let t = 0;
    (function tick(){
      t += 0.016;
      if (document.documentElement.dataset.season === 'winter') {
        const now = Date.now();
        if (!start) start = now;
        const base = depthAt(now);
        gctx.clearRect(0, 0, gw, GH);
        if (base > 0.5) {
          const light = document.documentElement.dataset.theme === 'light';
          const grad = gctx.createLinearGradient(0, GH - base - 34, 0, GH);
          if (light) {
            grad.addColorStop(0, 'rgba(255,255,255,0)');
            grad.addColorStop(0.3, 'rgba(255,255,255,0.92)');
            grad.addColorStop(1, 'rgba(233,240,248,1)');
          } else {
            grad.addColorStop(0, 'rgba(223,233,244,0)');
            grad.addColorStop(0.3, 'rgba(223,233,244,0.92)');
            grad.addColorStop(1, 'rgba(201,214,231,0.98)');
          }
          gctx.fillStyle = grad;
          gctx.beginPath();
          gctx.moveTo(0, GH);
          for (let x = 0; x <= gw; x += 6) {
            const y = GH - base
              - Math.sin(x * 0.004 + t * 0.22) * base * 0.22
              - Math.sin(x * 0.011 - t * 0.16) * base * 0.09
              - Math.sin(x * 0.0016 + 1.7) * base * 0.16;
            gctx.lineTo(x, y);
          }
          gctx.lineTo(gw, GH);
          gctx.closePath();
          gctx.fill();
        }
      } else {
        start = 0;
        gctx.clearRect(0, 0, gw, GH);
      }
      requestAnimationFrame(tick);
    })();
  })();
  // money mode: vector dollar bills slowly drifting from the top layer
  (function(){
    const cv = document.getElementById('moneyCanvas');
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const billImg = new Image();
    billImg.src = 'assets/dollar.png';
    let w = 0, h = 0, dpr = 1, bills = [];
    function rr(x, y, bw, bh, r){
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + bw - r, y); ctx.quadraticCurveTo(x + bw, y, x + bw, y + r);
      ctx.lineTo(x + bw, y + bh - r); ctx.quadraticCurveTo(x + bw, y + bh, x + bw - r, y + bh);
      ctx.lineTo(x + r, y + bh); ctx.quadraticCurveTo(x, y + bh, x, y + bh - r);
      ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }
    function spawn(initial){
      const scale = 0.55 + Math.random() * 0.5;
      const baseRot = (Math.random() - .5) * 0.9;
      return {
        x: Math.random() * w,
        y: initial ? Math.random() * h : -70 * scale,
        scale,
        vy: 0.16 + Math.random() * 0.26,
        baseRot,
        sway: 0.35 + Math.random() * 0.6,
        swayAmp: 9 + Math.random() * 15,
        flutter: 0.9 + Math.random() * 1.5,
        ph: Math.random() * Math.PI * 2,
        alpha: 0.5 + Math.random() * 0.35
      };
    }
    function make(){
      const n = Math.min(26, Math.max(10, Math.floor(w / 68)));
      bills = Array.from({length: n}, () => spawn(true));
    }
    function resize(){
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = Math.max(1, window.innerWidth);
      h = Math.max(1, window.innerHeight);
      cv.width = Math.floor(w * dpr);
      cv.height = Math.floor(h * dpr);
      cv.style.width = w + 'px';
      cv.style.height = h + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      make();
    }
    function drawBill(b, t){
      const bw = 68 * b.scale, bh = 30 * b.scale;
      ctx.save();
      // pendulum sway: drift side-to-side, tilt back and forth, slight bob,
      // plus paper flutter (horizontal squeeze) like a falling bill
      const swayX = Math.sin(t * b.sway + b.ph) * b.swayAmp * b.scale;
      const bobY = Math.sin(t * b.sway * 0.7 + b.ph * 1.3) * 3.5 * b.scale;
      const swayR = Math.sin(t * b.sway * 1.25 + b.ph * 1.7) * 0.22;
      ctx.translate(b.x + swayX, b.y + bobY);
      ctx.rotate(b.baseRot + swayR);
      ctx.scale(0.8 + 0.2 * Math.cos(t * b.flutter + b.ph), 1.0);
      ctx.globalAlpha = b.alpha;
      ctx.shadowColor = 'rgba(0,0,0,.38)';
      ctx.shadowBlur = 9 * b.scale;
      ctx.shadowOffsetY = 3 * b.scale;
      if (billImg.complete && billImg.naturalWidth > 0) {
        const ibh = bw * billImg.naturalHeight / billImg.naturalWidth;
        ctx.drawImage(billImg, -bw / 2, -ibh / 2, bw, ibh);
        ctx.restore();
        return;
      }
      rr(-bw / 2, -bh / 2, bw, bh, 2.6 * b.scale);
      ctx.fillStyle = '#79cf97';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 1.1 * b.scale;
      ctx.strokeStyle = '#2f8f5b';
      ctx.stroke();
      rr(-bw / 2 + 2.4 * b.scale, -bh / 2 + 2.4 * b.scale, bw - 4.8 * b.scale, bh - 4.8 * b.scale, 1.3 * b.scale);
      ctx.lineWidth = .7 * b.scale;
      ctx.strokeStyle = '#4fae75';
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, 0, bh * .33, bh * .36, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(47,143,91,.75)';
      ctx.lineWidth = 1 * b.scale;
      ctx.stroke();
      ctx.fillStyle = '#266d49';
      ctx.font = '900 ' + Math.round(14 * b.scale) + 'px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('$', 0, 1 * b.scale);
      ctx.font = '800 ' + Math.round(6 * b.scale) + 'px Arial, sans-serif';
      ctx.fillText('V', -bw / 2 + 6 * b.scale, -bh / 2 + 6 * b.scale);
      ctx.fillText('V', bw / 2 - 6 * b.scale, bh / 2 - 6 * b.scale);
      ctx.restore();
    }
    resize();
    window.addEventListener('resize', resize);
    window.__moneyReset = resize;
    let t = 0;
    (function tick(){
      t += 0.016;
      ctx.clearRect(0, 0, w, h);
      if (document.documentElement.dataset.season === 'money') {
        if (!bills.length) make();
        for (const b of bills) {
          b.y += b.vy;
          if (b.y > h + 70 * b.scale) Object.assign(b, spawn(false));
          drawBill(b, t);
        }
      } else {
        bills = [];
      }
      requestAnimationFrame(tick);
    })();
  })();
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
  (function(){ const saved = getCookie('vonex_login'); if (saved && !$('authLogin').value) $('authLogin').value = saved; })();
  renderSession();
  initSession();
