/* Headless Chromium smoke & visual verification test for simulator/ptc10_simulator.html.
 * Uses Node v22+ built-in fetch + WebSocket over Chrome DevTools Protocol (zero npm deps).
 *
 * Run:
 *   node simulator/ptc10/test/smoke.cjs
 */
'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const HTML_PATH = path.resolve(__dirname, '..', '..', 'ptc10_simulator.html');
const OUT_DIR = process.env.SMOKE_SHOT_DIR || path.join(os.tmpdir(), 'ptc10-smoke-shots');

fs.mkdirSync(OUT_DIR, { recursive: true });

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function launchChromium() {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ptc10-chrome-'));
  const bin = fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : '/usr/bin/google-chrome-stable';
  const proc = spawn(bin, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--hide-scrollbars',
    '--allow-file-access-from-files',
    `--user-data-dir=${userDir}`,
    '--remote-debugging-port=0',
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let wsBrowserUrl = null;
  proc.stderr.on('data', (chunk) => {
    const s = chunk.toString();
    const m = s.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/);
    if (m) wsBrowserUrl = m[1];
  });

  for (let i = 0; i < 60 && !wsBrowserUrl; i++) {
    await sleep(100);
  }
  assert.ok(wsBrowserUrl, 'Failed to obtain DevTools WebSocket URL from Chromium');
  const hostPort = wsBrowserUrl.match(/127\.0\.0\.1:(\d+)/)[1];
  const targets = await (await fetch(`http://127.0.0.1:${hostPort}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === 'page');
  assert.ok(pageTarget, 'No page target found');

  return { proc, userDir, pageWsUrl: pageTarget.webSocketDebuggerUrl };
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.seq = 0;
    this.pending = new Map();
    this.consoleErrors = [];
    this.exceptions = [];

    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });

    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.exceptions.push(msg.params.exceptionDetails);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.consoleErrors.push(msg.params.args.map((a) => a.value || a.description).join(' '));
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`JS eval exception: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result ? res.result.value : undefined;
  }

  async screenshot(filename) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const outPath = path.join(OUT_DIR, filename);
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
    console.log(`  SHOT  ${outPath}`);
    return outPath;
  }

  close() {
    this.ws.close();
  }
}

(async () => {
  console.log('Running Headless Chromium Smoke Test on', HTML_PATH);
  const { proc, userDir, pageWsUrl } = await launchChromium();
  const cdp = new CDPClient(pageWsUrl);
  try {
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1600,
      height: 980,
      deviceScaleFactor: 1.5,
      mobile: false,
    });

    await cdp.send('Page.navigate', { url: `file://${HTML_PATH}` });
    await sleep(900);

    // Verify page booted cleanly
    const bootState = await cdp.eval(`({
      title: document.title,
      presetsCount: document.querySelectorAll('#selPreset option').length,
      rateBtns: Array.from(document.querySelectorAll('.btn-rate')).map((b) => b.getAttribute('data-rate')),
      svgExists: !!document.querySelector('#schematicHost svg'),
      mapW: document.getElementById('mapCanvas').width,
      stripW: document.getElementById('stripCanvas').width,
    })`);
    console.log('  BOOT ', bootState);
    if (cdp.exceptions.length || cdp.consoleErrors.length) {
      console.error('  BROWSER ERRORS:', JSON.stringify(cdp.exceptions, null, 2), cdp.consoleErrors);
    }
    assert.equal(bootState.presetsCount, 6, 'Should load all 6 presets');
    assert.deepEqual(bootState.rateBtns, ['1', '10', '100'], 'Should render 1x, 10x, and 100x buttons');
    assert.equal(bootState.svgExists, true, 'SVG schematic should render');
    assert.ok(bootState.mapW > 400 && bootState.stripW > 300, 'Canvases should initialize HiDPI');

    // 1. Run 5-point sweep in Baseline scenario using 100x fast-forward for thermal soak
    await cdp.eval(`document.querySelector('.btn-rate[data-rate="100"]').click()`);

    for (const v of [70.0, 62.0, 55.5, 50.5, 47.6]) {
      await cdp.eval(`(() => {
        const rng = document.getElementById('rngValve');
        rng.value = '${v}';
        rng.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await sleep(850); // ~85 s @ 100x in quick smoke test
      await cdp.eval(`document.getElementById('btnRecord').click()`);
    }

    const ptRows = await cdp.eval(`document.querySelectorAll('#ptsTbody tr').length`);
    assert.equal(ptRows, 5, 'Should have 5 recorded test points');
    const verdictTxt = await cdp.eval(`document.getElementById('verdictBox').innerText`);
    assert.ok(verdictTxt.includes('PASS'), `Expected PASS verdict, got: ${verdictTxt}`);
    await cdp.screenshot('shot_1_baseline_head.png');

    // 2. Scenario 4: High balance-piston leakage with Internal Rotor Points overlay on Efficiency map
    await cdp.eval(`(() => {
      const sel = document.getElementById('selPreset');
      sel.value = 'balance-leakage';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#mapAxisTabs [data-axis="eff"]').click();
      const chk = document.getElementById('chkShowRotor');
      chk.checked = true;
      chk.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    for (const v of [66.0, 55.5, 49.0]) {
      await cdp.eval(`(() => {
        const rng = document.getElementById('rngValve');
        rng.value = '${v}';
        rng.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await sleep(1150);
      await cdp.eval(`document.getElementById('btnRecord').click()`);
    }
    await cdp.screenshot('shot_2_balance_leak_eff.png');

    // 3. Scenario 5: Surge search at 1x real-time — capture pre-surge ripple & surge oscillation on FE-101 strip chart
    await cdp.eval(`(() => {
      document.querySelector('.btn-rate[data-rate="1"]').click();
      const sel = document.getElementById('selPreset');
      sel.value = 'surge-search';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#mapAxisTabs [data-axis="head"]').click();
      const chk = document.getElementById('chkShowRotor');
      chk.checked = false;
      chk.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(600);
    await cdp.eval(`(() => {
      const rng = document.getElementById('rngValve');
      rng.value = '47.2';
      rng.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(1400);
    await cdp.eval(`(() => {
      const rng = document.getElementById('rngValve');
      rng.value = '42.0';
      rng.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(1300);
    await cdp.screenshot('shot_3_surge_oscillations.png');

    // 4. Scenario 6: Gas tuning & Similarity tab at 1280x820 laptop viewport
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 860,
      deviceScaleFactor: 1.5,
      mobile: false,
    });
    await cdp.eval(`(() => {
      const sel = document.getElementById('selPreset');
      sel.value = 'gas-tuning';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#nbTabs [data-nbtab="sim"]').click();
    })()`);
    await sleep(700);
    await cdp.screenshot('shot_4_gas_similarity_1280.png');

    // 5. Verify sphinx-book-theme Dark Mode toggle at 1600x980
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1600,
      height: 980,
      deviceScaleFactor: 1.5,
      mobile: false,
    });
    await cdp.eval(`(() => {
      document.getElementById('btnTheme').click();
      const sel = document.getElementById('selPreset');
      sel.value = 'baseline-test';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#nbTabs [data-nbtab="guide"]').click();
    })()`);
    await sleep(500);
    const themeAttr = await cdp.eval(`document.documentElement.getAttribute('data-theme')`);
    assert.equal(themeAttr, 'dark', 'Theme button should switch to dark mode');
    await cdp.screenshot('shot_5_dark_theme.png');

    assert.equal(cdp.exceptions.length, 0, `Uncaught exceptions: ${JSON.stringify(cdp.exceptions)}`);
    assert.equal(cdp.consoleErrors.length, 0, `Console errors: ${JSON.stringify(cdp.consoleErrors)}`);
    console.log('Headless Chromium smoke test PASSED with 0 console/runtime errors.');
  } finally {
    cdp.close();
    proc.kill('SIGKILL');
    fs.rmSync(userDir, { recursive: true, force: true });
  }
})();
