const css = new URL('./login.css', import.meta.url).href;
const loginUrl = new URL('./login', import.meta.url);

function loadStyle() {
  if (!document.querySelector('link[data-journal-login]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = css;
    link.dataset.journalLogin = '';
    document.head.append(link);
  }
}

function rateMessage(value) {
  if (!value) return '尝试次数过多，请稍后再登录。';
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  if (!Number.isFinite(seconds) || seconds <= 0) return '尝试次数过多，请稍后再登录。';
  const wait = seconds < 60 ? seconds + ' 秒' : Math.ceil(seconds / 60) + ' 分钟';
  return '尝试次数过多，请在 ' + wait + '后再登录。';
}

export function renderLogin(root, { onSuccess, message = '' } = {}) {
  loadStyle();
  root.innerHTML = '<section class="login-card" aria-labelledby="journal-login-title">' +
    '<header class="login-heading"><h1 id="journal-login-title">账号登录</h1>' +
    '<p>在手机和电脑上使用同一账号，即可同步训练记录和每周计划。</p></header>' +
    '<form class="login-form" method="post" autocomplete="on">' +
    '<label for="journal-username">账号</label>' +
    '<input type="text" id="journal-username" name="username" required autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="next" placeholder="输入你的账号">' +
    '<label for="journal-password">密码</label>' +
    '<div class="login-password"><input type="password" id="journal-password" name="password" required autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" placeholder="输入密码">' +
    '<button type="button" class="login-reveal" aria-controls="journal-password" aria-label="显示密码" aria-pressed="false">显示</button></div>' +
    '<p class="login-message" aria-live="polite" aria-atomic="true" hidden></p>' +
    '<button class="primary login-submit" type="submit">登录</button></form></section>';
  const form = root.querySelector('.login-form');
  form.action = loginUrl.href;
  const username = form.elements.username;
  const password = form.elements.password;
  const reveal = form.querySelector('.login-reveal');
  const submit = form.querySelector('.login-submit');
  const hint = form.querySelector('.login-message');
  let busy = false;

  function status(text, error = false) {
    hint.textContent = text;
    hint.hidden = !text;
    hint.classList.toggle('is-error', error);
  }

  function mask(show) {
    password.type = show ? 'text' : 'password';
    reveal.textContent = show ? '隐藏' : '显示';
    reveal.setAttribute('aria-pressed', String(show));
    reveal.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
  }

  function working(value) {
    busy = value;
    form.setAttribute('aria-busy', String(value));
    username.readOnly = value;
    password.readOnly = value;
    reveal.disabled = value;
    submit.disabled = value;
    submit.textContent = value ? '正在登录…' : '登录';
  }

  status(message);
  reveal.onclick = () => mask(password.type === 'password');
  username.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229 && !busy && username.value.trim()) {
      event.preventDefault();
      password.focus();
    }
  };
  form.oninput = () => {
    if (hint.classList.contains('is-error')) status('');
    username.setCustomValidity('');
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const name = username.value.trim();
    if (!name) {
      username.setCustomValidity('请输入账号。');
      username.reportValidity();
      return;
    }
    if (!form.reportValidity()) return;
    status('');
    mask(false);
    working(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16000);
    let accepted = false;
    try {
      const response = await fetch(loginUrl, {
        method: 'POST',
        credentials: 'same-origin',
        referrerPolicy: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({username: name, password: password.value}),
        signal: controller.signal
      });
      if (!form.isConnected) return;
      if (response.status === 401) {
        status('账号或密码不正确，请核对后重试。', true);
        return;
      }
      if (response.status === 429) {
        status(rateMessage(response.headers.get('Retry-After')), true);
        return;
      }
      if (!response.ok) {
        status('登录服务暂时不可用，请稍后重试。', true);
        return;
      }
      const user = await response.json();
      if (!form.isConnected) return;
      if (typeof user.username !== 'string' || !user.username) {
        status('未能确认账号，请重新登录。', true);
        return;
      }
      accepted = true;
      password.value = '';
      await onSuccess?.({username: user.username});
    } catch {
      if (!form.isConnected) return;
      const text = accepted ? '账号已登录，暂时无法加载训练记录。请刷新再试。' :
        navigator.onLine === false ? '设备已离线，请联网后登录。' : '连不上服务器，请检查网络后重试。';
      status(text, true);
    } finally {
      clearTimeout(timer);
      if (form.isConnected) working(false);
    }
  };
}
