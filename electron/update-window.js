import { buildUpdateWindowView } from './updater-helpers.js';

const $ = (id) => document.getElementById(id);
const tr = document.documentElement.lang === 'tr';
let currentState = null;

function setState(state, data = {}) {
  currentState = state;
  const view = buildUpdateWindowView(state, data, tr);
  $('title').textContent = view.titleText;
  $('description').textContent = view.descriptionText;
  $('current-version').textContent = view.currentVersionText;
  $('target-version').textContent = view.targetVersionText;

  $('error').hidden = !view.showError;
  $('progress-section').hidden = !view.showProgress;
  $('changelog').hidden = !view.showChangelog;
  $('actions').hidden = false;

  if (view.showProgress) {
    $('progress-fill').style.width = `${view.percent}%`;
    $('progress-percent').textContent = `${view.percent}%`;
    $('progress-size').textContent = view.sizeText;
    $('progress-speed').textContent = view.speedText;
  }

  const list = $('changelog-list');
  list.textContent = '';
  for (const item of view.changelogItems) {
    const li = document.createElement('li');
    li.textContent = `${item}.`;
    list.appendChild(li);
  }

  const primaryBtn = $('action-primary');
  if (view.primaryAction) {
    primaryBtn.textContent = view.primaryAction.label;
    primaryBtn.hidden = false;
    primaryBtn.onclick = () => {
      if (view.primaryAction.command === 'close') {
        window.close();
        return;
      }
      window.electronAPI.invoke(view.primaryAction.command, view.primaryAction.args);
    };
  } else {
    primaryBtn.hidden = true;
    primaryBtn.onclick = null;
  }

  const secondaryBtn = $('action-secondary');
  if (view.secondaryAction) {
    secondaryBtn.textContent = view.secondaryAction.label;
    secondaryBtn.hidden = false;
    secondaryBtn.onclick = () => {
      window.electronAPI.invoke(view.secondaryAction.command, view.secondaryAction.args);
      if (view.secondaryAction.command === 'set_auto_install_on_quit') {
        window.close();
      }
    };
  } else {
    secondaryBtn.hidden = true;
    secondaryBtn.onclick = null;
  }

  if (view.showError) {
    $('error-message').textContent = view.errorMessage;
    $('retry').textContent = tr ? 'Yeniden dene' : 'Retry';
    $('retry').onclick = () => window.electronAPI.invoke('check_updates');
  }
}

$('close-btn')?.addEventListener('click', () => window.close());

window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (currentState === 'downloaded') {
    window.electronAPI?.invoke('set_auto_install_on_quit', { enable: true });
  }
  window.close();
});

window.electronAPI?.onUpdateState((_event, state, data) => setState(state, data));
