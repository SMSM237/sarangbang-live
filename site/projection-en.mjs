// Presentation chrome only. A participant's words and nickname are never translated.
const prompts = new Map([
  ['오늘 나는 AI로 무엇을 했나요?', 'What did you use AI for today?'],
  ['나는 앞으로 AI로 무엇을 하고 싶나요?', 'What would you like to do with AI next?'],
  ['두 약물이 혈관을 똑같이 짧게 만들었다면, 다음으로 무엇을 보고 싶나요?', 'Both drugs shorten sprouts. What would you measure next?'],
  ['“이 사진을 분석해 줘”에 한 문장만 더한다면, 무엇을 부탁할까요?', '“Analyze this image.” What would you add?'],
  ['두 종양의 면적이 똑같이 줄었다면, 무엇을 더 봐야 같은 반응이라고 말할 수 있을까요?', 'If two tumors shrink equally, what else would you measure?'],
  ['혈관 싹의 두께', 'Sprout width'], ['끊긴 가지의 수', 'Broken branches'],
  ['세포골격 단백질의 변화', 'Cytoskeletal protein abundance']
]);
const words = new Map([
  ['빠른 응답','First to respond'],['답변 전문','Full response'],['닫기','Close'],
  ['최신','Latest'],['실시간 답변','Live responses'],['빠른 응답 순위','Fastest respondents'],
  ['자유 답변','Free responses'],['답변 묶음','Response pages'],['이전 답변 묶음','Previous responses'],
  ['다음 답변 묶음','Next responses'],['선택지별 투표 결과','Poll results by option'],
  ['투표 결과 공개 대기','Waiting for poll results'],['답변 대기 중','Waiting for responses'],
  ['질문 대기','Waiting for a question'],['응답 받는 중','Accepting responses'],['응답 마감','Closed'],['결과 공개','Results'],
  ['실시간 연결','Live'],['연결 중','Connecting'],['재연결 중','Reconnecting'],['연결 확인 중','Checking connection'],
  ['발표에 연결하고 있습니다.','Connecting to the room.'],['발표에 연결할 수 없습니다','Unable to connect'],
  ['발표를 찾을 수 없습니다','Room not found'],['다시 시도','Try again'],['휴대폰으로 참여','Join on your phone'],
  ['사랑방','Sarangbang'],['참여해 주셔서 감사합니다','Thank you for participating'],
  ['이번 회차가 끝났습니다.','This round has ended.'],['QR로 접속해 함께 답해 주세요.','Scan the QR code to join.']
]);
function translate(text) {
  if (prompts.has(text)) return prompts.get(text);
  if (words.has(text)) return words.get(text);
  if (/^[1-3]위$/.test(text)) return ['1st','2nd','3rd'][Number(text[0])-1];
  if (/^\d+표$/.test(text)) { const n=Number(text.slice(0,-1)); return n+' '+(n===1?'vote':'votes'); }
  return text.replace(/(\d+)개$/,'$1 responses');
}
let enabled=false;
export function englishProjection() {
  if (enabled) return; enabled=true;
  document.documentElement.lang='en';
  window.dispatchEvent(new Event('sarangbang:language'));
  document.title='Sarangbang | Live responses';
  const sheet=document.createElement('style');
  sheet.textContent='body,.answers-only,.answers-only *,.read-answer,.read-answer *{font-family:"Malgun Gothic",Arial,sans-serif!important}.rank-strip>span,.rank-strip small,.quiet-pages output,.quiet-pages button,.reply-pill,.chart-value,.read-answer button{font-size:max(16px,1em)!important}.answers-only .rank-strip{font-size:clamp(16px,1.23vw,24px)}';
  document.head.append(sheet);
  const labels='.rank-strip>span,.rank-strip small,.quiet-pages output,.latest-answers,.chart-value>span,.chart-label>span:nth-child(2),.read-answer button,.wall-sr,.stage-wait h1,.stage-wait p,.status-text,#question-title,.brand,.stage-join>p,#connection,#app>.center-page>p';
  function render() {
    for (const el of document.querySelectorAll(labels)) {
      if (el.childElementCount) continue;
      const before=el.textContent,after=translate(before);
      if (after!==before) el.textContent=after;
    }
    for (const el of document.querySelectorAll('.answers-only[aria-label],.rank-strip[aria-label],.quiet-board[aria-label],.quiet-pages[aria-label],.quiet-pages [aria-label],.chart[aria-label],.read-answer[aria-label]')) {
      const before=el.getAttribute('aria-label'),after=translate(before);
      if (after!==before) el.setAttribute('aria-label',after);
    }
  }
  render();
  // The wall can animate positions continuously; observe content, not style or geometry.
  new MutationObserver(render).observe(document.body,{subtree:true,childList:true,characterData:true});
}
