(function(){
  try {
    if (document.cookie.indexOf('vonex_cookie_consent=1') !== -1) return;
  } catch(e) {}
  var bar = document.createElement('div');
  bar.className = 'cookie-banner';
  bar.innerHTML = '<p>Мы используем файлы cookie, чтобы сессия входа сохранялась между посещениями, а сайт работал корректно. Продолжая пользоваться сайтом, вы соглашаетесь с этим.</p>' +
    '<div class="cookie-actions"><a class="btn btn-ghost btn-sm" href="agreement.html">Подробнее</a><button class="btn btn-white btn-sm" type="button" id="cookieOk">Понятно</button></div>';
  document.body.appendChild(bar);
  var btn = document.getElementById('cookieOk');
  if (btn) btn.addEventListener('click', function(){
    var s = 'vonex_cookie_consent=1; path=/; max-age=' + (365 * 86400) + '; SameSite=Lax';
    if (location.protocol === 'https:') s += '; Secure';
    document.cookie = s;
    bar.remove();
  });
})();
