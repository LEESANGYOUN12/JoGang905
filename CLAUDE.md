# JoGang905 · 시즌방 짐 체크

스노보드 시즌방에 매주 챙길 물품을 관리하는 웹앱. 내 물품(개인)과 공용 물품(메이트와 실시간 공유)을 주차별로 체크한다.

- 배포: https://leesangyoun12.github.io/JoGang905/ (GitHub Pages, `main` / root)
- 저장소: https://github.com/LEESANGYOUN12/JoGang905
- Firebase 프로젝트: `jogang905` (Spark 무료 요금제, Firestore 위치 asia-northeast3)
- 실사용 방: "조강 905호", 메이트 4명

## 사용자와 일하는 방식

- 대화는 한국어로 한다. 사용자는 퍼블리셔(HTML/CSS/JS·jQuery 익숙)이고, Firebase·콘솔 설정은 익숙하지 않다. 콘솔 작업은 한 단계씩, 누를 버튼 이름과 직접 주소를 같이 안내한다.
- 사용자가 "커밋 푸쉬"라고 하면 커밋하고 `main`에 바로 푸시한다. 그 말이 없으면 수정만 하고 로컬에서 확인해 달라고 한다.
- 디자인은 작은 CSS 수정을 여러 번 요청하는 편이다. 요청한 값만 정확히 바꾸고, 수정 하나에 커밋 하나씩 남긴다(커밋 메시지는 한국어로, 바꾼 값을 적는다).
- 확인용 로컬 서버: `npx -y serve -l 5500 .` → http://localhost:5500

## 구조

빌드 도구 없음. 파일을 그대로 배포한다.

```
index.html, css/style.css     모바일 우선. 900px 이상에서는 내 물품/공용 물품 2단
js/app.js                     전부 여기: 해시 라우팅, 화면 렌더, Firestore 연동
js/firebase-config.js         웹 앱 설정 값(공개돼도 됨, 보호는 rules가 담당)
js/vendor/sortable.esm.js     SortableJS 1.15.6 (드래그). 오프라인 동작 때문에 CDN 대신 직접 포함
firestore.rules               보안 규칙. 바꾸면 Firebase 콘솔 → Firestore → 규칙에 직접 붙여 넣고 게시해야 반영됨
sw.js                         서비스 워커. 내 파일은 네트워크 우선(cache: 'no-cache'), Firebase SDK는 캐시 우선
```

라우트: `#/` 방 목록 → `#/room/{rid}` 주차 목록 → `#/room/{rid}/week/{wid}` 체크리스트.
Firebase SDK는 gstatic CDN의 10.12.2 ES 모듈을 쓴다(npm 설치 안 함).

## 데이터 (Firestore)

```
users/{uid}                          rooms: { roomId: 방이름 }   ← 홈 화면 방 목록의 출처
invites/{code}                       roomId
rooms/{rid}                          name, inviteCode, ownerUid, createdAt
rooms/{rid}/members/{uid}            name, photo, code
rooms/{rid}/weeks/{wid}              label, startDate('YYYY-MM-DD', 없을 수 있음), createdBy, createdByName, createdAt
rooms/{rid}/weeks/{wid}/items/{iid}  name, category, scope('personal'|'shared'), ownerUid, ownerName,
                                     order(숫자, 없을 수 있음), checked, checkedByName, assigneeUid, assigneeName, createdAt
```

README.md의 데이터 구조에는 `startDate`, `order`가 빠져 있다. 여기가 최신이다.

## 핵심 규칙 (고칠 때 지켜야 할 것)

- **주차 이름 형식**: `12월1주 (1130~1206)`. 주는 월~일이고, 몇째 주인지는 그 주 **목요일**이 속한 달로 정한다(`suggestWeekLabel`).
- **주차 정렬과 "이번 주" 판단**: `weekKey`는 (1) 이름 속 `(MMDD~` 날짜 → (2) `startDate` → (3) 만든 날짜가 속한 주, 순서로 본다. 연도는 만든 날짜에서 가장 가까운 해로 정한다(`keyFromLabel`). 이름을 바꾸면 정렬도 따라간다. 규칙상 주차 수정은 `label`만 허용되므로 `startDate`는 나중에 바꿀 수 없다.
- 주차 목록은 **최신 주가 맨 위**이고, 열면 이번 주 카드로 자동 스크롤한다. "지난주"를 찾을 때(`findPrevWeek`)는 날짜순으로 바로 앞 주를 쓴다.
- **물품 정렬**: 카테고리별로 묶고, 체크 안 한 물품이 위, 그 안에서는 `order` 오름차순이다. `order`가 없는 예전 물품은 `createdAt`을 순서로 쓴다(`orderOf`).
- **드래그**: ☰ 손잡이로만 움직인다. 같은 구역 안에서는 다른 카테고리로 옮길 수 있고, 그러면 `category`도 바뀐다. 개인↔공용 사이로는 옮길 수 없다. 저장은 앞뒤 항목 `order`의 중간값 하나만 쓴다. 드래그 중에 들어온 스냅샷은 미뤘다가 놓은 뒤에 그린다.
- **불러오기**: "지난주에 못 챙긴 물품 불러오기"는 바로 앞 주의 미체크 항목만 가져오고, 같은 `카테고리|이름`이 이미 있으면 건너뛴다.
- **다이얼로그**(`openDialog`): 취소 버튼은 반드시 `type="button" data-close`로 둔다. submit으로 두면 엔터가 취소로 처리된다(실제로 있었던 버그).
- 새 주차의 기본 시작 방법은 **빈 목록**이다. "목록 전체 비우기" 버튼은 항상 보이고, 비어 있으면 비활성화된다.
- 쓰기는 오프라인에서도 바로 화면에 반영되도록 대부분 `commit()`을 기다리지 않는다. 방 만들기와 참여만 서버 응답을 기다린다.
- `sw.js`의 `SHELL`에 들어 있는 파일을 추가하거나 바꾸면 `CACHE` 버전(현재 `jg905-v3`)을 올린다.

## 작업 환경 주의

- Windows. `python`은 Microsoft Store 스텁이라 **실행되지 않는다**(출력도 없이 넘어감). 스크립트는 node를 쓰고, 파일 수정은 Edit 도구를 쓴다.
- `app.js` 문법 검사: ES 모듈이라 확장자를 `.mjs`로 복사해서 검사한다. `cp js/app.js "$TMP/app_check.mjs" && node --check "$TMP/app_check.mjs"`
- Firebase 콘솔은 사용자의 두 번째 구글 계정에 있다: `https://console.firebase.google.com/u/1/project/jogang905/...`

## 남은 문제

- **폰 크롬에서만 "12월1주 (1130~1206) 기본 목록"(weekId `tFPtNO73YxM08K0nIwR7`)이 주차 목록에 안 보인다.** 인터넷 사용 기록과 캐시를 지운 뒤부터 그렇다. 서버와 PC, 삼성 인터넷에서는 보이고 물품도 남아 있다. 이 주차는 `startDate`가 없고, 이름 뒤에 "기본 목록"이 붙어 있다. 원인은 아직 모른다. 다음 확인 순서: 폰 크롬에서 주차 주소를 직접 열어 보기 → 폰 화면 캡처 받기.
- `rooms` 컬렉션에 어느 사용자의 `users.rooms`에도 연결되지 않은 방 문서가 2개 있다(`CnztNWEU1RZiVU3XAnCj`, `YHCeoeSwTQmJo8yY0P5k`). 앱에는 보이지 않는다. 정리할지는 사용자에게 물어본다.
