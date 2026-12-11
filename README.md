# 사랑방

PowerPoint 발표 중 같은 QR로 자유 답변, 투표, 정답형 퀴즈를 진행합니다. 참가자는 휴대폰으로 응답하고, 발표자는 원하는 시점에 답변과 순위를 슬라이드에 띄울 수 있습니다.

<img src="docs/examples/poll.webp" alt="워크숍 가상 참가자 네 명의 투표를 집계한 1표·2표·1표 예시" width="820">

*가상 참가자 네 명이 제출한 투표를 사랑방 서버로 집계한 결과 예시입니다. 발표자가 결과를 공개하면 참가자에게 선택지별 집계가 표시됩니다.*

[사랑방 열기](https://sarangbang-live-psi.vercel.app) · [발표자 화면](https://sarangbang-live-psi.vercel.app/host)

## 발표 준비

1. 관리자 화면의 `/host`에서 숫자 6자리 관리자 코드로 로그인합니다.
2. 발표를 만들고 참가자 기억 시간, 질문, 선택지를 저장합니다. 객관식에서 정답을 지정하면 첫 제출이 확정됩니다. 시간제 퀴즈는 30초 뒤 마감되며, 정답 선착순이나 무작위 추첨을 설정할 수 있습니다.
3. 답변을 PPT 슬라이드 안에서 보여주려면 아래의 PowerPoint 준비 방법을 따릅니다. 브라우저로 영사할 때는 `영사 화면 열기`를 사용합니다. `참여 QR`에서 QR 이미지만 저장할 수도 있습니다.
4. 발표 중 질문 줄을 누르면 참가자 화면에 바로 열립니다. 청중부터 모을 때는 `새 회차 시작`을 누르고 질문을 나중에 엽니다. 관리자 화면 상단의 `접속 중`은 현재 연결 수이며, `참가자`에서 입장 명단과 참가 번호를 확인합니다.
5. 응답을 마감하고 결과를 공개합니다. 관리자 화면에서는 가장 빠른 응답과 정답 선착순을 볼 수 있습니다. 회차가 끝나면 결과와 순위를 `지난 회차`에서 다시 봅니다.

참가자는 QR을 찍고 원하는 이름을 한 번 입력합니다. 기억 시간은 첫 입장부터 1분~7일로 정할 수 있습니다. 같은 브라우저로 그 기간 안에 돌아오면 이름과 제출 상태가 복구됩니다. 브라우저를 바꾸거나 저장 데이터를 지우면 새 참가로 입장합니다. 순위는 서버 접수 순서이며, 같은 닉네임은 참가 번호로 구분합니다.

회차당 최대 100개 브라우저가 동시에 입장할 수 있습니다. 회차를 시작하기 전에 입장한 사람도 인원에 포함합니다. 같은 참가자로 재접속하면 기존 자리를 사용하고, 기억 시간이 만료되거나 회차가 끝나면 자리가 비워집니다.

좁은 화면에서는 참여와 관리자 조작을 한 열로 배치합니다. 넓은 화면에서는 응답 입력과 실시간 목록을 함께 볼 수 있습니다. 영사 화면은 브라우저 공간에 맞춰 조정되며, 전체 화면 버튼을 사용할 수 없는 브라우저에서는 영사 모드를 제공합니다.

## PowerPoint 슬라이드에 넣기

운영 사이트에서 발표를 열고 `PowerPoint 슬라이드`의 `추가 기능 파일(.xml) 저장`을 누릅니다. 파일에는 해당 발표가 연결되어 있으므로, 다른 발표에는 해당 발표에서 받은 파일을 사용합니다. 웹 화면의 `슬라이드 미리보기`로 표시 내용과 QR을 확인할 수 있습니다.

PowerPoint에서 빈 16:9 슬라이드를 만들고 XML을 콘텐츠 추가 기능으로 등록해 삽입한 뒤 슬라이드 크기에 맞춰 배치합니다. 슬라이드에는 참여 QR, 현재 질문, 최근 자유 답변과 공개한 투표 통계가 표시됩니다. 발표할 컴퓨터의 PowerPoint에서 추가 기능을 등록하고, 인터넷이 연결된 상태로 슬라이드 쇼를 열어 미리 확인하세요. [Windows PowerPoint 등록](https://learn.microsoft.com/office/dev/add-ins/testing/create-a-network-shared-folder-catalog-for-task-pane-and-content-add-ins) · [Mac PowerPoint 등록](https://learn.microsoft.com/office/dev/add-ins/testing/sideload-an-office-add-in-on-mac) · [PowerPoint 웹 등록](https://learn.microsoft.com/office/dev/add-ins/testing/sideload-office-add-ins-for-testing#manually-sideload-an-add-in-to-office-on-the-web)

저장소에서 바로 XML을 만들려면 `TEST2345`를 참여 코드로, `https://sarangbang.example`을 실제 HTTPS 운영 주소로 바꿔 실행합니다. 출력은 `dist/office-addin/`에 저장됩니다. 마지막 인수를 `en`으로 지정하면 영문 화면용 XML을 만들 수 있습니다.

~~~powershell
node scripts/make-office-manifest.mjs TEST2345 https://sarangbang.example ko
~~~

추가 기능의 화면은 `site/powerpoint.html`에서 시작하며, `site/powerpoint.mjs`의 XML 생성기를 관리자 화면과 위 명령에서 함께 사용합니다.

## 이 컴퓨터에서 실행

Node.js 24 환경에서 아래 명령을 실행합니다.

~~~powershell
node backend/local.mjs
~~~

- 관리자 화면은 `http://localhost:4173/host`입니다.
- 첫 실행에 `.data/local-admin-code.txt`에 관리자 코드가 생성됩니다. 관리용 파일이 있는 경우 콘솔에 실제 파일 경로가 표시됩니다.
- 로컬 발표 데이터는 `.data/rooms.sqlite`에 저장됩니다.
- 로컬 링크를 휴대폰에 공유해 팀으로 참여하려면 인터넷에서 접속 가능한 배포 주소가 필요합니다.

## Cloudflare와 Vercel

Cloudflare Workers가 요청을 받고, 발표별 SQLite 기반 Durable Object가 응답 저장과 WebSocket 전달을 담당합니다. 초기 Worker에는 `backend/worker.metadata.json`의 마이그레이션을 적용하고, 이후 소스 업데이트에서는 초기 마이그레이션을 생략합니다. `HOST_PASSWORD`는 관리자 코드, `HOST_SIGNING_KEY`는 서버 전용 세션 서명 키입니다. 두 값은 Worker의 비밀 바인딩으로 관리합니다.

Vercel에는 `dist/sarangbang-live`의 정적 파일을 올립니다. 아래 명령의 인수에는 실제 Worker의 HTTPS 주소를 넣습니다. Worker의 `ALLOWED_ORIGINS`에는 Vercel의 운영 주소를 등록합니다. PPT의 QR에는 해당 운영 주소가 들어갑니다.

~~~powershell
node scripts/package-vercel.mjs https://WORKER_HOST
~~~

## 확인 명령

~~~powershell
node --test test/room.test.mjs test/fastest-names.test.mjs test/timed-quiz.test.mjs
python -X utf8 test/qr-check.py
~~~

QR 확인에는 Python의 qrcode와 OpenCV가 필요합니다. 웹폰트는 Wanted Sans의 일부 글리프를 포함하며 라이선스는 `site/assets/OFL.txt`에 있습니다.

## 개발자와 라이선스

개발자 **SMSM** · Copyright © 2026 SMSM. SMSM이 작성한 코드와 문서는 [MIT 라이선스](LICENSE)로 배포합니다. 소프트웨어의 사본이나 중요한 부분을 배포할 때는 저작권 고지와 라이선스 전문을 포함해 주세요. Wanted Sans는 [SIL Open Font License 1.1](site/assets/OFL.txt)을 따릅니다.
