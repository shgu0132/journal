//! FIDO2 hmac-secret by talking to the key over USB (CTAP2), for systems
//! without a security-key API we can use. macOS has one, but it needs a
//! paid developer entitlement and an associated web domain.
//!
//! There is no system dialog here, so the app asks for the key's PIN. A key
//! locks itself after 8 wrong PINs: every call makes at most one attempt.

use ctap_hid_fido2::fidokey::get_assertion::Extension as AssertionExt;
use ctap_hid_fido2::fidokey::make_credential::Extension as CredentialExt;
use ctap_hid_fido2::fidokey::{GetAssertionArgsBuilder, MakeCredentialArgsBuilder};
use ctap_hid_fido2::public_key_credential_user_entity::PublicKeyCredentialUserEntity;
use ctap_hid_fido2::{Cfg, FidoKeyHid, FidoKeyHidFactory, get_fidokey_devices};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use super::YubiKeyError;
use super::fido2::RP_ID;

fn random_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).expect("OS random number generator unavailable");
    b
}

/// The salt the key really sees. Windows and browsers hash the caller's value
/// like this (WebAuthn PRF), so we must too: otherwise a key added on Windows
/// would give a different secret here and not open the journal.
fn prf_salt(value: &[u8]) -> [u8; 32] {
    Sha256::new().chain_update(b"WebAuthn PRF\0").chain_update(value).finalize().into()
}

/// CTAP status code from the library's error text ("... err = 0x31 CTAP2_...").
fn status_code(message: &str) -> Option<u8> {
    let hex = message.split("err = 0x").nth(1)?.get(..2)?;
    u8::from_str_radix(hex, 16).ok()
}

fn wrong_pin(retries: Option<i32>) -> YubiKeyError {
    YubiKeyError::Pin(match retries {
        Some(0) => "Wrong PIN. This YubiKey's FIDO2 PIN is now blocked.".into(),
        Some(1) => "Wrong PIN. Only 1 try is left before this YubiKey blocks its PIN for good.".into(),
        Some(n) => format!("Wrong PIN. {n} tries left before this YubiKey blocks its PIN."),
        None => "Wrong PIN for this YubiKey.".into(),
    })
}

fn map_err(key: &FidoKeyHid, e: impl std::fmt::Display) -> YubiKeyError {
    let message = e.to_string();
    match status_code(&message) {
        Some(0x31) => wrong_pin(key.get_pin_retries().ok()),
        Some(0x32) => YubiKeyError::Pin(
            "This YubiKey's FIDO2 PIN is blocked after too many wrong tries. Use another key or your recovery key.".into(),
        ),
        Some(0x34) => YubiKeyError::Pin("Too many wrong PINs in a row. Unplug the YubiKey, plug it back in and try again.".into()),
        Some(0x35) => no_pin_set(),
        Some(0x37) => YubiKeyError::Pin("This YubiKey wants its PIN changed before it can be used.".into()),
        Some(0x27 | 0x2D) => YubiKeyError::Cancelled,
        Some(0x2E) => YubiKeyError::Unsupported("This YubiKey hasn't been added to this journal.".into()),
        Some(0x2F | 0x3A) => YubiKeyError::Timeout,
        _ => YubiKeyError::Protocol(message),
    }
}

fn no_pin_set() -> YubiKeyError {
    YubiKeyError::Pin("This YubiKey has no FIDO2 PIN yet. Set one first: ykman fido access change-pin".into())
}

/// Refuse a PIN that can't be right without spending one of the key's tries.
fn check_pin(pin: &str) -> Result<(), YubiKeyError> {
    if pin.chars().count() < 4 || pin.len() > 63 {
        return Err(YubiKeyError::Pin("Enter this YubiKey's FIDO2 PIN (at least 4 characters).".into()));
    }
    Ok(())
}

fn open_key() -> Result<FidoKeyHid, YubiKeyError> {
    let mut devices = get_fidokey_devices();
    let device = devices.pop().ok_or(YubiKeyError::NotFound)?;
    if !devices.is_empty() {
        return Err(YubiKeyError::Unsupported("More than one security key is plugged in. Leave only one.".into()));
    }
    let mut cfg = Cfg::init();
    cfg.enable_keep_alive_msg = false;
    let mut key = FidoKeyHidFactory::create_by_params(&[device.param], &cfg)
        .map_err(|_| YubiKeyError::Platform("Couldn't open the YubiKey. Another app may be using it.".into()))?;

    let info = key.get_info().map_err(|e| YubiKeyError::Protocol(e.to_string()))?;
    if !info.extensions.iter().any(|e| e == "hmac-secret") {
        return Err(YubiKeyError::Unsupported("This key can't derive a secret (hmac-secret). Use a YubiKey 5.".into()));
    }
    if !info.options.iter().any(|(name, on)| name == "clientPin" && *on) {
        return Err(no_pin_set());
    }
    let protocols = &info.pin_uv_auth_protocols;
    if !protocols.is_empty() && !protocols.contains(&1) {
        key = key.with_pin_protocol_version(2);
    }
    Ok(key)
}

/// Create a new FIDO2 credential on the key (not discoverable) with
/// hmac-secret enabled. Returns the credential id.
pub fn enroll(pin: &str, label: &str) -> Result<Vec<u8>, YubiKeyError> {
    check_pin(pin)?;
    let key = open_key()?;
    let name = format!("journal ({label})");
    let user = PublicKeyCredentialUserEntity::new(Some(&random_bytes::<16>()), Some(&name), Some(&name));
    let args = MakeCredentialArgsBuilder::new(RP_ID, &random_bytes::<32>())
        .pin(pin)
        .user_entity(&user)
        .extensions(&[CredentialExt::HmacSecret(Some(true))])
        .build();
    let made = key.make_credential_with_args(&args).map_err(|e| map_err(&key, e))?;
    if !made.extensions.iter().any(|e| matches!(e, CredentialExt::HmacSecret(Some(true)))) {
        return Err(YubiKeyError::Unsupported("The key didn't turn on hmac-secret for this journal.".into()));
    }
    let id = made.credential_descriptor.id;
    if id.is_empty() {
        return Err(YubiKeyError::Protocol("no credential id returned".into()));
    }
    Ok(id)
}

/// Ask the key for the secret for `salt` on one of `credential_ids`.
/// Returns (32-byte secret, credential id that answered).
pub fn hmac_secret(pin: &str, salt: &[u8], credential_ids: &[Vec<u8>]) -> Result<(Vec<u8>, Vec<u8>), YubiKeyError> {
    if salt.len() != 32 {
        return Err(YubiKeyError::Invalid("salt must be 32 bytes".into()));
    }
    let Some(first) = credential_ids.first() else {
        return Err(YubiKeyError::Invalid("no FIDO2 credentials enrolled".into()));
    };
    check_pin(pin)?;
    let key = open_key()?;
    let mut args = GetAssertionArgsBuilder::new(RP_ID, &random_bytes::<32>())
        .pin(pin)
        .extensions(&[AssertionExt::HmacSecret(Some(prf_salt(salt)))]);
    for id in credential_ids {
        args = args.add_credential_id(id);
    }
    let answers = Zeroizing::new(key.get_assertion_with_args(&args.build()).map_err(|e| map_err(&key, e))?);
    let answer = answers.first().ok_or_else(|| YubiKeyError::Protocol("no answer from the key".into()))?;
    // Keys keep separate secrets with and without the PIN; only the first is ours.
    if !answer.flags.user_verified_result {
        return Err(YubiKeyError::Protocol("the key didn't check the PIN".into()));
    }
    let secret = answer
        .extensions
        .iter()
        .find_map(|e| match e {
            AssertionExt::HmacSecret(Some(s)) => Some(s.to_vec()),
            _ => None,
        })
        .ok_or_else(|| YubiKeyError::Unsupported("The key didn't return an hmac-secret.".into()))?;
    // A key may leave the id out when it was offered only one.
    let id = match (answer.credential_id.is_empty(), credential_ids.len()) {
        (false, _) => answer.credential_id.clone(),
        (true, 1) => first.clone(),
        (true, _) => return Err(YubiKeyError::Protocol("the key didn't say which credential answered".into())),
    };
    Ok((secret, id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn salt_matches_webauthn_prf() {
        // SHA-256("WebAuthn PRF" || 0x00 || 32 bytes of 0x07), computed independently.
        let hex: String = prf_salt(&[7; 32]).iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, "e959c5e15957bc93d49d3807eb01449a2455a3740635a1d76f988d27fa45c348");
    }

    #[test]
    fn reads_status_codes_from_library_errors() {
        assert_eq!(status_code("response_status err = 0x31 CTAP2_ERR_PIN_INVALID   PIN Invalid."), Some(0x31));
        assert_eq!(status_code("response_status err = 0x2E CTAP2_ERR_NO_CREDENTIALS"), Some(0x2E));
        assert_eq!(status_code("read error"), None);
        assert_eq!(status_code("err = 0x"), None);
    }

    #[test]
    fn impossible_pins_never_reach_the_key() {
        assert!(check_pin("").is_err());
        assert!(check_pin("123").is_err());
        assert!(check_pin(&"x".repeat(64)).is_err());
        assert!(check_pin("123456").is_ok());
    }

    /// Needs a plugged-in key. Only reads its capabilities: no PIN, no touch.
    /// Run: cargo test -- --ignored --nocapture plugged_in_key
    #[test]
    #[ignore = "needs a YubiKey"]
    fn plugged_in_key_is_usable() {
        for _ in 0..5 {
            let tries = std::thread::spawn(|| super::super::on_usb_thread(|| Ok(open_key()?.get_pin_retries().ok())))
                .join()
                .unwrap()
                .expect("usable key");
            println!("PIN tries left: {tries:?}");
        }
    }
}
