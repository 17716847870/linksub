const EXTENSION_VERSION = '1.1.0';
const FETCH_TIMEOUT_MS = 25000;
const DYNAMIC_SCRIPT_ID = 'new-api-card-shop-bridge-sites';
const STORAGE_KEY_ORIGINS = 'authorizedOrigins';

const SUPPORTED_HOSTS = [
  'https://wzyp.cn',
  'https://catfk.com',
];

const SUPPORTED_HOST_SET = new Set(SUPPORTED_HOSTS);

function normalizeHttpOrigin(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return '';
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    return parsed.origin.toLowerCase();
  } catch {
    return '';
  }
}

function normalizeAllowedShopOrigin(rawUrl) {
  const origin = normalizeHttpOrigin(rawUrl);
  return SUPPORTED_HOST_SET.has(origin) ? origin : '';
}

function isLocalDefaultOrigin(origin) {
  return (
    origin === 'http://localhost' ||
    origin.startsWith('http://localhost:') ||
    origin === 'http://127.0.0.1' ||
    origin.startsWith('http://127.0.0.1:')
  );
}

async function loadAuthorizedOrigins() {
  const stored = await chrome.storage.local.get(STORAGE_KEY_ORIGINS);
  const rawList = Array.isArray(stored[STORAGE_KEY_ORIGINS])
    ? stored[STORAGE_KEY_ORIGINS]
    : [];
  const valid = [];
  for (const item of rawList) {
    const origin = normalizeHttpOrigin(item);
    if (!origin || SUPPORTED_HOST_SET.has(origin) || isLocalDefaultOrigin(origin)) {
      continue;
    }
    const granted = await chrome.permissions.contains({
      origins: [`${origin}/*`],
    });
    if (granted && !valid.includes(origin)) {
      valid.push(origin);
    }
  }
  if (valid.length !== rawList.length) {
    await chrome.storage.local.set({ [STORAGE_KEY_ORIGINS]: valid });
  }
  return valid;
}

async function syncDynamicContentScripts() {
  const origins = await loadAuthorizedOrigins();
  const existing = await chrome.scripting.getRegisteredContentScripts({
    ids: [DYNAMIC_SCRIPT_ID],
  });

  if (origins.length === 0) {
    if (existing.length > 0) {
      await chrome.scripting.unregisterContentScripts({
        ids: [DYNAMIC_SCRIPT_ID],
      });
    }
    return origins;
  }

  const matches = origins.map((origin) => `${origin}/*`);
  if (existing.length > 0) {
    await chrome.scripting.updateContentScripts([
      {
        id: DYNAMIC_SCRIPT_ID,
        matches,
        js: ['bridge.js'],
        runAt: 'document_start',
        persistAcrossSessions: true,
      },
    ]);
  } else {
    await chrome.scripting.registerContentScripts([
      {
        id: DYNAMIC_SCRIPT_ID,
        matches,
        js: ['bridge.js'],
        runAt: 'document_start',
        persistAcrossSessions: true,
      },
    ]);
  }
  return origins;
}

async function handleRegisterOrigin(payload) {
  const origin = normalizeHttpOrigin(payload && payload.origin);
  if (!origin || SUPPORTED_HOST_SET.has(origin)) {
    return { ok: false, message: '不支持授权该地址' };
  }
  if (!isLocalDefaultOrigin(origin)) {
    const granted = await chrome.permissions.contains({
      origins: [`${origin}/*`],
    });
    if (!granted) {
      return { ok: false, message: '浏览器未授予该站点权限' };
    }
    const existing = await loadAuthorizedOrigins();
    if (!existing.includes(origin)) {
      await chrome.storage.local.set({
        [STORAGE_KEY_ORIGINS]: [...existing, origin],
      });
    }
    await syncDynamicContentScripts();
  }

  const tabId = Number(payload && payload.tabId);
  if (Number.isInteger(tabId) && tabId > 0) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['bridge.js'],
      });
    } catch {
      // Tab may have navigated away; dynamic script will still load on next visit.
    }
  }

  const origins = await loadAuthorizedOrigins();
  return { ok: true, origins };
}

async function handleRemoveOrigin(payload) {
  const origin = normalizeHttpOrigin(payload && payload.origin);
  if (!origin) {
    return { ok: false, message: '无效站点地址' };
  }
  const existing = await loadAuthorizedOrigins();
  const next = existing.filter((item) => item !== origin);
  await chrome.storage.local.set({ [STORAGE_KEY_ORIGINS]: next });
  try {
    await chrome.permissions.remove({ origins: [`${origin}/*`] });
  } catch {
    // Ignore if already removed.
  }
  await syncDynamicContentScripts();
  return { ok: true, origins: next };
}

async function getMerchantToken(origin) {
  const tokenNames = ['merchant-token', 'merchant_token'];
  for (const name of tokenNames) {
    const cookie = await chrome.cookies.get({ url: origin, name });
    if (cookie && cookie.value && cookie.value.trim()) {
      try {
        return decodeURIComponent(cookie.value.trim());
      } catch {
        return cookie.value.trim();
      }
    }
  }

  const host = new URL(origin).hostname;
  const cookies = await chrome.cookies.getAll({ domain: host });
  for (const cookie of cookies) {
    const lower = String(cookie.name || '').toLowerCase();
    if (
      (lower === 'merchant-token' || lower === 'merchant_token') &&
      cookie.value &&
      cookie.value.trim()
    ) {
      try {
        return decodeURIComponent(cookie.value.trim());
      } catch {
        return cookie.value.trim();
      }
    }
  }
  return '';
}

function isLikelySessionExpired(statusCode, code, msg) {
  if (statusCode === 401 || statusCode === 403) {
    return true;
  }
  if (code === 401 || code === 403 || code === -1) {
    return true;
  }
  const text = String(msg || '');
  const lower = text.toLowerCase();
  return (
    lower.includes('token') ||
    lower.includes('login') ||
    lower.includes('unauth') ||
    text.includes('登录') ||
    text.includes('登陆') ||
    text.includes('过期') ||
    text.includes('失效')
  );
}

async function postCardShopJson(origin, path, payload, token) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(`${origin}${path}`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
        'Merchant-Token': token,
      },
      body: JSON.stringify(payload),
    });
    const text = await resp.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return {
      status: resp.status,
      json,
      networkError: null,
    };
  } catch (err) {
    const message =
      err && err.name === 'AbortError'
        ? '请求卡网超时，请检查本机网络后重试'
        : `请求卡网失败：${err instanceof Error ? err.message : String(err)}`;
    return {
      status: 0,
      json: null,
      networkError: message,
    };
  } finally {
    clearTimeout(timerId);
  }
}

async function handleListProducts(payload) {
  const origin = normalizeAllowedShopOrigin(payload && payload.baseUrl);
  if (!origin) {
    return {
      ok: false,
      sessionExpired: false,
      message: '扩展暂不支持该卡网域名（仅支持 wzyp.cn 与 catfk.com）',
    };
  }

  const token = await getMerchantToken(origin);
  if (!token) {
    return {
      ok: false,
      sessionExpired: true,
      notLoggedIn: true,
      message: `未检测到 ${origin} 的浏览器登录态，请先在当前浏览器登录该卡网商家后台`,
    };
  }

  const res = await postCardShopJson(
    origin,
    '/merchantApi/Goods/list',
    {
      goods_type: 'card',
      is_proxy: 0,
      current: 1,
      pageSize: 10000,
      status: 999,
    },
    token
  );

  if (res.networkError) {
    return { ok: false, sessionExpired: false, message: res.networkError };
  }
  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      sessionExpired: true,
      message: `卡网登录已过期（HTTP ${res.status}），请在当前浏览器重新登录 ${origin}`,
    };
  }
  if (!res.json || typeof res.json !== 'object') {
    if (res.status >= 400) {
      return {
        ok: false,
        sessionExpired: false,
        message: `卡网返回 HTTP ${res.status}`,
      };
    }
    return {
      ok: false,
      sessionExpired: true,
      message: `卡网返回了非 JSON 页面，请先在浏览器打开 ${origin} 商家后台刷新一次页面后再重试`,
    };
  }

  const code = Number(res.json.code);
  const msg = String(res.json.msg || '').trim();
  if (code !== 1) {
    const expired = isLikelySessionExpired(res.status, code, msg);
    return {
      ok: false,
      sessionExpired: expired,
      message: msg || `卡网返回错误码 ${code}`,
    };
  }

  const rawList =
    res.json.data && Array.isArray(res.json.data.list)
      ? res.json.data.list
      : [];

  const products = rawList.map((item) => ({
    id: Number(item.id) || 0,
    name: String(item.name || '').trim(),
    price: Number(item.price) || 0,
    stock_count:
      item.extend && Number.isFinite(Number(item.extend.stock_count))
        ? Number(item.extend.stock_count)
        : 0,
    sell_count: Number(item.sell_count) || 0,
    status: Number(item.status) || 0,
    link: typeof item.link === 'string' ? item.link : '',
  }));

  products.sort((a, b) => {
    const aEnabled = a.status === 1;
    const bEnabled = b.status === 1;
    if (aEnabled !== bEnabled) {
      return aEnabled ? -1 : 1;
    }
    if (a.price !== b.price) {
      return a.price - b.price;
    }
    return a.id - b.id;
  });

  return {
    ok: true,
    products,
  };
}

async function handleAddCards(payload) {
  const origin = normalizeAllowedShopOrigin(payload && payload.baseUrl);
  if (!origin) {
    return {
      ok: false,
      ambiguous: false,
      sessionExpired: false,
      message: '扩展暂不支持该卡网域名（仅支持 wzyp.cn 与 catfk.com）',
    };
  }

  const goodsId = Number(payload && payload.goodsId);
  const codes = Array.isArray(payload && payload.codes)
    ? payload.codes.map((c) => String(c || '').trim()).filter(Boolean)
    : [];

  if (!Number.isInteger(goodsId) || goodsId <= 0) {
    return {
      ok: false,
      ambiguous: false,
      sessionExpired: false,
      message: '商品 ID 无效',
    };
  }
  if (codes.length === 0) {
    return {
      ok: false,
      ambiguous: false,
      sessionExpired: false,
      message: '没有需要推送的兑换码',
    };
  }

  const token = await getMerchantToken(origin);
  if (!token) {
    return {
      ok: false,
      ambiguous: false,
      sessionExpired: true,
      message: `未检测到 ${origin} 的浏览器登录态，请先在当前浏览器登录该卡网商家后台`,
    };
  }

  const res = await postCardShopJson(
    origin,
    '/merchantApi/GoodsCardStorage/add',
    {
      goods_id: goodsId,
      content: `${codes.join('\n')}\n`,
      first: 0,
      remove_repeat: 0,
    },
    token
  );

  if (res.networkError) {
    return {
      ok: false,
      ambiguous: true,
      sessionExpired: false,
      message: res.networkError,
    };
  }
  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      ambiguous: false,
      sessionExpired: true,
      message: `卡网登录已过期（HTTP ${res.status}），请在当前浏览器重新登录 ${origin}`,
    };
  }
  if (res.status >= 500) {
    return {
      ok: false,
      ambiguous: true,
      sessionExpired: false,
      message: `卡网返回 HTTP ${res.status}`,
    };
  }
  if (!res.json || typeof res.json !== 'object') {
    return {
      ok: false,
      ambiguous: res.status >= 200 && res.status < 300,
      sessionExpired: false,
      message: `卡网返回非 JSON 响应（HTTP ${res.status}）`,
    };
  }

  const code = Number(res.json.code);
  const msg = String(res.json.msg || '').trim();
  if (code !== 1) {
    const expired = isLikelySessionExpired(res.status, code, msg);
    return {
      ok: false,
      ambiguous: false,
      sessionExpired: expired,
      message: msg || `卡网拒绝入库（code=${code}）`,
    };
  }

  return {
    ok: true,
    message: msg || `成功推送 ${codes.length} 张卡密`,
    pushedCount: codes.length,
  };
}

async function handleCheckStatus() {
  const shops = [];
  for (const origin of SUPPORTED_HOSTS) {
    const token = await getMerchantToken(origin);
    shops.push({
      origin,
      loggedIn: Boolean(token),
    });
  }
  const authorizedOrigins = await loadAuthorizedOrigins();
  return {
    ok: true,
    version: EXTENSION_VERSION,
    supportedHosts: SUPPORTED_HOSTS,
    shops,
    authorizedOrigins,
  };
}

chrome.runtime.onInstalled.addListener(() => {
  void syncDynamicContentScripts().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  void syncDynamicContentScripts().catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) {
    return;
  }
  if (!message || typeof message.action !== 'string') {
    return;
  }

  (async () => {
    try {
      switch (message.action) {
        case 'PING':
          sendResponse({
            ok: true,
            version: EXTENSION_VERSION,
            supportedHosts: SUPPORTED_HOSTS,
          });
          return;
        case 'CHECK_STATUS':
          sendResponse(await handleCheckStatus());
          return;
        case 'REGISTER_ORIGIN':
          sendResponse(await handleRegisterOrigin(message.payload));
          return;
        case 'REMOVE_ORIGIN':
          sendResponse(await handleRemoveOrigin(message.payload));
          return;
        case 'LIST_PRODUCTS':
          sendResponse(await handleListProducts(message.payload));
          return;
        case 'ADD_CARDS':
          sendResponse(await handleAddCards(message.payload));
          return;
        default:
          sendResponse({ ok: false, message: 'Unsupported action' });
      }
    } catch (err) {
      sendResponse({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  })();

  return true;
});
