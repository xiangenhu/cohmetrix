const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const release = 'https://oauth.skoonline.org/sdk/v2.0.0-preview.3';
test('primary templates use one matched central stylesheet and mount', () => {
  for (const page of ['index.html', 'landing.html', 'app.html']) {
    const html = read(page);
    assert.equal(html.split(release + '/studio.css').length, 2, page);
    assert.equal(html.split('id="studio-footer-host"').length, 2, page);
    assert.equal(html.split('src="/js/studio-mount.js"').length, 2, page);
    assert.ok(html.indexOf(release + '/studio.css') < html.indexOf('src="/js/studio-mount.js"'), page);
  }
});
test('footer uses central renderer and locale detection; launcher uses matched release', () => {
  const shell = read('js/studio-mount.js');
  const launcher = read('js/personal-ai.js');
  assert.ok(shell.includes(release + '/studio.js'));
  assert.ok(shell.includes('mountStudioFooter(host, { language, appUrl: window.location.href })'));
  assert.ok(shell.includes('I18nConfig.detectLanguage()'));
  assert.ok(launcher.includes(release + '/studio.js'));
  assert.ok(launcher.includes(release + '/studio.css'));
  assert.ok(!launcher.includes('preview.1'));
  assert.ok(launcher.indexOf('Invalid gateway origin') < launcher.indexOf('document.head.appendChild(link)'));
});

test('AI launcher rejects mismatched central asset pair before mounting', () => {
  const source = read('js/personal-ai.js');
  assert.ok(source.includes("existingStyle.href !== styleUrl"));
  assert.ok(source.includes("shared.STUDIO_RELEASE !== '2.0.0-preview.3'"));
  assert.ok(source.indexOf("shared.STUDIO_RELEASE !==") < source.indexOf("launcher = mountAccountLauncher"));
});

test('footer follows existing html lang changes without duplicate mounts', async () => {
  const source = read('js/studio-mount.js').replace(
    "import('https://oauth.skoonline.org/sdk/v2.0.0-preview.3/studio.js')",
    'Promise.resolve(shared)'
  );
  const host = {};
  const root = { lang: 'en' };
  const mounts = [], destroyed = [];
  let onChange;
  const document = { documentElement: root, getElementById: () => host };
  const window = { location: { href: 'https://neocohmetrix.skoonline.org/' } };
  const I18nConfig = { detectLanguage: () => 'en' };
  const shared = {
    STUDIO_RELEASE: '2.0.0-preview.3',
    mountStudioFooter(target, config) {
      assert.equal(target, host);
      mounts.push(config.language);
      return { destroy() { destroyed.push(config.language); } };
    }
  };
  class MutationObserver {
    constructor(fn) { onChange = fn; }
    observe(target, options) {
      assert.equal(target, root);
      assert.deepEqual(options.attributeFilter, ['lang']);
    }
  }
  const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
  await new AsyncFunction('document', 'window', 'I18nConfig', 'MutationObserver', 'shared', source)(
    document, window, I18nConfig, MutationObserver, shared
  );
  assert.deepEqual(mounts, ['en']);
  root.lang = 'zh'; onChange(); onChange();
  assert.deepEqual(mounts, ['en', 'zh']);
  assert.deepEqual(destroyed, ['en']);
  root.lang = 'en'; onChange();
  assert.deepEqual(mounts, ['en', 'zh', 'en']);
  assert.deepEqual(destroyed, ['en', 'zh']);
});


test("Studio replaces the original marketing footer, not adds a second footer", () => {
  for (const page of ["index.html", "landing.html"]) {
    const html = read(page);
    assert.doesNotMatch(html, /<footer\b|\.lp-footer\b|\.lp-f-(?:brand|credit|sub)\b|\.f-(?:brand|credit|sub)\b/i, page);
    assert.equal(html.split('id="studio-footer-host"').length, 2, page);
    assert.match(html, /Built on the multilevel framework of discourse comprehension/, page);
  }
  assert.match(read("app.html"), /src="\/js\/token-footer.js"/); // existing cost display is unique functionality
});

 test("U01 rejects stale releases in all normal templates and entrypoints", () => {
  for (const name of ["index.html","landing.html","app.html","js/studio-mount.js","js/personal-ai.js"]) {
    const source = read(name);
    assert.doesNotMatch(source, /2\.0\.0-preview\.[12]\b/, name);
    if (name.endsWith(".html")) assert.equal(source.split("data-sko-studio-css").length, 2, name);
  }
});
