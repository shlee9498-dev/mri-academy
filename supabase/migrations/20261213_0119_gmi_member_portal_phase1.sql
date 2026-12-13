-- ============================================================================
-- §119. GmI 클랜 통합 포털(gmi.mriacademy.gg) Phase 1 — 회원 신상 암호화 등록 & 감사 로그
--       Item #284 (Owner Muri Approved · Option 1 · 2026-12-13)
--
--   주의: 본 마이그레이션은 Draft PR 용 DDL 파일이며 프로덕션 DB 에 자동 실행하지 않는다.
--   원장님 최종 승인 후 Supabase SQL Editor 에서 수동 적용한다.
--
--   보안 설계:
--     · real_name_enc / phone_enc: 애플리케이션 계층 AES-256-GCM 암호문 저장(v1:<iv>:<tag>:<ct>)
--     · phone_hash: 서버 솔트 기반 HMAC-SHA256 해시(중복/블랙리스트 교차 탐지 전용 · 평문 미저장)
--     · gmi_registry_audit_logs: 관리자 열람(reveal_pii)·상태변경(status_change)·자동 차단 감사 기록
--       (meta_json 에 평문 실명·전화번호 절대 저장 금지)
--     · RLS 활성화 + PUBLIC/anon/authenticated 권한 회수(service_role 서버 백엔드 전용)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.gmi_member_registry (
  discord_id        TEXT PRIMARY KEY,
  discord_username  TEXT NOT NULL,
  member_type       TEXT NOT NULL
                      CHECK (member_type IN ('existing_clan', 'batch_45_pass')),
  real_name_enc     TEXT NOT NULL,
  phone_enc         TEXT NOT NULL,
  phone_hash        TEXT NOT NULL,
  birth_year        SMALLINT NOT NULL
                      CHECK (birth_year BETWEEN 1940 AND 2015),
  pubg_nick         TEXT NOT NULL,
  pubg_platform     TEXT NOT NULL
                      CHECK (pubg_platform IN ('steam', 'kakao')),
  privacy_agreed_at TIMESTAMPTZ NOT NULL,
  onboarding_status TEXT NOT NULL DEFAULT 'submitted'
                      CHECK (onboarding_status IN ('submitted', 'verified', 'blocked')),
  duplicate_flag    BOOLEAN NOT NULL DEFAULT FALSE,
  blacklist_flag    BOOLEAN NOT NULL DEFAULT FALSE,
  flag_reason       TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.gmi_registry_audit_logs (
  id                BIGSERIAL PRIMARY KEY,
  actor_discord_id  TEXT NOT NULL,
  target_discord_id TEXT NOT NULL,
  action            TEXT NOT NULL
                      CHECK (action IN ('reveal_pii', 'status_change', 'blacklist_auto_block', 'duplicate_flag')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  meta_json         JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- 중복/블랙리스트 탐지 및 관리자 대시보드 필터 인덱스
CREATE INDEX IF NOT EXISTS idx_gmi_member_registry_phone_hash
  ON public.gmi_member_registry (phone_hash);

CREATE INDEX IF NOT EXISTS idx_gmi_member_registry_member_type
  ON public.gmi_member_registry (member_type);

CREATE INDEX IF NOT EXISTS idx_gmi_member_registry_onboarding_status
  ON public.gmi_member_registry (onboarding_status);

CREATE INDEX IF NOT EXISTS idx_gmi_registry_audit_logs_target_created
  ON public.gmi_registry_audit_logs (target_discord_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gmi_registry_audit_logs_actor_created
  ON public.gmi_registry_audit_logs (actor_discord_id, created_at DESC);

-- RLS 활성화 및 클라이언트 직접 접근 원천 차단 (service_role 백엔드 전용)
ALTER TABLE public.gmi_member_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gmi_registry_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.gmi_member_registry FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.gmi_registry_audit_logs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.gmi_registry_audit_logs_id_seq FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
-- ============================================================================
