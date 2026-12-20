(function(){
  const $ = id => document.getElementById(id);
  const yearEl = $('year');
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  function getCookie(name){
    const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }
  function setCookie(name, value, days){
    let s = name + '=' + encodeURIComponent(value) + '; path=/; max-age=' + (days * 86400) + '; SameSite=Lax';
    if (location.protocol === 'https:') s += '; Secure';
    document.cookie = s;
  }

  // theme toggle (same storage as index/cabinet pages: localStorage + cookie)
  const themeToggle = $('themeToggle');
  if (themeToggle) themeToggle.addEventListener('click', () => {
    const root = document.documentElement;
    const next = root.dataset.theme === 'light' ? 'dark' : 'light';
    root.classList.add('theme-transition');
    root.dataset.theme = next;
    try { localStorage.setItem('vonex_theme', next); setCookie('vonex_theme', next, 365); } catch(e) {}
    setTimeout(() => root.classList.remove('theme-transition'), 550);
  });
  const seasonMoney = $('seasonMoney');
  const seasonSnow = $('seasonSnow');
  function setSeason(s){
    document.documentElement.dataset.season = s;
    try { localStorage.setItem('vonex_season', s); setCookie('vonex_season', s, 365); } catch(e) {}
  }
  if (seasonMoney) seasonMoney.addEventListener('click', () => { setSeason('money'); if (window.__moneyReset) window.__moneyReset(); });
  if (seasonSnow) seasonSnow.addEventListener('click', () => { setSeason('winter'); if (window.__snowReset) window.__snowReset(); });

  // reveal on scroll
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  }), { threshold: .12 });
  document.querySelectorAll('.reveal').forEach(el => io.observe(el));

  // header auth button: show username from the stored session token, if any
  const authBtn = $('authBtn');
  function tokenLogin(token){
    try {
      const head = token.split('.')[0];
      const payload = JSON.parse(atob(head.replace(/-/g, '+').replace(/_/g, '/')));
      return payload && payload.exp > Math.floor(Date.now()/1000) ? (payload.login || '') : '';
    } catch(e) { return ''; }
  }
  if (authBtn) {
    let token = '';
    try { token = localStorage.getItem('vonex_token') || ''; } catch(e) {}
    if (!token) token = getCookie('vonex_token');
    const login = token ? tokenLogin(token) : '';
    if (login) {
      authBtn.textContent = login;
      authBtn.href = 'cabinet.html';
    }
  }
})();
