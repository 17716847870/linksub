(() => {
  const CHANNEL = 'new-api-card-shop-bridge';
  const VERSION = '1.1.0';
  const SUPPORTED_HOSTS = ['https://wzyp.cn', 'https://catfk.com'];

  function postToPage(payload) {
    window.postMessage(
      {
        channel: CHANNEL,
        direction: 'ext-to-page',
        ...payload,
      },
      window.location.origin
    );
  }

  if (window.__NEW_API_CARD_SHOP_BRIDGE_LOADED__) {
    postToPage({
      type: 'READY',
      version: VERSION,
      supportedHosts: SUPPORTED_HOSTS,
    });
    return;
  }
  window.__NEW_API_CARD_SHOP_BRIDGE_LOADED__ = true;

  try {
    if (document.documentElement) {
      document.documentElement.dataset.newApiCardShopBridge = VERSION;
    }
  } catch {
    // Ignore early DOM errors before documentElement is ready.
  }

  postToPage({
    type: 'READY',
    version: VERSION,
    supportedHosts: SUPPORTED_HOSTS,
  });

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.origin !== window.location.origin) return;
    const data = event.data;
    if (
      !data ||
      data.channel !== CHANNEL ||
      data.direction !== 'page-to-ext' ||
      typeof data.requestId !== 'string' ||
      typeof data.action !== 'string'
    ) {
      return;
    }

    (async () => {
      try {
        const response = await chrome.runtime.sendMessage({
          action: data.action,
          payload: data.payload,
        });
        postToPage({
          type: 'RESPONSE',
          requestId: data.requestId,
          response: response || { ok: false, message: 'Empty extension response' },
        });
      } catch (err) {
        const raw = err instanceof Error ? err.message : String(err);
        const friendly = raw.includes('Extension context invalidated')
          ? '卡网助手扩展刚更新或重载，请刷新当前页面后重试'
          : raw;
        postToPage({
          type: 'RESPONSE',
          requestId: data.requestId,
          response: { ok: false, message: friendly },
        });
      }
    })();
  });
})();
