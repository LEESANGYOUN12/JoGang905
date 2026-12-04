# JoGang905 · 시즌방 짐 체크

스노보드 시즌방에 매주 챙겨갈 물품을 관리하는 웹앱입니다.
내 물품은 나만 보고, 공용 물품은 시즌방 메이트와 실시간으로 같이 체크합니다.

- 배포 주소: https://leesangyoun12.github.io/JoGang905/
- 기술: HTML / CSS / 순수 JS(ES Modules), Firebase(Auth + Firestore), GitHub Pages
- 빌드 도구 없음: 파일을 그대로 올리면 동작합니다.

## 파일 구조

```
index.html             화면 뼈대
css/style.css          스타일 (모바일 우선, 900px 이상은 2단)
js/app.js              앱 로직 (라우팅, 화면, Firestore 연동)
js/firebase-config.js  Firebase 설정 값  ← 직접 채워야 함
firestore.rules        Firestore 보안 규칙  ← 콘솔에 붙여 넣기
sw.js                  서비스워커 (오프라인에서 앱 열기)
manifest.webmanifest   PWA 설정 (홈 화면에 추가)
icon.svg               앱 아이콘
```

## 1. Firebase 설정

1. https://console.firebase.google.com 에서 **프로젝트 추가**를 누릅니다. Google 애널리틱스는 꺼도 됩니다.
2. **빌드 → Authentication → 시작하기 → 로그인 방법**에서 **Google**을 사용 설정합니다.
3. **Authentication → 설정 → 승인된 도메인**에 `leesangyoun12.github.io`를 추가합니다. `localhost`는 기본으로 들어 있습니다.
4. **빌드 → Firestore Database → 데이터베이스 만들기**를 누릅니다.
   - 위치: `asia-northeast3 (서울)`
   - 처음에는 **프로덕션 모드**로 시작합니다.
5. **Firestore → 규칙** 탭에 `firestore.rules` 내용을 전부 붙여 넣고 **게시**합니다.
6. **프로젝트 설정(톱니바퀴) → 내 앱 → 웹(</>)**으로 앱을 등록합니다. Hosting 설정은 체크하지 않습니다.
7. 화면에 나온 `firebaseConfig` 값을 `js/firebase-config.js`에 복사합니다.

## 2. 로컬에서 실행

ES Modules를 쓰기 때문에 `file://`로 열면 동작하지 않습니다. 로컬 서버로 여세요.

```bash
npx serve .
# 또는 VS Code의 Live Server 확장 사용
```

## 3. GitHub Pages 배포

```bash
git init
git add .
git commit -m "init: 시즌방 짐 체크 MVP"
git branch -M main
git remote add origin https://github.com/LEESANGYOUN12/JoGang905.git
git push -u origin main
```

GitHub 저장소의 **Settings → Pages → Branch: `main` / `(root)`**를 선택하고 저장합니다.
1~2분 뒤 https://leesangyoun12.github.io/JoGang905/ 에서 열립니다.

> 파일을 수정해서 다시 배포할 때는 `sw.js`의 `CACHE` 버전(`jg905-v1` → `v2`)을 올리면 이전 캐시가 정리됩니다.

## 사용 흐름

1. Google로 로그인합니다.
2. **방 만들기**를 누르고, 생성된 **초대코드 6자리**를 메이트에게 공유합니다. 메이트는 **초대코드로 참여**를 누르면 됩니다.
3. **+ 새 주차**를 누릅니다. 이름(`12월 1주` 등)은 날짜로 자동 제안되고 바꿀 수 있습니다.
   - 시작 방법은 **지난 주차 복사**, **스노보드 기본 세트**, **빈 목록** 중에서 고릅니다.
4. 주차 화면 사용법:
   - **내 물품** 탭: 나만 보이는 체크리스트입니다.
   - **공용 물품** 탭: 메이트와 실시간으로 공유됩니다. **내가 챙길게**를 누르면 담당자가 표시됩니다.
   - 하단 입력창에 카테고리를 고르고 엔터를 치면 바로 추가됩니다.
   - 다른 메이트가 만든 주차라서 내 물품이 비어 있으면 **지난 주차에서 가져오기**를 누르면 됩니다.

## 데이터 구조 (Firestore)

```
users/{uid}                          rooms: { roomId: 방이름 }
invites/{code}                       roomId
rooms/{roomId}                       name, inviteCode, ownerUid
rooms/{roomId}/members/{uid}         name, photo, code
rooms/{roomId}/weeks/{weekId}        label, createdBy, createdAt
rooms/{roomId}/weeks/{weekId}/items/{itemId}
    name, category, scope(personal|shared), ownerUid,
    checked, checkedByName, assigneeUid, assigneeName, createdAt
```

## 다음 단계 아이디어

- 기본 목록(템플릿) 직접 관리
- 항목 순서 드래그 정렬, 메모/수량
- iOS 홈 화면용 PNG 아이콘
