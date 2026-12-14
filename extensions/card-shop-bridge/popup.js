const SHOP_LABELS = {
  'https://wzyp.cn': '链动小铺',
  'https://catfk.com': '云猫卡网',
};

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

    listEl.textContent = '';
    for (const shop of res.shops) {
      const row = document.createElement('div');
      row.className = 'row';

      const info = document.createElement('div');
      info.className = 'shop-info';

      const name = document.createElement('div');
      name.className = 'shop-name';
      name.textContent = SHOP_LABELS[shop.origin] || shop.origin;

      const host = document.createElement('div');
      host.className = 'shop-host';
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
      void renderStatus();
    });
  }
  void renderStatus();
});
