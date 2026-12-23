//! FIDO2 hmac-secret through the Windows WebAuthn API (webauthn.dll).
//!
//! On Windows, apps can't talk to FIDO keys directly without admin rights,
//! so we go through the system's security-key dialog. The key needs a FIDO2
//! PIN; user verification is always required so the derived secret is the
//! same at enrollment and at every unlock.

use super::YubiKeyError;

/// Relying-party id the credentials are bound to. Never change it: existing
/// credentials would stop answering.
pub const RP_ID: &str = "app.journal.private";

#[cfg(windows)]
mod imp {
    use super::{YubiKeyError, RP_ID};
    use windows::core::{BOOL, HSTRING, PCWSTR};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Networking::WindowsWebServices::*;

    fn random_bytes<const N: usize>() -> [u8; N] {
        let mut b = [0u8; N];
        getrandom::fill(&mut b).expect("OS random number generator unavailable");
        b
    }

    fn client_data(kind: &str) -> String {
        let challenge: [u8; 32] = random_bytes();
        // The challenge isn't checked by anyone (we use the hmac-secret output,
        // not the signature) but stays random as WebAuthn expects.
        let hex: String = challenge.iter().map(|b| format!("{b:02x}")).collect();
        format!(r#"{{"type":"{kind}","challenge":"{hex}","origin":"https://{RP_ID}"}}"#)
    }

    fn api_version() -> u32 {
        unsafe { WebAuthNGetApiVersionNumber() }
    }

    fn require_hmac_support() -> Result<(), YubiKeyError> {
        // hmac-secret salts on GetAssertion need API v4+ (Windows 11).
        if api_version() < WEBAUTHN_API_VERSION_4 {
            return Err(YubiKeyError::Unsupported(
                "This version of Windows can't use FIDO2 hmac-secret. Use challenge-response mode, or update Windows.".into(),
            ));
        }
        Ok(())
    }

    fn map_err(e: windows::core::Error) -> YubiKeyError {
        // NTE_USER_CANCELLED / ERROR_CANCELLED
        let code = e.code().0 as u32;
        if code == 0x8009_0036 || code == 0x8007_04C7 {
            YubiKeyError::Cancelled
        } else if code == 0x8009_0011 /* NTE_NOT_FOUND */ || code == 0x8009_0029 {
            YubiKeyError::NotFound
        } else {
            YubiKeyError::Platform(e.message().to_string())
        }
    }

    /// Create a new FIDO2 credential on the key (not discoverable) with
    /// hmac-secret enabled. Returns the credential id.
    pub fn enroll(hwnd: HWND, label: &str) -> Result<Vec<u8>, YubiKeyError> {
        require_hmac_support()?;
        let rp_id = HSTRING::from(RP_ID);
        let rp_name = HSTRING::from("Journal");
        let user_name = HSTRING::from(format!("journal ({label})"));
        let mut user_id: [u8; 16] = random_bytes();
        let cred_type = WEBAUTHN_CREDENTIAL_TYPE_PUBLIC_KEY;
        let hash_alg = WEBAUTHN_HASH_ALGORITHM_SHA_256;
        let mut cd = client_data("webauthn.create").into_bytes();

        let rp = WEBAUTHN_RP_ENTITY_INFORMATION {
            dwVersion: WEBAUTHN_RP_ENTITY_INFORMATION_CURRENT_VERSION,
            pwszId: PCWSTR(rp_id.as_ptr()),
            pwszName: PCWSTR(rp_name.as_ptr()),
            pwszIcon: PCWSTR::null(),
        };
        let user = WEBAUTHN_USER_ENTITY_INFORMATION {
            dwVersion: WEBAUTHN_USER_ENTITY_INFORMATION_CURRENT_VERSION,
            cbId: user_id.len() as u32,
            pbId: user_id.as_mut_ptr(),
            pwszName: PCWSTR(user_name.as_ptr()),
            pwszIcon: PCWSTR::null(),
            pwszDisplayName: PCWSTR(user_name.as_ptr()),
        };
        let mut params = [
            WEBAUTHN_COSE_CREDENTIAL_PARAMETER {
                dwVersion: WEBAUTHN_COSE_CREDENTIAL_PARAMETER_CURRENT_VERSION,
                pwszCredentialType: cred_type,
                lAlg: WEBAUTHN_COSE_ALGORITHM_ECDSA_P256_WITH_SHA256,
            },
            WEBAUTHN_COSE_CREDENTIAL_PARAMETER {
                dwVersion: WEBAUTHN_COSE_CREDENTIAL_PARAMETER_CURRENT_VERSION,
                pwszCredentialType: cred_type,
                lAlg: -8, // EdDSA
            },
        ];
        let cose = WEBAUTHN_COSE_CREDENTIAL_PARAMETERS {
            cCredentialParameters: params.len() as u32,
            pCredentialParameters: params.as_mut_ptr(),
        };
        let client = WEBAUTHN_CLIENT_DATA {
            dwVersion: WEBAUTHN_CLIENT_DATA_CURRENT_VERSION,
            cbClientDataJSON: cd.len() as u32,
            pbClientDataJSON: cd.as_mut_ptr(),
            pwszHashAlgId: hash_alg,
        };
        let mut hmac_on = BOOL(1);
        let mut ext = [WEBAUTHN_EXTENSION {
            pwszExtensionIdentifier: WEBAUTHN_EXTENSIONS_IDENTIFIER_HMAC_SECRET,
            cbExtension: std::mem::size_of::<BOOL>() as u32,
            pvExtension: &mut hmac_on as *mut BOOL as *mut _,
        }];
        let opts = WEBAUTHN_AUTHENTICATOR_MAKE_CREDENTIAL_OPTIONS {
            dwVersion: WEBAUTHN_AUTHENTICATOR_MAKE_CREDENTIAL_OPTIONS_VERSION_4,
            dwTimeoutMilliseconds: 120_000,
            Extensions: WEBAUTHN_EXTENSIONS { cExtensions: 1, pExtensions: ext.as_mut_ptr() },
            dwAuthenticatorAttachment: WEBAUTHN_AUTHENTICATOR_ATTACHMENT_CROSS_PLATFORM,
            bRequireResidentKey: BOOL(0),
            dwUserVerificationRequirement: WEBAUTHN_USER_VERIFICATION_REQUIREMENT_REQUIRED,
            dwAttestationConveyancePreference: WEBAUTHN_ATTESTATION_CONVEYANCE_PREFERENCE_NONE,
            ..Default::default()
        };

        unsafe {
            let att = WebAuthNAuthenticatorMakeCredential(hwnd, &rp, &user, &cose, &client, Some(&opts))
                .map_err(map_err)?;
            let a = &*att;
            let id = std::slice::from_raw_parts(a.pbCredentialId, a.cbCredentialId as usize).to_vec();
            WebAuthNFreeCredentialAttestation(Some(att));
            if id.is_empty() {
                return Err(YubiKeyError::Protocol("no credential id returned".into()));
            }
            Ok(id)
        }
    }

    /// Ask the key for hmac-secret(salt) on one of `credential_ids`.
    /// Returns (32-byte secret, credential id that answered).
    pub fn hmac_secret(hwnd: HWND, salt: &[u8], credential_ids: &[Vec<u8>]) -> Result<(Vec<u8>, Vec<u8>), YubiKeyError> {
        require_hmac_support()?;
        if salt.len() != 32 {
            return Err(YubiKeyError::Invalid("salt must be 32 bytes".into()));
        }
        if credential_ids.is_empty() {
            return Err(YubiKeyError::Invalid("no FIDO2 credentials enrolled".into()));
        }
        let rp_id = HSTRING::from(RP_ID);
        let mut cd = client_data("webauthn.get").into_bytes();
        let client = WEBAUTHN_CLIENT_DATA {
            dwVersion: WEBAUTHN_CLIENT_DATA_CURRENT_VERSION,
            cbClientDataJSON: cd.len() as u32,
            pbClientDataJSON: cd.as_mut_ptr(),
            pwszHashAlgId: WEBAUTHN_HASH_ALGORITHM_SHA_256,
        };

        let mut ids: Vec<Vec<u8>> = credential_ids.to_vec();
        let mut creds: Vec<WEBAUTHN_CREDENTIAL> = ids
            .iter_mut()
            .map(|id| WEBAUTHN_CREDENTIAL {
                dwVersion: WEBAUTHN_CREDENTIAL_CURRENT_VERSION,
                cbId: id.len() as u32,
                pbId: id.as_mut_ptr(),
                pwszCredentialType: WEBAUTHN_CREDENTIAL_TYPE_PUBLIC_KEY,
            })
            .collect();

        let mut salt_buf = salt.to_vec();
        let mut global = WEBAUTHN_HMAC_SECRET_SALT {
            cbFirst: salt_buf.len() as u32,
            pbFirst: salt_buf.as_mut_ptr(),
            cbSecond: 0,
            pbSecond: std::ptr::null_mut(),
        };
        let mut salts = WEBAUTHN_HMAC_SECRET_SALT_VALUES {
            pGlobalHmacSalt: &mut global,
            cCredWithHmacSecretSaltList: 0,
            pCredWithHmacSecretSaltList: std::ptr::null_mut(),
        };

        let opts = WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS {
            dwVersion: WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS_VERSION_6,
            dwTimeoutMilliseconds: 120_000,
            CredentialList: WEBAUTHN_CREDENTIALS { cCredentials: creds.len() as u32, pCredentials: creds.as_mut_ptr() },
            dwAuthenticatorAttachment: WEBAUTHN_AUTHENTICATOR_ATTACHMENT_CROSS_PLATFORM,
            dwUserVerificationRequirement: WEBAUTHN_USER_VERIFICATION_REQUIREMENT_REQUIRED,
            pHmacSecretSaltValues: &mut salts,
            ..Default::default()
        };

        unsafe {
            let asr = WebAuthNAuthenticatorGetAssertion(hwnd, PCWSTR(rp_id.as_ptr()), &client, Some(&opts))
                .map_err(map_err)?;
            let a = &*asr;
            let result = if a.dwVersion < WEBAUTHN_ASSERTION_VERSION_3 || a.pHmacSecret.is_null() {
                Err(YubiKeyError::Unsupported("The key didn't return an hmac-secret.".into()))
            } else {
                let h = &*a.pHmacSecret;
                let secret = std::slice::from_raw_parts(h.pbFirst, h.cbFirst as usize).to_vec();
                let id = std::slice::from_raw_parts(a.Credential.pbId, a.Credential.cbId as usize).to_vec();
                Ok((secret, id))
            };
            WebAuthNFreeAssertion(asr);
            let (secret, id) = result?;
            if secret.len() != 32 {
                return Err(YubiKeyError::Protocol("unexpected hmac-secret length".into()));
            }
            Ok((secret, id))
        }
    }
}

#[cfg(windows)]
pub use imp::{enroll, hmac_secret};

#[cfg(not(windows))]
pub fn enroll(_hwnd: (), _label: &str) -> Result<Vec<u8>, YubiKeyError> {
    Err(YubiKeyError::Unsupported("FIDO2 mode is Windows-only for now; use challenge-response.".into()))
}

#[cfg(not(windows))]
pub fn hmac_secret(_hwnd: (), _salt: &[u8], _ids: &[Vec<u8>]) -> Result<(Vec<u8>, Vec<u8>), YubiKeyError> {
    Err(YubiKeyError::Unsupported("FIDO2 mode is Windows-only for now; use challenge-response.".into()))
}
