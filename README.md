# Minsub Journey

비밀번호로 열람하는 한·영 경력 포트폴리오입니다. Next.js App Router, React, TypeScript, Tailwind CSS를 사용합니다.

## 로컬 실행

Node.js 22 이상에서 실행합니다.

```powershell
npm ci
Copy-Item .env.example .env.local
npm run dev
```

실행 전에 `.env.local`에 서로 다른 관리자·열람자 비밀번호를 각각 12~256자로 입력합니다. 기존 설정 파일을 사용 중이라면 복사 대신 기존 파일을 편집하세요. 값에 달러 기호가 있으면 Next.js 환경변수 확장을 피하도록 앞에 역슬래시를 붙입니다.

- 열람 · http://127.0.0.1:3001/
- 관리자 · http://127.0.0.1:3001/admin
- 상태 확인 · http://127.0.0.1:3001/health

현재 Windows 사본은 `data/key.dpapi`의 키를 만든 Windows 계정으로 실행하면 이력을 읽습니다. 다른 환경에서 새 이력을 시작할 경우 32바이트 무작위 키를 64자리 16진수로 생성해 실행 환경의 `JOURNEY_ENCRYPTION_KEY`에 설정합니다. 빈 볼륨은 빈 타임라인으로 시작하며 초기 이력은 암호화된 `data/entries.enc`에 들어 있습니다.

## 이력 암호화와 백업

이력 전체와 첨부 사진을 AES-256-GCM으로 암호화하여 `data/entries.enc`에 저장합니다. 관리자와 열람자 비밀번호는 각각 salt를 넣어 scrypt로 해시한 값을 `data/access.json`에 저장합니다. 기존 `data/entries.json`이 있으면 앱이 암호화하고 복호화 검증을 통과한 뒤 평문 파일을 제거합니다.

암호화 키는 암호화된 데이터와 별도로 백업하세요. Windows 계정에 묶인 `key.dpapi`는 다른 컴퓨터나 Railway의 키로 사용할 수 없습니다. 이력을 옮길 때 Windows 계정에서 `npm run key:copy`를 실행하면 값을 터미널에 표시하지 않고 클립보드로 복사합니다. 비공개 환경 변수나 비밀번호 관리자에 붙여넣고 클립보드를 비우세요. 기존 암호화 데이터를 사용할 때 키를 새 값으로 바꾸면 이력을 열 수 없습니다.

## Railway

1. 서비스에 소스 루트와 `/data` Volume을 연결합니다. 단일 인스턴스로 실행합니다.
2. 서비스 Variables에 `JOURNEY_ENCRYPTION_KEY`, `JOURNEY_ROOT_PASSWORD`, `JOURNEY_VIEWER_PASSWORD`를 설정합니다.
3. 기존 이력을 유지하려면 **같은 암호화 키**를 설정하고 `data/entries.enc`만 Volume 루트에 복사합니다. Railway에는 `key.dpapi`가 필요하지 않습니다.
4. Dockerfile 빌드 후 HTTPS 도메인을 생성합니다. `railway.toml`의 상태 확인 경로는 `/health`입니다.

키와 데이터는 소스 저장소에 커밋하지 않습니다. 배포 빌드는 `npm run build`, 프로덕션 실행은 `npm start`를 사용합니다.

관리자는 `/admin`의 **열람 비밀번호 설정**에서 열람용 비밀번호를 변경할 수 있습니다. 변경 시 기존 열람 세션이 만료됩니다. 관리자 또는 열람 비밀번호를 세 번 연속 틀리면 해당 로그인 유형과 접속 IP에 24시간 잠금이 적용됩니다. 잠금 기록은 데이터 디렉터리에 저장됩니다.

비밀번호 환경 변수는 최초 설정 시 사용됩니다. 운영 볼륨에 기존 비밀번호 설정이 있으면 앱은 저장된 설정을 사용합니다.
