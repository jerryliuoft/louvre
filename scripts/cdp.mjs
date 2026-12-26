// Tiny DevTools-protocol client for the test app started by `npm run desktop:test`.
//
//   node scripts/cdp.mjs eval "<js expression>" [ms]  # run JS in the page, print result + console output for [ms]
//   node scripts/cdp.mjs shot out.png                  # screenshot the webview
import { writeFileSync } from 'node:fs';

const [cmd, arg, ms = '1000'] = process.argv.slice(2);
const targets = await (await fetch('http://127.0.0.1:9222/json')).json();
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);

let id = 0;
const pending = new Map();
const send = (method, params = {}) =>
  new Promise((res) => {
    pending.set(++id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });

ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (pending.has(d.id)) return pending.get(d.id)(d.result ?? d.error);
  if (d.method === 'Page.javascriptDialogOpening') {
    // e.g. the delete confirmation: accept it, as a user clicking OK would
    console.log('[dialog]', d.params.message);
    send('Page.handleJavaScriptDialog', { accept: true });
  } else if (d.method === 'Runtime.consoleAPICalled') {
    console.log(
      `[console.${d.params.type}]`,
      d.params.args.map((a) => a.value ?? a.description).join(' '),
    );
  } else if (d.method === 'Runtime.exceptionThrown') {
    const e = d.params.exceptionDetails;
    console.log('[exception]', e.exception?.description ?? e.text);
  }
};

ws.onopen = async () => {
  if (cmd === 'shot') {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(arg, Buffer.from(r.data, 'base64'));
    console.log('saved', arg);
    process.exit(0);
  }
  await send('Runtime.enable');
  await send('Page.enable');
  const r = await send('Runtime.evaluate', {
    expression: arg,
    awaitPromise: true,
    returnByValue: true,
  });
  console.log(
    JSON.stringify(r.result?.value ?? r.exceptionDetails?.exception?.description ?? r, null, 1),
  );
  setTimeout(() => process.exit(0), Number(ms));
};
