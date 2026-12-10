import { codePattern, statusView } from './client.mjs';
import { showAudience, showEntry } from './audience.mjs';

const [page, rawCode, extra] = location.pathname.split('/').filter(Boolean);
const code = rawCode?.toUpperCase();
if (!page) showEntry();
else if (!extra && page === 'host' && (!code || codePattern.test(code))) {
  const { showPresenter } = await import('./presenter.mjs');
  showPresenter(code);
} else if (!extra && ['join', 'screen', 'ppt'].includes(page) && codePattern.test(code)) {
  const useEnglish=()=>import('./projection-en.mjs').then(m=>m.englishProjection());
  if(page==='ppt' && new URLSearchParams(location.search).get('lang')==='en') void useEnglish();
  if (page === 'ppt' && !new URLSearchParams(location.search).has('preview')) {
    const office = document.createElement('script');
    office.src = 'https://appsforoffice.microsoft.com/lib/1/hosted/office.js';
    office.referrerPolicy = 'no-referrer';
    office.onload = () => window.Office?.onReady(() => {
      const doc=window.Office?.context?.document;
      const language=()=>{
        const value=doc?.settings?.get('Sarangbang.Language'); if(value==='en'||value==='"en"') void useEnglish();
        const target=String(doc?.settings?.get('Sarangbang.ClockQuestion')||'').replace(/^"|"$/g,'');
        if(/^[a-f\d-]{36}$/i.test(target)){
          document.documentElement.dataset.clockQuestion=target;
          window.dispatchEvent(new Event('sarangbang:quiz-clock'));
        }
      };
      language();
      doc?.settings?.refreshAsync?.(language);
      const refresh=()=>window.dispatchEvent(new Event('sarangbang:view'));
      doc?.getActiveViewAsync?.(refresh);
      doc?.addHandlerAsync?.(window.Office.EventType.ActiveViewChanged, refresh);
      refresh();
    });
    document.head.append(office);
  }
  showAudience(code, page);
} else statusView('화면을 찾을 수 없습니다', '참여 주소와 코드를 확인해 주세요.');
