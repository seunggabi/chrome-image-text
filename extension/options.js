// 설정 화면: native host 상태와 설치 안내, 꺼 둔 사이트 목록을 보여 줍니다.

for (const a of document.querySelectorAll('a.repo')) {
  a.href = REPO_URL;
  a.textContent = REPO_URL;
}
document.getElementById('ext-id').textContent = chrome.runtime.id;

async function checkStatus() {
  const box = document.getElementById('status');
  box.className = '';
  box.textContent = '확인 중…';
  const status = await chrome.runtime.sendMessage({ type: 'status' });
  const install = document.getElementById('install');
  if (status && status.ok) {
    box.className = 'ok';
    box.textContent = `설치됨 (버전 ${status.version}, ${status.platform})`;
    install.hidden = true;
    return;
  }
  box.className = 'bad';
  box.textContent = status && status.code === 'host-missing'
    ? '설치되어 있지 않습니다.'
    : `연결할 수 없습니다: ${status ? status.error : '알 수 없는 오류'}`;
  install.hidden = false;
  const os = status && status.os;
  document.getElementById('install-mac').hidden = os !== 'mac';
  document.getElementById('install-win').hidden = os !== 'win';
  document.getElementById('install-other').hidden = os === 'mac' || os === 'win';
  document.getElementById('forbidden').hidden = !(status && status.code === 'host-forbidden');
}

async function renderSites() {
  const { disabledSites } = await chrome.storage.local.get('disabledSites');
  const list = Array.isArray(disabledSites) ? disabledSites : [];
  const ul = document.getElementById('sites');
  ul.textContent = '';
  if (!list.length) {
    const li = document.createElement('li');
    li.textContent = '없음';
    ul.appendChild(li);
    return;
  }
  for (const site of list) {
    const li = document.createElement('li');
    li.textContent = `${site} `;
    const button = document.createElement('button');
    button.textContent = '다시 켜기';
    button.addEventListener('click', async () => {
      await chrome.storage.local.set({ disabledSites: list.filter((s) => s !== site) });
    });
    li.appendChild(button);
    ul.appendChild(li);
  }
}

document.getElementById('recheck').addEventListener('click', checkStatus);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.disabledSites) renderSites();
});
checkStatus();
renderSites();
