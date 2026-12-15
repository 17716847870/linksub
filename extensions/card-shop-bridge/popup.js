const SHOP_LABELS = {
  'https://wzyp.cn': '链动小铺',
  'https://catfk.com': '云猫卡网',
};

const SHOP_ORIGIN_SET = new Set(Object.keys(SHOP_LABELS));

function parseHttpOrigin(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin.toLowerCase();
  } catch {
    return '';
  }
}

function isLocalOrigin(origin) {
  return (
    origin === 'http://localhost' ||
    origin.startsWith('http://localhost:') ||
    origin === 'http://127.0.0.1' ||
    origin.startsWith('http://127.0.0.1:')
  );
}

function setStatusMessage(text) {
  const el = document.getElementById('status-msg');
  if (el) el.textContent = text;
}

async function renderSiteAuth(authorizedOrigins) {
  const container = document.getElementById('site-auth');
  if (!container) return;
  container.textContent = '';

  const [activeTab] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  });
  const currentOrigin = parseHttpOrigin(activeTab && activeTab.url);
  const currentTabId = activeTab ? activeTab.id : 0;

  if (currentOrigin && !SHOP_ORIGIN_SET.has(currentOrigin)) {
    const alreadyAuthorized =
      isLocalOrigin(currentOrigin) || authorizedOrigins.includes(currentOrigin);

    const row = document.createElement('div');
    row.className = 'row';

    const info = document.createElement('div');
    info.className = 'info';

    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = currentOrigin;

    const sub = document.createElement('div');
    sub.className = 'sub';
    sub.textContent = alreadyAuthorized
      ? '当前站点已授权连接本地扩展'
      : '点击右侧按钮授权此 New API 站点';

    info.appendChild(name);
    info.appendChild(sub);

    const actions = document.createElement('div');
    actions.className = 'actions';

    if (alreadyAuthorized) {
      const badge = document.createElement('span');
      badge.className = 'badge badge-ok';
      badge.textContent = '已授权';
      actions.appendChild(badge);
    } else {
      const grantBtn = document.createElement('button');
      grantBtn.type = 'button';
      grantBtn.className = 'primary';
      grantBtn.textContent = '授权当前站点';
      grantBtn.addEventListener('click', () => {
        // Call chrome.permissions.request synchronously in the click handler
        // before any await so the user gesture is preserved.
        const permissionPromise = chrome.permissions.request({
          origins: [`${currentOrigin}/*`],
        });
        (async () => {
          try {
            const granted = await permissionPromise;
            if (!granted) {
              setStatusMessage('已取消站点授权');
              return;
            }
            const res = await chrome.runtime.sendMessage({
              action: 'REGISTER_ORIGIN',
              payload: { origin: currentOrigin, tabId: currentTabId },
            });
            if (res && res.ok) {
              setStatusMessage(`已授权 ${currentOrigin}，可直接回到弹窗补货`);
              await renderStatus();
            } else {
              setStatusMessage(
                (res && res.message) || '站点授权失败，请重试'
              );
            }
          } catch (err) {
            setStatusMessage(
              `授权失败：${err instanceof Error ? err.message : String(err)}`
            );
          }
        })();
      });
      actions.appendChild(grantBtn);
    }

    row.appendChild(info);
    row.appendChild(actions);
    container.appendChild(row);
  }

  for (const origin of authorizedOrigins) {
    if (origin === currentOrigin) {
      const removeRow = document.createElement('div');
      removeRow.className = 'row';
      const info = document.createElement('div');
      info.className = 'info';
      const sub = document.createElement('div');
      sub.className = 'sub';
      sub.textContent = `已保存授权：${origin}`;
      info.appendChild(sub);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'danger';
      removeBtn.textContent = '移除授权';
      removeBtn.addEventListener('click', async () => {
        await chrome.runtime.sendMessage({
          action: 'REMOVE_ORIGIN',
          payload: { origin },
        });
        setStatusMessage(`已移除 ${origin} 授权`);
        await renderStatus();
      });

      removeRow.appendChild(info);
      removeRow.appendChild(removeBtn);
      container.appendChild(removeRow);
      continue;
    }

    const row = document.createElement('div');
    row.className = 'row';

    const info = document.createElement('div');
    info.className = 'info';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = origin;
    info.appendChild(name);

    const actions = document.createElement('div');
    actions.className = 'actions';
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'danger';
    removeBtn.textContent = '移除';
    removeBtn.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({
        action: 'REMOVE_ORIGIN',
        payload: { origin },
      });
      setStatusMessage(`已移除 ${origin} 授权`);
      await renderStatus();
    });
    actions.appendChild(removeBtn);

    row.appendChild(info);
    row.appendChild(actions);
    container.appendChild(row);
  }

  if (container.childElementCount === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '请切换到你的 New API 后台标签页后再点击此图标授权。';
    container.appendChild(empty);
  }
}

async function renderStatus() {
  const listEl = document.getElementById('shop-list');
  const versionEl = document.getElementById('version');
  if (!listEl) return;

  listEl.textContent = '检测中...';
  try {
    const res = await chrome.runtime.sendMessage({ action: 'CHECK_STATUS' });
    if (!res || !res.ok || !Array.isArray(res.shops)) {
      listEl.textContent = '状态读取失败，请点击刷新重试';
      return;
    }
    if (versionEl && res.version) {
      versionEl.textContent = `v${res.version}`;
    }

    await renderSiteAuth(
      Array.isArray(res.authorizedOrigins) ? res.authorizedOrigins : []
    );

    listEl.textContent = '';
    for (const shop of res.shops) {
      const row = document.createElement('div');
      row.className = 'row';

      const info = document.createElement('div');
      info.className = 'info';

      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = SHOP_LABELS[shop.origin] || shop.origin;

      const host = document.createElement('div');
      host.className = 'sub';
      host.textContent = shop.origin;

      info.appendChild(name);
      info.appendChild(host);

      const actions = document.createElement('div');
      actions.className = 'actions';

      const badge = document.createElement('span');
      badge.className = `badge ${shop.loggedIn ? 'badge-ok' : 'badge-warn'}`;
      badge.textContent = shop.loggedIn ? '已登录' : '未登录';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.textContent = shop.loggedIn ? '打开' : '去登录';
      openBtn.addEventListener('click', async () => {
        await chrome.tabs.create({ url: `${shop.origin}/merchant` });
      });

      actions.appendChild(badge);
      actions.appendChild(openBtn);

      row.appendChild(info);
      row.appendChild(actions);
      listEl.appendChild(row);
    }
  } catch {
    listEl.textContent = '扩展通信失败，请刷新重试';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const refreshBtn = document.getElementById('refresh-btn');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
      setStatusMessage('');
      void renderStatus();
    });
  }
  void renderStatus();
});
