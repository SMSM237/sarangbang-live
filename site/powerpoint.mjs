const roomCode = /^[A-HJ-NP-Z2-9]{8}$/;

export async function powerPointManifest(code, origin, { language = 'ko' } = {}) {
  const site = new URL(origin);
  if (!roomCode.test(code) || site.protocol !== 'https:' || site.origin !== origin) {
    throw new Error('HTTPS 운영 주소에서 PowerPoint 추가 기능을 내려받아 주세요.');
  }
  if (language !== 'ko' && language !== 'en') throw new Error('언어는 ko 또는 en을 지정해 주세요.');
  const english = language === 'en';
  const key = new TextEncoder().encode('sarangbang-powerpoint:' + origin + ':' + code + (english ? ':en' : ''));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', key));
  hash[6] = (hash[6] & 0x0f) | 0x80;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = Array.from(hash.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
  const display = english ? 'Sarangbang' : '사랑방';
  const description = english ? 'Show live audience responses and poll results in a PowerPoint slide.'
    : '발표 슬라이드에서 자유 답변과 투표 결과를 실시간으로 표시합니다.';
  return `<?xml version="1.0" encoding="utf-8"?>
<OfficeApp xmlns="http://schemas.microsoft.com/office/appforoffice/1.1"
           xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="ContentApp">
  <Id>${id}</Id>
  <Version>1.0.0.0</Version>
  <ProviderName>SMSM</ProviderName>
  <DefaultLocale>${english ? 'en-US' : 'ko-KR'}</DefaultLocale>
  <DisplayName DefaultValue="${display} ${code}" />
  <Description DefaultValue="${description}" />
  <Hosts><Host Name="Presentation" /></Hosts>
  <DefaultSettings>
    <SourceLocation DefaultValue="${site.origin}/ppt/${code}${english ? '?lang=en' : ''}" />
    <RequestedWidth>960</RequestedWidth>
    <RequestedHeight>540</RequestedHeight>
  </DefaultSettings>
  <Permissions>Restricted</Permissions>
  <AllowSnapshot>false</AllowSnapshot>
</OfficeApp>
`;
}
