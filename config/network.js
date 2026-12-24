const http = require('node:http');
const https = require('node:https');

// بعض الاستضافات لا تسمح إلا بالخروج عبر وكيل HTTPS الذي تضبطه في البيئة
if (process.env.HTTPS_PROXY || process.env.https_proxy) {
  if (!http.setGlobalProxyFromEnv) {
    throw new Error('حدّث Node.js إلى آخر إصدار 24 LTS لاستخدام وكيل الشبكة.');
  }
  http.setGlobalProxyFromEnv();

  // تضع مكتبة ws دالة اتصال خاصة بها. نربط ترقية بوابة Discord وحدها بوكيل Node
  const originalRequest = https.request;
  https.request = function request(options) {
    if (options?.headers?.Upgrade === 'websocket' && !options.agent &&
        /^gateway(?:-[a-z0-9-]+)?\.discord\.gg$/i.test(options.host)) {
      options.agent = https.globalAgent;
    }
    return Reflect.apply(originalRequest, this, arguments);
  };
}
