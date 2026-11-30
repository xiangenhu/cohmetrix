const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const release = 'https://oauth.skoonline.org/sdk/v2.0.0-preview.2';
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
  assert.ok(source.includes("shared.STUDIO_RELEASE !== '2.0.0-preview.2'"));
  assert.ok(source.indexOf("shared.STUDIO_RELEASE !==") < source.indexOf("launcher = mountAccountLauncher"));
});
