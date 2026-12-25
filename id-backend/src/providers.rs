//! Optional real OIDC and email OTP transport. Provider subject is only a sign-in
//! method; email/name never cause implicit linking. No external calls until configured.
use crate::{
    accounts::{Registration, new_account_with_id},
    error::{Failure, Result},
    http::{StateData, auth, decode},
    store::{Principal, hash, now, random_token, valid_token},
    universal::{
        Input, anonymous, bind_flow, channel, elevated, event, find_flow, identity, issue,
        save_flow, session_response, take, text,
    },
};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{Hmac, Mac};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode_header, jwk::JwkSet};
use reqwest::Client;
use rusqlite::{OptionalExtension, TransactionBehavior, params};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::time::Duration;
use subtle::ConstantTimeEq;
use webauthn_rs::prelude::Url;

pub(crate) fn routes() -> Router<StateData> {
    Router::new()
        .route("/v1/identity/provider/{provider}/start", post(start))
        .route("/v1/identity/provider/{provider}/finish", post(finish))
        .route("/v1/identity/provider/create", post(create))
}
struct Oidc {
    client: String,
    secret: String,
    authorize: &'static str,
    token: &'static str,
    jwks: &'static str,
    issuer: &'static str,
    pkce: bool,
}
fn config(s: &StateData, provider: &str) -> Option<Oidc> {
    if s.origin() != "https://id.spyder.ac" {
        return None;
    }
    let (prefix, authorize, token, jwks, issuer, pkce) = match provider {
        "google" => (
            "GOOGLE",
            "https://accounts.google.com/o/oauth2/v2/auth",
            "https://oauth2.googleapis.com/token",
            "https://www.googleapis.com/oauth2/v3/certs",
            "https://accounts.google.com",
            true,
        ),
        "apple" => (
            "APPLE",
            "https://appleid.apple.com/auth/authorize",
            "https://appleid.apple.com/auth/token",
            "https://appleid.apple.com/auth/keys",
            "https://appleid.apple.com",
            false,
        ),
        _ => return None,
    };
    let client = std::env::var(format!("SPYDER_{prefix}_CLIENT_ID")).ok()?;
    let secret = std::env::var(format!("SPYDER_{prefix}_CLIENT_SECRET")).ok()?;
    if client.is_empty() || secret.is_empty() {
        return None;
    }
    Some(Oidc {
        client,
        secret,
        authorize,
        token,
        jwks,
        issuer,
        pkce,
    })
}
fn email_config() -> Option<(String, String, String)> {
    let key = std::env::var("SPYDER_EMAIL_API_KEY").ok()?;
    let from = std::env::var("SPYDER_EMAIL_FROM").ok()?;
    let secret = std::env::var("SPYDER_OTP_SECRET").ok()?;
    if key.is_empty() || from.is_empty() || !valid_token(&secret) {
        return None;
    }
    Some((key, from, secret))
}
pub(crate) fn available(s: &StateData, provider: &str) -> bool {
    if provider == "email" {
        email_config().is_some()
    } else {
        config(s, provider).is_some()
    }
}
fn client() -> Result<Client> {
    Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|_| Failure::INTERNAL)
}
async fn json_response(mut res: reqwest::Response) -> Result<Value> {
    if !res.status().is_success() {
        return Err(Failure::UNAUTHORIZED);
    }
    let mut buf = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| Failure::INTERNAL)? {
        if buf.len() + chunk.len() > 131072 {
            return Err(Failure::INTERNAL);
        }
        buf.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&buf).map_err(|_| Failure::UNAUTHORIZED)
}
fn email_address(v: &str) -> Result<String> {
    let v = v.trim();
    let (local, domain) = v.split_once('@').ok_or(Failure::INVALID)?;
    if v.len() > 254
        || local.is_empty()
        || local.len() > 64
        || local.starts_with('.')
        || local.ends_with('.')
        || local.contains("..")
        || !local
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._+-".contains(&b))
        || !domain.contains('.')
        || !domain.split('.').all(|s| {
            !s.is_empty()
                && s.len() <= 63
                && !s.starts_with('-')
                && !s.ends_with('-')
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
    {
        return Err(Failure::INVALID);
    }
    Ok(format!("{local}@{}", domain.to_ascii_lowercase()))
}
fn otp_digest(secret: &str, nonce: &str, email: &str, code: &str) -> Result<String> {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).map_err(|_| Failure::INTERNAL)?;
    mac.update(format!("spyder-otp-v1\0{nonce}\0{email}\0{code}").as_bytes());
    Ok(URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}
fn proof_match(data: &Value, proof: &str) -> Result<()> {
    if !valid_token(proof)
        || !bool::from(
            hash(proof)
                .as_bytes()
                .ct_eq(text(data, "proofHash")?.as_bytes()),
        )
    {
        return Err(Failure::UNAUTHORIZED);
    }
    Ok(())
}
async fn mode(
    s: &StateData,
    h: &HeaderMap,
    purpose: &str,
) -> Result<(&'static str, Option<Principal>)> {
    match purpose {
        "login" => Ok((anonymous(s, h).await?, None)),
        "link" => Ok((channel(s, h)?, Some(auth(s, h, true).await?.0))),
        _ => Err(Failure::INVALID),
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Start {
    purpose: String,
    browser_proof: String,
    email: Option<String>,
}
async fn start(
    State(s): State<StateData>,
    Path(provider): Path<String>,
    h: HeaderMap,
    b: Input<Start>,
) -> Result<Json<Value>> {
    let b = decode(b)?;
    let (ch, p) = mode(&s, &h, &b.purpose).await?;
    if !valid_token(&b.browser_proof) || !available(&s, &provider) {
        return Err(Failure(
            StatusCode::SERVICE_UNAVAILABLE,
            "provider_unavailable",
        ));
    }
    let proof_hash = hash(&b.browser_proof);
    if provider == "email" {
        let (api, from, pepper) = email_config().ok_or(Failure::INTERNAL)?;
        let email = email_address(&b.email.ok_or(Failure::INVALID)?)?;
        let code = format!("{:06}", rand::random_range(0..1_000_000u32));
        let nonce = random_token();
        let digest = otp_digest(&pepper, &nonce, &email, &code)?;
        let to = email.clone();
        let id=s.store.run(move|c|{
            let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if let Some(p)=&p{elevated(&tx,p)?;}
            let addr_hash=hash(&email.to_ascii_lowercase());
            let prior:Option<(i64,i64)>=tx.query_row("SELECT sent_at,count FROM identity_otp_limits WHERE address_hash=?1",[&addr_hash],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
            let count=if let Some((last,n))=prior{if now()-last<60||now()-last<86400&&n>=5{return Err(Failure::LIMIT);}
            if now()-last>=86400{1}else{n+1}}else{1};
            tx.execute("INSERT INTO identity_otp_limits VALUES(?1,?2,?3) ON CONFLICT(address_hash) DO UPDATE SET sent_at=excluded.sent_at,count=excluded.count",params![addr_hash,now(),count])?;
            let id=save_flow(&tx,"email-otp",p.as_ref().map(|p|p.user_id.as_str()),p.as_ref().map(|p|p.token_hash.as_str()),ch,&json!({"provider":"email","subject":email,"nonce":nonce,"digest":digest,"proofHash":proof_hash,"purpose":b.purpose}),300)?;
            tx.commit()?;Ok(id)
        }).await?;
        // The OTP and delivery credentials never appear in logs or JSON responses.
        let sent=client()?.post("https://api.resend.com/emails").bearer_auth(api).json(&json!({"from":from,"to":[to],"subject":"Spyder ID verification code","text":format!("Your Spyder verification code: {code}\nExpires in 5 minutes. If you did not request it, ignore this email.")})).send().await;
        if !sent.is_ok_and(|r| r.status().is_success()) {
            let flow = id.clone();
            s.store
                .run(move |c| {
                    c.execute("DELETE FROM identity_flows WHERE id=?1", [flow])?;
                    Ok(())
                })
                .await?;
            return Err(Failure(
                StatusCode::SERVICE_UNAVAILABLE,
                "provider_unavailable",
            ));
        }
        return Ok(Json(json!({"flowId":id,"expiresIn":300})));
    }
    if ch != "web" {
        return Err(Failure::FORBIDDEN);
    } // native uses the canonical web authorization flow + pair approval
    let conf = config(&s, &provider).ok_or(Failure::INTERNAL)?;
    let nonce = random_token();
    let verifier = random_token();
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let (n, v, prov) = (nonce.clone(), verifier.clone(), provider.clone());
    let id=s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if let Some(p)=&p{elevated(&tx,p)?;}
        let id=save_flow(&tx,"oauth",p.as_ref().map(|p|p.user_id.as_str()),p.as_ref().map(|p|p.token_hash.as_str()),ch,&json!({"provider":prov,"nonce":n,"verifier":v,"proofHash":proof_hash,"purpose":b.purpose}),300)?;
        tx.commit()?;Ok(id)
    }).await?;
    let mut url = Url::parse(conf.authorize).map_err(|_| Failure::INTERNAL)?;
    let callback = format!("{}/auth/callback", s.origin());
    url.query_pairs_mut()
        .append_pair("client_id", &conf.client)
        .append_pair("response_type", "code")
        .append_pair("redirect_uri", &callback)
        .append_pair("state", &id)
        .append_pair("nonce", &nonce)
        .append_pair("response_mode", "query");
    if conf.pkce {
        url.query_pairs_mut()
            .append_pair("scope", "openid")
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256");
    }
    // Apple authorization requests no name/email scopes: query callback only; no unneeded PII.
    Ok(Json(
        json!({"flowId":id,"authorizationUrl":url.to_string(),"expiresIn":300}),
    ))
}
#[derive(Deserialize)]
struct Claims {
    iss: String,
    sub: String,
    aud: Value,
    exp: u64,
    iat: u64,
    nonce: String,
    azp: Option<String>,
}
fn validate_claims(raw: &str, jwks: JwkSet, conf: &Oidc, nonce: &str) -> Result<String> {
    let header = decode_header(raw).map_err(|_| Failure::UNAUTHORIZED)?;
    if header.alg != Algorithm::RS256 {
        return Err(Failure::UNAUTHORIZED);
    }
    let kid = header.kid.ok_or(Failure::UNAUTHORIZED)?;
    let key = jwks.find(&kid).ok_or(Failure::UNAUTHORIZED)?;
    let key = DecodingKey::from_jwk(key).map_err(|_| Failure::UNAUTHORIZED)?;
    let mut val = Validation::new(Algorithm::RS256);
    val.set_audience(&[&conf.client]);
    if conf.issuer == "https://accounts.google.com" {
        val.set_issuer(&["https://accounts.google.com", "accounts.google.com"]);
    } else {
        val.set_issuer(&[conf.issuer]);
    }
    val.set_required_spec_claims(&["exp", "iss", "sub", "aud"]);
    val.leeway = 30;
    let claims = jsonwebtoken::decode::<Claims>(raw, &key, &val)
        .map_err(|_| Failure::UNAUTHORIZED)?
        .claims;
    let aud_ok = claims.aud == conf.client
        || claims
            .aud
            .as_array()
            .is_some_and(|a| a.len() == 1 && a[0] == conf.client);
    let issuer_ok = claims.iss == conf.issuer
        || conf.issuer == "https://accounts.google.com" && claims.iss == "accounts.google.com";
    let current = now() as u64;
    if !aud_ok
        || !issuer_ok
        || claims.exp <= current
        || claims.iat > current + 30
        || current.saturating_sub(claims.iat) > 600
        || claims.azp.as_ref().is_some_and(|a| a != &conf.client)
        || claims.sub.is_empty()
        || claims.sub.len() > 255
        || claims.sub.chars().any(char::is_control)
        || !bool::from(claims.nonce.as_bytes().ct_eq(nonce.as_bytes()))
    {
        return Err(Failure::UNAUTHORIZED);
    }
    Ok(claims.sub)
}
async fn exchange(s: &StateData, conf: &Oidc, code: &str, data: &Value) -> Result<String> {
    if code.is_empty() || code.len() > 4096 || code.chars().any(char::is_control) {
        return Err(Failure::INVALID);
    }
    let cb = format!("{}/auth/callback", s.origin());
    let verifier = text(data, "verifier")?;
    let mut form = vec![
        ("grant_type", "authorization_code"),
        ("client_id", &conf.client),
        ("client_secret", &conf.secret),
        ("code", code),
        ("redirect_uri", &cb),
    ];
    if conf.pkce {
        form.push(("code_verifier", &verifier));
    }
    let c = client()?;
    let res = c
        .post(conf.token)
        .form(&form)
        .send()
        .await
        .map_err(|_| Failure::INTERNAL)?;
    let token = json_response(res).await?;
    let raw = text(&token, "id_token")?;
    if raw.len() > 16384 {
        return Err(Failure::UNAUTHORIZED);
    }
    let jwks = json_response(
        c.get(conf.jwks)
            .send()
            .await
            .map_err(|_| Failure::INTERNAL)?,
    )
    .await?;
    validate_claims(
        &raw,
        serde_json::from_value(jwks)?,
        conf,
        &text(data, "nonce")?,
    )
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Finish {
    purpose: String,
    flow_id: String,
    browser_proof: String,
    code: String,
}
async fn finish(
    State(s): State<StateData>,
    Path(provider): Path<String>,
    h: HeaderMap,
    b: Input<Finish>,
) -> Result<Response> {
    let b = decode(b)?;
    let (ch, p) = mode(&s, &h, &b.purpose).await?;
    if !available(&s, &provider) {
        return Err(Failure(
            StatusCode::SERVICE_UNAVAILABLE,
            "provider_unavailable",
        ));
    }
    let proof = b.browser_proof.clone();
    let subject = if provider == "email" {
        if b.code.len() != 6 || !b.code.bytes().all(|b| b.is_ascii_digit()) {
            return Err(Failure::INVALID);
        }
        let (_, _, pepper) = email_config().ok_or(Failure::INTERNAL)?;
        let p = p.clone();
        let verified = s
            .store
            .run(move |c| {
                let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
                let f = find_flow(&tx, &b.flow_id, "email-otp", ch)?;
                bind_flow(&f, p.as_ref())?;
                if let Some(p) = &p {
                    elevated(&tx, p)?;
                }
                proof_match(&f.data, &b.browser_proof)?;
                if f.data["purpose"] != b.purpose {
                    return Err(Failure::FORBIDDEN);
                }
                let email = text(&f.data, "subject")?;
                let value = otp_digest(&pepper, &text(&f.data, "nonce")?, &email, &b.code)?;
                if !bool::from(value.as_bytes().ct_eq(text(&f.data, "digest")?.as_bytes())) {
                    tx.execute(
                        "UPDATE identity_flows SET attempts=attempts+1 WHERE id=?1",
                        [&b.flow_id],
                    )?;
                    tx.execute(
                        "DELETE FROM identity_flows WHERE id=?1 AND attempts>=5",
                        [&b.flow_id],
                    )?;
                    tx.commit()?;
                    return Ok(None);
                }
                tx.execute("DELETE FROM identity_flows WHERE id=?1", [&b.flow_id])?;
                tx.commit()?;
                Ok(Some(email))
            })
            .await?;
        verified.ok_or(Failure::UNAUTHORIZED)?
    } else {
        if ch != "web" {
            return Err(Failure::FORBIDDEN);
        }
        // Verify browser-bound state before network exchange and consume it once.
        let prov = provider.clone();
        let flow = b.flow_id.clone();
        let p2 = p.clone();
        let proof2 = proof.clone();
        let purpose = b.purpose.clone();
        s.store
            .run(move |c| {
                let f = find_flow(c, &flow, "oauth", ch)?;
                bind_flow(&f, p2.as_ref())?;
                proof_match(&f.data, &proof2)?;
                if f.data["provider"] != prov || f.data["purpose"] != purpose {
                    return Err(Failure::FORBIDDEN);
                }
                Ok(())
            })
            .await?;
        let f = take(&s, b.flow_id, "oauth", ch, p.as_ref()).await?;
        exchange(
            &s,
            &config(&s, &provider).ok_or(Failure::INTERNAL)?,
            &b.code,
            &f.data,
        )
        .await?
    };
    let out=s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let attached:Option<String>=tx.query_row("SELECT account_id FROM identity_methods WHERE provider=?1 AND subject=?2",params![provider,subject],|r|r.get(0)).optional()?;
        let result=if let Some(p)=&p{
            elevated(&tx,p)?;
            if attached.as_ref().is_some_and(|u|u!=&p.user_id){return Err(Failure::CONFLICT);}
            // At most one method per provider per account; no implicit replacement.
            let existing:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM identity_methods WHERE account_id=?1 AND provider=?2 AND subject<>?3)",params![p.user_id,provider,subject],|r|r.get(0))?;
            if existing{return Err(Failure::CONFLICT);}
            tx.execute("INSERT INTO identity_methods(provider,subject,account_id,created_at) VALUES(?1,?2,?3,?4) ON CONFLICT(provider,subject) DO NOTHING",params![provider,subject,p.user_id,now()])?;
            event(&tx,&p.user_id,"method_linked")?;(None,json!({"linked":true}))
        }else if let Some(user)=attached{
            tx.execute("UPDATE identity_methods SET last_used=?1 WHERE provider=?2 AND subject=?3",params![now(),provider,subject])?;
            let token=issue(&tx,&user,&provider,ch,None,None)?;
            event(&tx,&user,"provider_login")?;(Some(token),Value::Null)
        }else{
            let ticket=save_flow(&tx,"provider-create",None,None,ch,&json!({"provider":provider,"subject":subject,"proofHash":hash(&proof)}),600)?;
            (None,json!({"needsAccount":true,"ticket":ticket,"expiresIn":600}))
        };
        tx.commit()?;Ok(result)
    }).await?;
    if let Some(token) = out.0 {
        session_response(&s, token, ch).await
    } else {
        Ok(Json(out.1).into_response())
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Create {
    ticket: String,
    browser_proof: String,
    handle: String,
    title: String,
}
async fn create(State(s): State<StateData>, h: HeaderMap, b: Input<Create>) -> Result<Response> {
    let ch = anonymous(&s, &h).await?;
    let b = decode(b)?;
    let token=s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let f=find_flow(&tx,&b.ticket,"provider-create",ch)?;proof_match(&f.data,&b.browser_proof)?;
        let provider=text(&f.data,"provider")?;let subject=text(&f.data,"subject")?;
        if tx.query_row("SELECT EXISTS(SELECT 1 FROM identity_methods WHERE provider=?1 AND subject=?2)",params![provider,subject],|r|r.get::<_,bool>(0))?{return Err(Failure::CONFLICT);}
        let user=new_account_with_id(&tx,Registration{handle:b.handle,title:b.title},random_token())?;
        identity(&tx,&user)?;
        tx.execute("INSERT INTO identity_methods(provider,subject,account_id,created_at,last_used) VALUES(?1,?2,?3,?4,?4)",params![provider,subject,user,now()])?;
        tx.execute("DELETE FROM identity_flows WHERE id=?1",[b.ticket])?;
        let token=issue(&tx,&user,&provider,ch,None,None)?;
        event(&tx,&user,"provider_account_created")?;tx.commit()?;Ok(token)
    }).await?;
    session_response(&s, token, ch).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use jsonwebtoken::{EncodingKey, Header, encode};
    use openssl::rsa::Rsa;

    #[test]
    fn otp_is_bound_to_mailbox_nonce_and_secret() {
        let a = otp_digest("pepper", "nonce", "person@example.org", "001234").unwrap();
        assert_eq!(
            a,
            otp_digest("pepper", "nonce", "person@example.org", "001234").unwrap()
        );
        for b in [
            otp_digest("other", "nonce", "person@example.org", "001234").unwrap(),
            otp_digest("pepper", "new", "person@example.org", "001234").unwrap(),
            otp_digest("pepper", "nonce", "other@example.org", "001234").unwrap(),
            otp_digest("pepper", "nonce", "person@example.org", "001235").unwrap(),
        ] {
            assert_ne!(a, b);
        }
        assert_eq!(
            email_address("User@EXAMPLE.org").unwrap(),
            "User@example.org"
        );
        assert!(email_address("x@example..org").is_err());
        assert!(email_address("x\n@example.org").is_err());
    }

    #[test]
    fn oidc_checks_cryptographic_signature_claims_and_nonce() {
        let rsa = Rsa::generate(2048).unwrap();
        let key = EncodingKey::from_rsa_der(&rsa.private_key_to_der().unwrap());
        let jwks = serde_json::json!({"keys":[{"kty":"RSA","kid":"test","alg":"RS256","use":"sig","n":URL_SAFE_NO_PAD.encode(rsa.n().to_vec()),"e":URL_SAFE_NO_PAD.encode(rsa.e().to_vec())}]});
        let conf = Oidc {
            client: "client-a".into(),
            secret: String::new(),
            authorize: "",
            token: "",
            jwks: "",
            issuer: "https://accounts.google.com",
            pkce: true,
        };
        let mut h = Header::new(Algorithm::RS256);
        h.kid = Some("test".into());
        let claims = json!({"iss":"https://accounts.google.com","sub":"stable-subject","aud":"client-a","exp":now()+300,"iat":now(),"nonce":"expected"});
        let check = |claims: &Value, nonce: &str| {
            validate_claims(
                &encode(&h, claims, &key).unwrap(),
                serde_json::from_value(jwks.clone()).unwrap(),
                &conf,
                nonce,
            )
        };
        assert_eq!(check(&claims, "expected").unwrap(), "stable-subject");
        assert!(check(&claims, "wrong").is_err());
        for (k, v) in [
            ("aud", json!("wrong")),
            ("iss", json!("https://attacker.invalid")),
            ("exp", json!(now() - 1)),
            ("iat", json!(now() - 900)),
            ("azp", json!("wrong")),
        ] {
            let mut invalid = claims.clone();
            invalid[k] = v;
            assert!(check(&invalid, "expected").is_err(), "{k}");
        }
        let wrong = Rsa::generate(2048).unwrap();
        let jwt = encode(
            &h,
            &claims,
            &EncodingKey::from_rsa_der(&wrong.private_key_to_der().unwrap()),
        )
        .unwrap();
        assert!(
            validate_claims(
                &jwt,
                serde_json::from_value(jwks).unwrap(),
                &conf,
                "expected"
            )
            .is_err()
        );
    }
}
