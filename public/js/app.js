const App = (() => {
  const SCREENS = ['upload', 'project', 'process', 'results', 'review', 'admin'];
  const enabled = new Set(['upload']);
  const actionScreens = { 'btn-process': 'process', 'btn-results': 'results', 'btn-review': 'review' };
  let currentScreen = 'upload';
  function changed() { document.dispatchEvent(new Event('ncm:navigationchange')); }
  function showScreen(name) {
    if (!SCREENS.includes(name)) return;
    if (name === 'admin' && !(typeof Auth !== 'undefined' && Auth.getUser()?.isAdmin === true)) return;
    currentScreen = name;
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById('s-' + name)?.classList.add('active');
    changed();
  }
  function enableNav(id) { const name = actionScreens[id]; if (name) { enabled.add(name); changed(); } }
  function disableNav(id) { const name = actionScreens[id]; if (name) { enabled.delete(name); changed(); } }
  function resetNavigation() { Object.keys(actionScreens).forEach(disableNav); }
  function init() { resetNavigation(); changed(); }
  return { init, showScreen, enableNav, disableNav, resetNavigation,
    getScreen: () => currentScreen, isEnabled: name => enabled.has(name) };
})();
document.addEventListener('DOMContentLoaded', () => { Auth.init(); });
