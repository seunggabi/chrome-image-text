// 서비스 워커 대신 클립보드에 글자를 씁니다(상자 방식 글자층의 복사). 서비스 워커의 메시지만 받습니다.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'offscreen-copy' || typeof msg.text !== 'string' || sender.id !== chrome.runtime.id || sender.tab) return false;
  const t = document.getElementById('t');
  t.value = msg.text;
  t.select();
  const ok = document.execCommand('copy');
  t.value = '';
  sendResponse({ ok });
  return false;
});
