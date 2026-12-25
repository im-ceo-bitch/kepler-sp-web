use serde::{Deserialize, Serialize};

pub const TEMPLATES: [&str; 6] = [
    "Obsidian",
    "Pure",
    "Atmosphere",
    "Corporate",
    "Creator",
    "Executive",
];
// Keep the list aligned with id-web/src/core/routes.mjs.
pub const RESERVED: &[&str] = &[
    "id",
    "ceo",
    "www",
    "api",
    "app",
    "root",
    "network",
    "wallet",
    "admin",
    "accounts",
    "auth",
    "login",
    "verify",
    "signature",
    "cdn",
    "assets",
    "static",
    "media",
    "mail",
    "support",
    "help",
    "docs",
    "developers",
    "store",
    "status",
    "go",
    "link",
    "card",
    "cards",
    "spaces",
    "pass",
    "messenger",
    "rpc",
    "chain",
    "devnet",
    "mainnet",
    "explorer",
    "dev",
    "test",
    "staging",
    "preview",
    "spyder",
];
pub fn label(s: &str) -> bool {
    let b = s.as_bytes();
    (1..=63).contains(&b.len())
        && b[0].is_ascii_alphanumeric()
        && b[b.len() - 1].is_ascii_alphanumeric()
        && b.iter()
            .all(|x| x.is_ascii_lowercase() || x.is_ascii_digit() || *x == b'-')
        && !s.starts_with("xn--")
}
pub fn handle(s: &str) -> bool {
    label(s) && !RESERVED.contains(&s)
}
pub fn id(s: &str) -> bool {
    (1..=128).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
pub fn space_slug(s: &str) -> bool {
    label(s) && !["api", "app", "v1", "oauth", "admin", "internal", "assets"].contains(&s)
}
// The public document has no account identifiers, arbitrary markup or arbitrary CSS.
#[derive(Debug, Copy, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SpaceKind {
    Personal,
    Business,
}

#[derive(Debug, Copy, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ProfileTheme {
    Template,
    Light,
    Dark,
    System,
}

#[derive(Debug, Copy, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Accent {
    Template,
    Red,
    Blue,
    Violet,
    Green,
    Gold,
    Mono,
}

#[derive(Debug, Copy, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Cover {
    Art,
    Soft,
    None,
}

#[derive(Debug, Copy, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Corners {
    Rounded,
    Square,
}

#[derive(Debug, Copy, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Surface {
    Solid,
    Glass,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Design {
    pub profile_theme: ProfileTheme,
    pub accent: Accent,
    pub cover: Cover,
    pub corners: Corners,
    pub surface: Surface,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SectionKind {
    Text,
    Link,
    Person,
    Photo,
    Contact,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct StudioSection {
    pub kind: SectionKind,
    pub title: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub role: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub url: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub phone: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub email: String,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null"
    )]
    pub image: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Studio {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null"
    )]
    pub avatar: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null"
    )]
    pub cover_image: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null"
    )]
    pub background_image: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null"
    )]
    pub primary_color: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null"
    )]
    pub accent_color: Option<String>,
    #[serde(default)]
    pub blur: u8,
    #[serde(default = "enabled")]
    pub show_contacts: bool,
    #[serde(default = "enabled")]
    pub show_bio: bool,
    #[serde(default)]
    pub sections: Vec<StudioSection>,
}

fn enabled() -> bool {
    true
}
fn color_ok(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit())
}
fn https_ok(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("https://") else {
        return false;
    };
    // Only ordinary HTTPS links with an ASCII host, no credentials or custom port.
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    s.len() <= 500
        && !s
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
        && host.contains('.')
        && host
            .split('.')
            .all(|part| label(&part.to_ascii_lowercase()))
}
impl StudioSection {
    fn valid(&self) -> bool {
        let contact = matches!(self.kind, SectionKind::Person | SectionKind::Contact);
        !self.title.trim().is_empty()
            && text_ok(&self.title, 120)
            && text_ok(&self.description, 600)
            && text_ok(&self.role, 80)
            && (self.role.is_empty() || self.kind == SectionKind::Person)
            && (if self.kind == SectionKind::Link {
                https_ok(&self.url)
            } else {
                self.url.is_empty()
            })
            && (self.phone.is_empty() || contact && phone_ok(&self.phone))
            && (self.email.is_empty() || contact && email_ok(&self.email))
            && (self.kind != SectionKind::Contact
                || !self.phone.is_empty()
                || !self.email.is_empty())
            && (self.kind != SectionKind::Photo || self.image.is_some())
            && self.image.as_ref().is_none_or(|v| {
                matches!(self.kind, SectionKind::Photo | SectionKind::Person)
                    && crate::store::valid_token(v)
            })
    }
}
impl Studio {
    fn valid(&self) -> bool {
        self.blur <= 24
            && self.sections.len() <= 16
            && self.primary_color.as_deref().is_none_or(color_ok)
            && self.accent_color.as_deref().is_none_or(color_ok)
            && self.asset_ids().all(crate::store::valid_token)
            && self.sections.iter().all(StudioSection::valid)
    }
    pub fn asset_ids(&self) -> impl Iterator<Item = &str> {
        [&self.avatar, &self.cover_image, &self.background_image]
            .into_iter()
            .chain(self.sections.iter().map(|s| &s.image))
            .filter_map(|x| x.as_deref())
    }
}

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Content {
    pub title: String,
    pub template: String,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null"
    )]
    pub bio: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null"
    )]
    pub design: Option<Design>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null"
    )]
    pub kind: Option<SpaceKind>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null"
    )]
    pub role: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null"
    )]
    pub phone: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null"
    )]
    pub email: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null"
    )]
    pub studio: Option<Studio>,
}
fn non_null<'de, T: Deserialize<'de>, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}
fn phone_ok(phone: &str) -> bool {
    let Some(digits) = phone.strip_prefix('+') else {
        return false;
    };
    (7..=15).contains(&digits.len())
        && !digits.starts_with('0')
        && digits.bytes().all(|c| c.is_ascii_digit())
}
// Public contact addresses intentionally support a conservative mailto-safe subset.
fn email_ok(email: &str) -> bool {
    let Some((local, domain)) = email.split_once('@') else {
        return false;
    };
    email.len() <= 254
        && (1..=64).contains(&local.len())
        && !local.starts_with('.')
        && !local.ends_with('.')
        && !local.contains("..")
        && local
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_+.-".contains(&b))
        && domain.contains('.')
        && domain.split('.').all(|part| {
            (1..=63).contains(&part.len())
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}
fn text_ok(s: &str, max: usize) -> bool {
    s.chars().count() <= max && !s.chars().any(|c| c.is_control() && c != '\n' && c != '\t')
}
impl Content {
    pub fn valid(&self) -> bool {
        !self.title.trim().is_empty()
            && text_ok(&self.title, 120)
            && self.bio.as_ref().is_none_or(|s| text_ok(s, 1000))
            && TEMPLATES.contains(&self.template.as_str())
            && self.role.as_ref().is_none_or(|s| {
                !s.is_empty()
                    && s.trim() == s
                    && s.chars().count() <= 80
                    && !s.chars().any(char::is_control)
            })
            && self.phone.as_deref().is_none_or(phone_ok)
            && self.email.as_deref().is_none_or(email_ok)
            && self.studio.as_ref().is_none_or(Studio::valid)
    }
}
#[derive(Debug, Copy, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Visibility {
    Public,
    Unlisted,
    Private,
}
impl Visibility {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Public => "public",
            Self::Unlisted => "unlisted",
            Self::Private => "private",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "public" => Some(Self::Public),
            "unlisted" => Some(Self::Unlisted),
            "private" => Some(Self::Private),
            _ => None,
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct DraftInput {
    pub content: Content,
    pub visibility: Visibility,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Draft {
    pub version: i64,
    pub draft: DraftInput,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceSummary {
    pub space_id: String,
    pub title: String,
    pub permissions: Vec<&'static str>,
    pub handle: String,
    pub slug: String,
    pub is_default: bool,
    pub owner: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub archived: Option<bool>,
    pub version: i64,
    pub visibility: Visibility,
    pub content: Content,
    pub publication: Option<Publication>,
}
#[derive(Debug, Clone, Serialize)]
pub struct PublicSpace {
    pub handle: String,
    pub space: String,
    pub content: Content,
}
#[derive(Debug, Clone, Serialize)]
pub struct Publication {
    pub version: i64,
    pub visibility: Visibility,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublishInput {
    pub expected_version: i64,
}
