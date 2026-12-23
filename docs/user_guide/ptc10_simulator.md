---
html_theme.sidebar_secondary.remove: true
---

# ASME PTC 10 Performance Test Simulator

Interactive closed-loop **ASME PTC 10 Type 2** test-bench simulator (`STC-380`, 6-stage straight-through centrifugal compressor with external balance-piston return line). Adjust compressor speed, throttle valve `HV-101`, suction cooler `E-101`, and `CO₂ / R134a / N₂` loop gas inventory in real time (`1×`, `10×`, or `100×` thermal soak fast-forward), hunt for pre-surge `FE-101` orifice flow oscillations, and convert recorded test points onto the expected contract performance map.

```{raw} html
<style>
  /* Use full available desktop width next to the left navigation sidebar for the 2-column test bench */
  .bd-page-width,
  main.bd-main .bd-content .bd-article-container {
    max-width: 100% !important;
  }
</style>

<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:0 0 12px;">
  <a href="../_static/ptc10_simulator.html" target="_blank" rel="noopener"
     style="display:inline-flex;align-items:center;gap:6px;padding:6px 13px;border-radius:4px;background:#1f77b4;color:#ffffff;font-weight:600;font-size:0.9rem;text-decoration:none;">
    Open Full-Screen Test Bench &#8599;
  </a>
  <a href="../_static/ptc10_simulator.html" download="ccp_ptc10_simulator.html"
     style="display:inline-flex;align-items:center;gap:6px;padding:6px 13px;border-radius:4px;border:1px solid var(--pst-color-border, #d1d5da);background:var(--pst-color-surface, #f3f4f5);color:var(--pst-color-text-base, #222832);font-weight:500;font-size:0.9rem;text-decoration:none;">
    Download Standalone HTML (Offline Use)
  </a>
</div>

<div style="border:1px solid var(--pst-color-border, #d1d5da);border-radius:6px;overflow:hidden;box-shadow:0 0.125rem 0.25rem rgba(0,0,0,0.075);margin-bottom:1rem;">
  <iframe
    id="ccpPtc10SimFrame"
    src="../_static/ptc10_simulator.html"
    title="ccp ASME PTC 10 Type 2 Performance Test Simulator"
    style="width:100%;height:940px;border:0;display:block;"
    loading="eager">
  </iframe>
</div>

<script>
(function () {
  var frame = document.getElementById('ccpPtc10SimFrame');
  if (!frame) return;

  function syncHeight() {
    try {
      var doc = frame.contentDocument || (frame.contentWindow && frame.contentWindow.document);
      if (!doc || !doc.body) return;
      var appEl = doc.querySelector('.app');
      var h = appEl ? Math.ceil(appEl.getBoundingClientRect().height + 8) : doc.body.scrollHeight;
      if (h > 400) frame.style.height = h + 'px';
    } catch (e) { /* ignore */ }
  }

  function syncTheme() {
    try {
      var pTheme = document.documentElement.getAttribute('data-theme');
      if (pTheme !== 'dark' && pTheme !== 'light') return;
      var doc = frame.contentDocument || (frame.contentWindow && frame.contentWindow.document);
      if (!doc || !doc.documentElement) return;
      if (doc.documentElement.getAttribute('data-theme') !== pTheme) {
        var btn = doc.getElementById('btnTheme');
        if (btn) btn.click();
        else doc.documentElement.setAttribute('data-theme', pTheme);
      }
    } catch (e) { /* ignore */ }
  }

  frame.addEventListener('load', function () {
    syncTheme();
    syncHeight();
    try {
      var doc = frame.contentDocument || frame.contentWindow.document;
      var appEl = doc && doc.querySelector('.app');
      if (appEl && typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(syncHeight).observe(appEl);
      }
    } catch (e) { /* ignore */ }
  });

  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(syncTheme).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });
  }
  window.addEventListener('resize', syncHeight);
})();
</script>
```
