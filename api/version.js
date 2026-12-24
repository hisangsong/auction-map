// 현재 배포의 식별자(커밋 SHA)를 돌려준다. 프런트가 주기적으로 조회해
// 처음 로드 때의 값과 다르면 "새 버전 배포됨"으로 보고 갱신 토스트를 띄운다.
// Vercel 이 빌드마다 VERCEL_GIT_COMMIT_SHA 를 주입한다.
export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.status(200).json({
    sha: process.env.VERCEL_GIT_COMMIT_SHA || "dev",
    at: process.env.VERCEL_DEPLOYMENT_ID || null,
  });
}
