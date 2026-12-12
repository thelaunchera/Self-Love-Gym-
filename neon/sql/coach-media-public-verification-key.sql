-- Public verification key only; no access to neon_auth.jwks table or private key.
BEGIN;
create function slg_media_api.verification_key(p_kid uuid)
returns table(public_key jsonb) language sql stable security definer set search_path='' as $fn$
select jsonb_build_object('kty','OKP','crv','Ed25519','x',j."publicKey"::jsonb->>'x')
from neon_auth.jwks j where j.id=p_kid and j.alg='EdDSA' and j.crv='Ed25519' and j."createdAt"<=now() and (j."expiresAt" is null or j."expiresAt">now()) and j."publicKey"::jsonb->>'kty'='OKP' and j."publicKey"::jsonb->>'crv'='Ed25519' and j."publicKey"::jsonb->>'x' ~ '^[A-Za-z0-9_-]{43}$' and not (j."publicKey"::jsonb ? 'd') and coalesce(j."publicKey"::jsonb->>'alg','EdDSA') in ('EdDSA','Ed25519') and coalesce(j."publicKey"::jsonb->>'use','sig')='sig' and coalesce(j."publicKey"::jsonb->>'kid',p_kid::text)=p_kid::text;
$fn$;
revoke all on function slg_media_api.verification_key(uuid) from public;
grant execute on function slg_media_api.verification_key(uuid) to slg_media_worker;
COMMIT;
