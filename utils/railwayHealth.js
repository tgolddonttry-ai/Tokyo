const { createServer } = require('node:http');

// نقطة فحص داخلية بلا توكن أو أسماء أعضاء أو محتوى تذاكر.
function listenForHealth(isReady, port, host = '0.0.0.0') {
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.url !== '/ready' || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404).end();
      return;
    }
    const ready = isReady();
    res.writeHead(ready ? 200 : 503, { 'Content-Type': 'text/plain' });
    res.end(ready ? 'ready' : 'waiting');
  });
  return server.listen(port, host);
}

module.exports = { listenForHealth };
