(function(){
  const $ = id => document.getElementById(id);
  const WORKER_BASE = 'https://vonex-backend.onrender.com';
  const ERRORS = {
    bad_credentials: 'Неверный логин или пароль',
    short_login: 'Логин должен быть от 3 символов',
    short_password: 'Пароль должен быть от 6 символов',
    login_taken: 'Такой логин уже занят',
    email_taken: 'Такой email уже занят',
    invalid_email: 'Некорректный email',
    invalid_key: 'Некорректный ключ',
    key_used: 'Этот ключ уже активирован',
    bad_token: 'Сессия истекла. Войдите снова.',
    hwid_mismatch: 'HWID не совпадает с устройством регистрации',
    subscription_expired: 'Подписка истекла. Активируйте ключ.',
    captcha_failed: 'Подтвердите, что вы не робот',
    bad_reset_code: 'Код недействителен или истёк',
    rate_limited: 'Слишком много попыток. Попробуйте позже.',
    beta_requires_subscription: 'Beta можно активировать только при активной обычной подписки',
    hwid_required: 'Не удалось определить устройство'
  };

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

  async function sha256Hex(text){
    if (window.crypto && crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
    }
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
    return 'fnv' + h.toString(16);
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

  let authMode = 'login';
  const authMsg = $('authMsg');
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

  function authOk(t){ authMsg.textContent = t; authMsg.className = 'auth-msg ok'; }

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

  async function workerPost(path, body){
    const res = await fetch(WORKER_BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    let data = null;
    try { data = await res.json(); } catch(e) {}
    if (!data || !data.ok) {
      const e = new Error(ERRORS[data && data.error] || (data && data.error) || 'Ошибка сервера');
      e.code = data && data.error;
      e.server = true;
      throw e;
    }
    return data;
  }

  function saveSession(user, token){
    try { localStorage.setItem('vonex_token', token); setCookie('vonex_token', token, 7); } catch(e) {}
    try { setCookie('vonex_login', user.login || '', 30); } catch(e) {}
    try { localStorage.removeItem('vonex_site_token'); localStorage.removeItem('vonex_site_session'); } catch(e) {}
  }

  function setAuthMode(m){
    authMode = m;
    const reg = m === 'register';
    $('tabLogin').classList.toggle('active', !reg);
    $('tabRegister').classList.toggle('active', reg);
    $('authTitle').textContent = reg ? 'Регистрация' : 'Войти';
    $('authSub').innerHTML = reg
      ? 'Создайте аккаунт <b>VONEX</b> — это займёт меньше минуты.'
      : 'Войдите в аккаунт <b>VONEX</b> и продолжайте с того места, где остановились.';
    $('authEmailWrap').classList.toggle('show', reg);
    $('authSubmitText').textContent = reg ? 'Создать аккаунт' : 'Войти';
    $('loginAlt').innerHTML = reg
      ? 'Уже есть аккаунт? <button id="goLogin" type="button">Войти</button>'
      : 'Нет аккаунта? <button id="goRegister" type="button">Зарегистрироваться</button>';
    const gl = $('goLogin'); if (gl) gl.addEventListener('click', () => setAuthMode('login'));
    const gr = $('goRegister'); if (gr) gr.addEventListener('click', () => setAuthMode('register'));
    authMsg.textContent = ''; authMsg.className = 'auth-msg';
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
      const data = authMode === 'register'
        ? await workerPost('/site-register', { login, password: pass, key: '', email, hwid, turnstile })
        : await workerPost('/site-login', { login, password: pass, hwid, turnstile });
      resetTurnstile();
      if (data.token) saveSession(data, data.token);
      window.location.href = 'cabinet.html';
    } catch(e) {
      resetTurnstile();
      if (e.code === 'banned' || e.code === 'ip_banned') showBannedUser(e.code); else authError(e.message || 'Ошибка');
    }
  }

  $('tabLogin').addEventListener('click', () => setAuthMode('login'));
  $('tabRegister').addEventListener('click', () => setAuthMode('register'));
  $('authSubmit').addEventListener('click', submitAuth);
  document.querySelectorAll('.login-box input').forEach(i => {
    if (i.closest('#resetBox')) return;
    i.addEventListener('keydown', e => { if (e.key === 'Enter') submitAuth(); });
  });

  const passEye = $('passEye');
  if (passEye) passEye.addEventListener('click', () => {
    const p = $('authPass');
    p.type = p.type === 'password' ? 'text' : 'password';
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
      await workerPost('/tg-request-reset', { login, turnstile });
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
      await workerPost('/reset-password', { login: $('resetLogin').value.trim(), code: $('resetCode').value.trim(), pass: $('resetPass').value, turnstile });
      resetTurnstile();
      $('resetBox').classList.remove('show');
      setResetMsg('', true);
      authMsg.textContent = 'Пароль изменён. Теперь войдите с новым паролем.';
      authMsg.className = 'auth-msg ok';
    } catch(e) { resetTurnstile(); if (e.code === 'banned' || e.code === 'ip_banned') showBannedUser(e.code); else authError(e.message || 'Ошибка'); }
  });
  document.querySelectorAll('#resetBox input').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter' && resetSubmitBtn) resetSubmitBtn.click(); }));

  const saved = getCookie('vonex_login');
  if (saved && !$('authLogin').value) $('authLogin').value = saved;

  setAuthMode(new URLSearchParams(location.search).get('mode') === 'register' ? 'register' : 'login');
  requestAnimationFrame(renderTurnstile);

  // already signed in? straight to the cabinet
  let existing = '';
  try { existing = localStorage.getItem('vonex_token') || ''; } catch(e) {}
  if (!existing) existing = getCookie('vonex_token');
  if (existing) {
    workerPost('/me', { token: existing }).then(() => {
      window.location.href = 'cabinet.html';
    }).catch(e => {
      if (e && e.code === 'bad_token') {
        try { localStorage.removeItem('vonex_token'); } catch(err) {}
        eraseCookie('vonex_token');
      }
    });
  }
})();
