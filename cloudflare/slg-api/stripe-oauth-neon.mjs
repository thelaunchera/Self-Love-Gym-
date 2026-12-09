// sql(query, params) must use the same environment as the verified Coach Auth Bridge.
// approveCanonicalCoach is a server-side dependency, never supplied by the browser.
export function stripeOAuthRepository(sql, approveCanonicalCoach, {mode:allowedMode='test'}={}) {
 if(!['test','live'].includes(allowedMode))throw Error('Invalid OAuth mode');
 if(typeof sql!=='function'||typeof approveCanonicalCoach!=='function') throw Error('OAuth dependencies unavailable');
 return {
  async createState(identity, mode) {
   if(identity?.mapping_status!=='verified'||identity.emailVerified!==true||!identity.legacy_user_id||mode!==allowedMode) throw Error('OAuth identity unavailable');
   const coachId=identity.legacy_user_id;
   if(!await approveCanonicalCoach(coachId)) throw Error('OAuth access denied');
   const state=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(state))),b=>b.toString(16).padStart(2,'0')).join('');
   const rows=await sql('INSERT INTO slg_private.stripe_oauth_states(state_hash,coach_id,mode) VALUES ($1,$2::uuid,$3) RETURNING state_hash',[hash,coachId,mode]);
   if(rows.length!==1) throw Error('OAuth state unavailable');
   return state;
  },
  async consumeState(hash) {
   const rows=await sql('UPDATE slg_private.stripe_oauth_states SET used_at=now() WHERE state_hash=$1 AND used_at IS NULL AND expires_at>now() AND mode=$2 RETURNING coach_id AS "coachId",mode',[hash,allowedMode]);
   return rows.length===1?rows[0]:null;
  },
  async isCoachApproved(coachId) { return (await approveCanonicalCoach(coachId))===true; },
  async claimRefresh(coachId, mode, claim) {
   if(mode!==allowedMode||!await approveCanonicalCoach(coachId)) return null;
   const rows=await sql(`UPDATE slg_private.stripe_oauth_connections SET refresh_claim=$3::uuid, refresh_claimed_at=now()
    WHERE coach_id=$1::uuid AND mode=$2 AND refresh_claim IS NULL AND expires_at<=now()+interval '5 minutes'
    RETURNING account_id AS "accountId", refresh_ciphertext AS refresh`,[coachId,mode,claim]);
   return rows.length===1?rows[0]:null;
  },
  async finishRefresh(coachId, mode, claim, record) {
   if(mode!==allowedMode||!await approveCanonicalCoach(coachId)) return false;
   const rows=await sql(`UPDATE slg_private.stripe_oauth_connections SET access_ciphertext=$5::jsonb,refresh_ciphertext=$6::jsonb,expires_at=$7::timestamptz,updated_at=now(),refresh_claim=NULL,refresh_claimed_at=NULL
    WHERE coach_id=$1::uuid AND mode=$2 AND refresh_claim=$3::uuid AND account_id=$4 RETURNING coach_id`,[coachId,mode,claim,record.accountId,JSON.stringify(record.access),JSON.stringify(record.refresh),record.expiresAt]);
   return rows.length===1;
  },
  async markReauthorizationRequired(coachId, claim) {
   const rows=await sql(`UPDATE slg_private.stripe_oauth_connections
    SET refresh_claimed_at=now()-interval '2 minutes',expires_at=now()
    WHERE coach_id=$1::uuid AND mode=$3 AND refresh_claim=$2::uuid RETURNING coach_id`,[coachId,claim,allowedMode]);
   return rows.length===1;
  },
  async saveExclusive(record) {
   if(!await approveCanonicalCoach(record.coachId)) return false;
   if(record.mode!==allowedMode)return false;
   let rows;
   try{rows=await sql(`INSERT INTO slg_private.stripe_oauth_connections(coach_id,mode,account_id,access_ciphertext,refresh_ciphertext,expires_at)
   VALUES ($1::uuid,$2,$3,$4::jsonb,$5::jsonb,$6::timestamptz)
   ON CONFLICT (coach_id,mode) DO UPDATE SET access_ciphertext=EXCLUDED.access_ciphertext,refresh_ciphertext=EXCLUDED.refresh_ciphertext,expires_at=EXCLUDED.expires_at,updated_at=now(),refresh_claim=NULL,refresh_claimed_at=NULL WHERE slg_private.stripe_oauth_connections.account_id=EXCLUDED.account_id AND slg_private.stripe_oauth_connections.mode=EXCLUDED.mode AND slg_private.stripe_oauth_connections.refresh_claim IS NOT NULL AND slg_private.stripe_oauth_connections.refresh_claimed_at < now()-interval '1 minute' RETURNING coach_id`,[record.coachId,record.mode,record.accountId,JSON.stringify(record.access),JSON.stringify(record.refresh),record.expiresAt]);}catch(e){if(e?.code==='23505')return false;throw e;}
   return rows.length===1;
  }
 };
}
