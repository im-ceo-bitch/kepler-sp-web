# Apple Associated Domains · Spyder Universal Identity 1.0
- Production RP ID: id.spyder.ac, origin https://id.spyder.ac; не менять RP при переносе инфраструктуры.
- Xcode Signing & Capabilities → Associated Domains: `webcredentials:id.spyder.ac`, `applinks:id.spyder.ac`.
- Заменить placeholder TEAM_ID.BUNDLE_ID реальным application identifier из подписанного iOS target; получить владельца домена и bundle. Выложить подготовленный JSON без расширения по HTTPS `/.well-known/apple-app-site-association`, Content-Type application/json, без redirect. Не включать шаблон в опубликованный production route как рабочую конфигурацию.
- Universal Links предназначить для profile /@… и подтверждения входа; не переносить токены в query. В примере AASA указан /@* для публичного профиля; OAuth callback /auth/callback намеренно остаётся Web, не перехватывается iOS. Системный браузер / ASWebAuthenticationSession, после web login использовать сопряжение устройства, а не передачу cookie.
- Проверка на подписанной версии iOS (entitlements, team ID, CDN AASA cache, passkey registration/assertion, same stable userId) — обязательный release gate.
